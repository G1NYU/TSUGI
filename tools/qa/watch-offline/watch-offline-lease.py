"""Disposable probe: pinned Windows libmpv, entry-specific fixture file lifetime."""
import ctypes as C
from ctypes import wintypes as W
from collections import deque
from contextlib import ExitStack
from pathlib import Path
import hashlib
import io
import math
import os
import struct
import sys
import tempfile
import time
import wave


def fixture(hz):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        w.writeframes(struct.pack("<32000h", *(
            int(2500 * math.sin(2 * math.pi * hz * k / 8000)) for k in range(32000)
        )))
    return buf.getvalue()


class Event(C.Structure):
    _fields_ = [("kind", C.c_int), ("error", C.c_int),
                ("reply", C.c_uint64), ("data", C.c_void_p)]


class Start(C.Structure):
    _fields_ = [("entry", C.c_int64)]


class End(C.Structure):
    _fields_ = [("reason", C.c_int), ("error", C.c_int), ("entry", C.c_int64)]


def go(dll):
    assert sys.platform == "win32", "Requires real Windows"
    import msvcrt
    win = C.WinDLL("kernel32", use_last_error=True)
    open_win = win.CreateFileW
    open_win.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, W.LPVOID, W.DWORD, W.DWORD, W.HANDLE]
    open_win.restype = W.HANDLE
    win.CloseHandle.argtypes = [W.HANDLE]
    win.CloseHandle.restype = W.BOOL
    invalid = C.c_void_p(-1).value

    def take_lease(path, digest):
        handle = open_win(str(path), 0x80000000, 1, None, 3, 0x00200000, None)
        if handle == invalid:
            raise C.WinError(C.get_last_error())
        try:
            fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY | os.O_NOINHERIT)
        except OSError:
            win.CloseHandle(handle)
            raise
        f = os.fdopen(fd, "rb")
        try:
            if hashlib.sha256(f.read()).hexdigest() != digest:
                raise ValueError("unapproved fixture bytes")
            f.seek(0)
            return f
        except BaseException:
            f.close()
            raise

    def protected(p):
        writer = open_win(str(p), 0x40000000, 7, None, 3, 0, None)
        if writer != invalid:
            win.CloseHandle(writer)
            raise AssertionError(f"write access allowed while held: {p.name}")
        assert C.get_last_error() == 32
        for change in (p.unlink, lambda: p.rename(p.with_suffix(".moved"))):
            try:
                change()
            except OSError as e:
                assert e.winerror == 32, (p.name, type(e).__name__, e.winerror)
            else:
                raise AssertionError(f"mutation allowed while held: {p.name}")

    dll = Path(dll).absolute()
    with ExitStack() as stack:
        stack.enter_context(os.add_dll_directory(str(dll.parent)))
        stack.enter_context(os.add_dll_directory(str(dll.parent / "vulkan")))
        m = C.CDLL(str(dll))

        def abi(name, restype, *args):
            f = getattr(m, "mpv_" + name)
            f.restype, f.argtypes = restype, args
            return f

        version = abi("client_api_version", C.c_ulong)()
        assert version == (2 << 16) | 6, f"Unexpected pinned libmpv ABI: {version >> 16}.{version & 65535}"
        print("PASS: verified pinned libmpv ABI 2.6")
        h, char = C.c_void_p, C.c_char_p
        create = abi("create", h)
        setting = abi("set_option_string", C.c_int, h, char, char)
        setprop = abi("set_property_string", C.c_int, h, char, char)
        init = abi("initialize", C.c_int, h)
        destroy = abi("terminate_destroy", None, h)
        cmd = abi("command", C.c_int, h, C.POINTER(char))
        prop = abi("get_property", C.c_int, h, char, C.c_int, h)
        getstr = abi("get_property_string", h, h, char)
        free = abi("free", None, h)
        event = abi("wait_event", C.POINTER(Event), h, C.c_double)
        err = abi("error_string", char, C.c_int)

        def ok(code):
            if code < 0:
                raise RuntimeError(err(code).decode("utf-8", "replace"))

        directory = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="tsugi-watch-lease-")))
        a, b = [directory / n for n in ("generation-a.wav", "generation-b.wav")]
        aa, bb = fixture(440), fixture(660)
        a.write_bytes(aa)
        b.write_bytes(bb)
        sha = lambda blob: hashlib.sha256(blob).hexdigest()
        try:
            take_lease(directory / "missing.wav", sha(aa)).close()
        except OSError as e:
            assert e.winerror == 2, e.winerror
        else:
            raise AssertionError("missing fixture was accepted")
        try:
            take_lease(b, sha(aa)).close()
        except ValueError:
            pass
        else:
            raise AssertionError("same-length alternate WAV accepted")
        lease_a = stack.enter_context(take_lease(a, sha(aa)))
        lease_b = stack.enter_context(take_lease(b, sha(bb)))
        protected(a)
        protected(b)
        ctx = create()
        assert ctx
        stack.callback(destroy, ctx)
        for key, value in (("config", "no"), ("vo", "null"), ("ao", "null"),
                           ("idle", "yes"), ("pause", "yes"), ("load-scripts", "no"), ("ytdl", "no")):
            ok(setting(ctx, key.encode(), value.encode()))
        ok(init(ctx))

        def command(*args):
            encoded = tuple(v.encode("utf-8") for v in args)
            ok(cmd(ctx, (char * (len(args) + 1))(*encoded, None)))

        def load(p):
            command("loadfile", str(p), "replace")
            entry = C.c_int64()
            ok(prop(ctx, b"playlist/0/id", 4, C.byref(entry)))
            name = getstr(ctx, b"playlist/0/filename")
            if not name:
                raise RuntimeError("mpv returned no filename for the expected entry")
            try:
                observed = C.string_at(name).decode("utf-8")
            finally:
                free(name)
            normalize = lambda v: os.path.normcase(os.path.normpath(v))
            assert normalize(observed) == normalize(str(p)), "Unexpected original fixture item"
            return entry.value

        recent, ended = deque(maxlen=32), {}
        active, loaded = None, None

        def until(predicate):
            nonlocal active, loaded
            deadline = time.monotonic() + 10
            while not predicate():
                if time.monotonic() >= deadline:
                    raise TimeoutError(list(recent))
                e = event(ctx, 0.05).contents
                if e.kind in (1, 24):
                    raise RuntimeError(f"unexpected mpv event {e.kind}")
                if e.kind == 6:
                    active = C.cast(e.data, C.POINTER(Start)).contents.entry
                    loaded = None
                if e.kind == 8:
                    loaded = active
                if e.kind == 7:
                    end = C.cast(e.data, C.POINTER(End)).contents
                    ended[end.entry] = (end.reason, end.error)
                    if active == end.entry:
                        active = None
                if e.kind in (6, 7, 8, 21):
                    recent.append((e.kind, active, loaded, dict(ended)))

        def decode(entry):
            until(lambda: loaded == entry and active == entry)
            ok(setprop(ctx, b"pause", b"no"))
            pos = C.c_double()
            until(lambda: active == entry and
                  prop(ctx, b"time-pos", 5, C.byref(pos)) >= 0 and pos.value > .12)
            ok(setprop(ctx, b"pause", b"yes"))

        first = load(a)
        decode(first)
        protected(a)
        second = load(b)
        assert second != first
        until(lambda: first in ended)
        assert ended[first] == (2, 0), ended
        lease_a.close()
        a.rename(a.with_suffix(".moved")).unlink()
        protected(b)
        decode(second)
        protected(b)
        command("stop")
        until(lambda: second in ended)
        assert ended[second] == (2, 0), ended
        lease_b.close()
        b.unlink()
        print("PASS: two real mpv playbacks advanced; verified source held until its matching stop. "
              "Writes, moves and deletion were refused while held; wrong/missing bytes rejected.")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Pass the absolute path to the pinned libmpv DLL")
    go(sys.argv[1])
