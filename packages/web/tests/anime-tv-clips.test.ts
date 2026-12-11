import { describe, expect, it, vi } from 'vitest';
import type { AnimeThemeCredit } from '../src/lib/music/anime-themes';
import { animeThemesClipRequest, findAnimeThemesClip, parseAnimeThemesClip } from '../src/lib/music/anime-tv-clips';

const credit: AnimeThemeCredit = { key: 'test', anime: 'Fixture Anime', animeId: 55, themeId: 77,
  theme: { title: 'Theme Song', artists: ['Artist'], kind: 'OP', number: 1 } };
const audio = 'https://a.animethemes.moe/Fixture-OP1.ogg', video = 'https://v.animethemes.moe/Fixture-OP1.webm';
const row = { id: 55, name: credit.anime, slug: 'fixture_anime', resources: [
  { site: 'MyAnimeList', external_id: 555 },
], animethemes: [{ id: 77, type: 'OP', sequence: null, slug: 'OP1', song: { title: credit.theme.title, artists: [{ name: 'Artist' }] },
  animethemeentries: [{ version: 1, videos: [{ link: video, audio: { link: audio } }] }] }] };
const payload = (anime: unknown[] = [row]) => ({ anime, meta: { last_page: 1 } });

describe('AnimeThemes TV cut', () => {
  it('resolves the documented audio URL for the exact anime/theme and links to the provider', async () => {
    const fetch = vi.fn(async () => Response.json(payload()));
    const found = await findAnimeThemesClip(credit, new AbortController().signal, fetch);
    expect(found).toEqual({ source: 'animethemes', media: 'audio', url: audio, pageUrl: 'https://animethemes.moe/anime/fixture_anime/OP1' });
    const [url, options] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.searchParams.get('filter[id]')).toBe('55');
    expect(url.searchParams.get('include')).toContain('animethemes.animethemeentries.videos.audio');
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' });
  });

  it('verifies MAL mapping instead of confusing equal numeric IDs across databases', () => {
    const mal = { ...credit, provider: 'mal' as const, animeId: 555, themeId: 888 };
    expect(animeThemesClipRequest(mal)?.searchParams.get('filter[external_id]')).toBe('555');
    expect(parseAnimeThemesClip(payload(), mal)?.url).toBe(audio);
    expect(parseAnimeThemesClip(payload(), { ...mal, animeId: 55 })).toBeNull();
    expect(parseAnimeThemesClip(payload([row, { ...row, id: 56 }]), mal)).toBeNull();
  });

  it('rejects ambiguous or wrong seasons, theme IDs, versions, scores and paths', () => {
    expect(parseAnimeThemesClip(payload([{ ...row, id: 999 }]), credit)).toBeNull();
    expect(parseAnimeThemesClip(payload(), { ...credit, themeId: 99 })).toBeNull();
    expect(parseAnimeThemesClip(payload(), { ...credit, theme: { ...credit.theme, title: 'Different song' } })).toBeNull();
    expect(parseAnimeThemesClip(payload(), { ...credit, theme: { ...credit.theme, number: 2 } })).toBeNull();
    expect(parseAnimeThemesClip(payload(), { ...credit, theme: { ...credit.theme, kind: 'ED' } })).toBeNull();
    const wrongLink = { ...row.animethemes[0], animethemeentries: [{ version: 1, videos: [{
      link: 'https://v.animethemes.moe.example.test/Unrelated.webm', audio: { link: 'https://a.animethemes.moe/private.ogg?token=other' },
    }] }] };
    expect(parseAnimeThemesClip(payload([{ ...row, animethemes: [wrongLink] }]), credit)).toBeNull();
  });

  it('never substitutes audio for a video-only request', () => {
    expect(parseAnimeThemesClip(payload(), credit, true)?.url).toBe(video);
    const theme = row.animethemes[0];
    const audioOnly = payload([{ ...row, animethemes: [{ ...theme, animethemeentries: [
      { videos: [{ audio: { link: audio } }] },
    ] }] }]);
    expect(parseAnimeThemesClip(audioOnly, credit, true)).toBeNull();
  });

  it('accepts the exact public WebM when no audio link is available, but not a flagged spoiler clip', () => {
    const theme = row.animethemes[0];
    const withVideo = (spoiler: boolean) => payload([{ ...row, animethemes: [{ ...theme, animethemeentries: [
      { spoiler, videos: [{ link: video }] },
    ] }] }]);
    expect(parseAnimeThemesClip(withVideo(false), credit)?.media).toBe('video');
    expect(parseAnimeThemesClip(withVideo(true), credit)).toBeNull();
  });
});
