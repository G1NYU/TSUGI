#!/usr/bin/env python3
"""Offline-only builder for the exact-page Komikku v1 → SyncYomi → Suwayomi fixture."""
import argparse
import hashlib
import io
import json
import struct
import zipfile
import zlib
from pathlib import Path

SEGMENTS = {"0": "abcedf", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc",
            "5": "afgcd", "6": "afgced", "7": "abc", "8": "abcdefg", "9": "abfgcd"}
BOX = {"a": (2, 0, 19, 3), "b": (19, 3, 22, 18), "c": (19, 20, 22, 35),
       "d": (2, 35, 19, 38), "e": (0, 20, 3, 35), "f": (0, 3, 3, 18), "g": (2, 17, 19, 21)}
WIDTH, HEIGHT = 96, 128
TITLE = "TSUGI Sync Fixture"
CHAPTER = "Chapter 1"
PAGES = 12

def vi(n):
    assert isinstance(n, int) and 0 <= n < 2**64
    out = bytearray()
    while n > 127:
        out.append((n & 127) | 128)
        n >>= 7
    out.append(n)
    return bytes(out)

def scalar(field, value):
    return vi(field * 8) + vi(value)

def rub(field, value):
    data = value.encode("utf-8") if isinstance(value, str) else value
    return vi(field * 8 + 2) + vi(len(data)) + data

def png(page):
    pixels = bytearray(bytes((18 + 7 * page, 27 + 5 * page, 53 + 4 * page)) * WIDTH * HEIGHT)
    for i, digit in enumerate(f"{page:02d}"):
        for seg in SEGMENTS[digit]:
            x0, y0, x1, y1 = BOX[seg]
            for y in range(y0 + 43, y1 + 43):
                x = 22 + 28 * i + x0
                offset = (y * WIDTH + x) * 3
                pixels[offset:offset + 3 * (x1 - x0)] = bytes((253, 239, 211)) * (x1 - x0)
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    rows = b"".join(b"\0" + pixels[i:i + WIDTH * 3] for i in range(0, len(pixels), WIDTH * 3))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", WIDTH, HEIGHT, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, level=9)) + chunk(b"IEND", b""))

def wire(source_id, manga_url, chapter_url, index, version, now_ms):
    # Komikku v1 sends raw protobuf, NOT a .tachibk gzip. Only library,
    # chapter and history data; app/source/private preferences are absent.
    chapter = b"".join((rub(1, chapter_url), rub(2, CHAPTER), scalar(6, index),
                       vi(9 * 8 + 5), struct.pack("<f", 1.0), scalar(11, now_ms),
                       scalar(12, version), rub(13, b"{}")))
    history = rub(1, chapter_url) + scalar(2, now_ms) + scalar(3, 60000)
    manga = b"".join((scalar(1, source_id), rub(2, manga_url), rub(3, TITLE),
                     scalar(13, now_ms), rub(16, chapter), scalar(100, 1),
                     rub(104, history), scalar(106, now_ms), scalar(109, version),
                     scalar(111, 1), rub(112, b"{}")))
    source = rub(1, "Local source") + scalar(2, source_id)
    return rub(1, manga) + rub(101, source)

def fields(data):
    """Minimal allowlisted protobuf reader for checking our raw fixture and v1 echo."""
    cursor = 0
    def read_varint():
        nonlocal cursor
        n = shift = 0
        while cursor < len(data) and shift <= 63:
            byte = data[cursor]
            cursor += 1
            n |= (byte & 127) << shift
            if byte < 128:
                return n
            shift += 7
        raise ValueError("truncated or invalid fixture varint")
    while cursor < len(data):
        tag = read_varint()
        assert tag // 8
        encoding = tag % 8
        if encoding == 0:
            value = read_varint()
        else:
            width = read_varint() if encoding == 2 else {1: 8, 5: 4}[encoding]
            assert width <= len(data) - cursor
            value = data[cursor:cursor + width]
            cursor += width
        yield tag // 8, value

def assert_wire(data, expected):
    top = list(fields(data))
    assert {tag for tag, _ in top} == {1, 101}, "unexpected settings/private root fields"
    assert len(top) == 2
    manga = dict(fields(top[0][1]))
    chapter = dict(fields(manga[16]))
    history = dict(fields(manga[104]))
    source = dict(fields(top[1][1]))
    assert manga[1] == source[2] == expected["sourceId"]
    assert manga[2].decode() == expected["mangaUrl"]
    assert chapter[1] == history[1] and chapter[1].decode() == expected["chapterUrl"]
    assert chapter[6] == expected["expectedIndex"] and chapter[12] == expected["version"]
    assert chapter.get(4, 0) == 0 and expected["expectedPage"] == chapter[6] + 1 <= PAGES

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new_output_directory", type=Path)
    parser.add_argument("--time-ms", required=True, type=int,
                        help="Set a fresh clock value before the first live run. Use a fixed value only for offline QA.")
    args = parser.parse_args()
    if not 1_577_836_800_000 <= args.time_ms < 4_102_444_800_000:
        parser.error("--time-ms must be Unix epoch milliseconds from 2020 through 2099")
    output = args.new_output_directory
    output.mkdir(mode=0o700, parents=False, exist_ok=False)
    images = {f"{i:02d}.png": png(i) for i in range(1, PAGES + 1)}
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        for name, payload in images.items():
            archive.writestr(zipfile.ZipInfo(name, (2026, 12, 18, 0, 0, 0)), payload)
    cbz = stream.getvalue()
    sha = hashlib.sha256(cbz).hexdigest()
    series = "tsugi-cbz-" + sha
    chapter_url = f"{series}/{CHAPTER}"
    (output / (TITLE + ".cbz")).write_bytes(cbz)
    compatible_local = output / "komikku-local" / series / CHAPTER
    compatible_local.mkdir(parents=True)
    for name, payload in images.items():
        (compatible_local / name).write_bytes(payload)
    (compatible_local.parent / "details.json").write_text(json.dumps({"title": TITLE}), encoding="utf-8")
    oracle = {"sourceId": 0, "mangaUrl": series, "chapterUrl": chapter_url, "expectedPage": 8,
              "expectedIndex": 7, "pageCount": PAGES, "version": 100, "testedRead": False,
              "nowMs": args.time_ms, "archiveSha256": sha,
              "visiblePageSha256": hashlib.sha256(images["08.png"]).hexdigest()}
    payload = wire(0, series, chapter_url, 7, 100, args.time_ms)
    assert_wire(payload, oracle)
    (output / "komikku-v1-page-08.pb").write_bytes(payload)
    (output / "oracle.json").write_text(json.dumps(oracle, indent=2) + "\n", encoding="utf-8")
    print("PASS: built raw partial-page fixture, original numbered pages, sibling Komikku local tree and exact-page identity oracle (no network)")

if __name__ == "__main__":
    main()
