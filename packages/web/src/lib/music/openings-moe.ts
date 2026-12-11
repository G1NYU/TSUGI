import { boundedThemeTitle, fetchAnimeCatalogueJSON, type AnimeThemeCredit } from './anime-themes';

const ORIGIN = 'https://openings.moe';
// The public metadata endpoints cache for five minutes. Keep only a successful,
// bounded catalogue, shared by lookups in this app session.
const LIST_TTL = 5 * 60 * 1000;
const MAX_ROWS = 8000;
const safeSegment = /^[\p{L}\p{N}][\p{L}\p{N} ._()!'+:&@,~\-]{0,239}$/u;
const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined;
const normalized = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
type CatalogueRow = { uid: string; series: string; title: string; artist: string };
const catalogues = new WeakMap<typeof fetch, { expires: number; rows: CatalogueRow[] }>();

function segment(value: unknown): string | undefined {
  return typeof value === 'string' && safeSegment.test(value) && !value.includes('..') ? value : undefined;
}

function readRow(value: unknown): CatalogueRow | undefined {
  const item = object(value), song = object(item?.song);
  const uid = segment(item?.uid);
  const series = boundedThemeTitle(item?.source);
  const title = boundedThemeTitle(song?.title);
  const artist = boundedThemeTitle(song?.artist);
  return uid && series && title && artist
    ? { uid, series: normalized(series), title: normalized(title), artist: normalized(artist) }
    : undefined;
}

async function list(signal: AbortSignal, request: typeof fetch): Promise<CatalogueRow[]> {
  const cached = catalogues.get(request);
  if (cached && cached.expires > Date.now()) return cached.rows;
  const raw = await fetchAnimeCatalogueJSON(new URL('/api/list.php', ORIGIN), signal, request);
  if (!Array.isArray(raw) || raw.length > MAX_ROWS) throw new Error('openings-moe-response');
  const rows = raw.flatMap(row => {
    const item = readRow(row);
    return item ? [item] : [];
  });
  signal.throwIfAborted();
  catalogues.set(request, { expires: Date.now() + LIST_TTL, rows });
  return rows;
}

function exactArtistCredits(artists: string[]): Set<string> {
  const names = artists.map(normalized).filter(Boolean);
  if (names.length < 2) return new Set(names);
  const leading = names.slice(0, -1).join(', ');
  const last = names[names.length - 1];
  return new Set([
    names.join(', '), names.join(' & '), names.join(' and '),
    // eslint-disable-next-line lingui/no-unlocalized-strings -- separators in upstream performer credits
    leading + ' and ' + last, leading + ', and ' + last, leading + ' & ' + last,
  ]);
}

/** Public OP/ED clip only; never reinterpret an unmatched season or a random
 * Details API fallback as the user's selected credit. */
export async function findOpeningsMoeClip(credit: AnimeThemeCredit, signal: AbortSignal, request: typeof fetch = fetch):
Promise<{ source: 'openings-moe'; url: string; media: 'video'; pageUrl: string } | null> {
  signal.throwIfAborted();
  const series = normalized(credit.anime), title = normalized(credit.theme.title), artists = exactArtistCredits(credit.theme.artists);
  if (!series || !title || !artists.size) return null;
  // eslint-disable-next-line lingui/no-unlocalized-strings -- Openings.moe UID labels
  const kind = credit.theme.kind === 'OP' ? 'Opening' : 'Ending';
  const matches = new Set((await list(signal, request)).filter(row => {
    const label = /^(Opening|Ending)(\d{0,3})(?:[a-z])?-/iu.exec(row.uid);
    return label && label[1].toLowerCase() === kind.toLowerCase() &&
      (credit.theme.number === null || Number(label[2] || 1) === credit.theme.number) &&
      row.series === series && row.title === title && artists.has(row.artist);
  }).map(row => row.uid));
  if (matches.size !== 1) return null;
  const uid = [...matches][0];
  const details = new URL('/api/details.php', ORIGIN);
  details.searchParams.set('uid', uid);
  details.searchParams.set('strict', '1');
  const raw = await fetchAnimeCatalogueJSON(details, signal, request);
  signal.throwIfAborted();
  const data = object(object(raw)?.data), confirmed = readRow(data);
  if (!data || !confirmed || confirmed.uid !== uid || confirmed.series !== series || confirmed.title !== title ||
      !artists.has(confirmed.artist) || data.type !== credit.theme.kind || data.hidden === true || data.path !== 'video') return null;
  const file = segment(data.file);
  if (!file || !Array.isArray(data.mime) || data.mime.length > 10) return null;
  const mimes = data.mime.filter((mime): mime is string => typeof mime === 'string').map(mime => mime.split(';')[0].trim());
  const extension = mimes.includes('video/mp4') ? 'mp4' : mimes.includes('video/webm') ? 'webm' : undefined;
  if (!extension) return null;
  // Metadata may not supply arbitrary navigation or media origins.
  const url = new URL('/video/' + encodeURIComponent(file) + '.' + extension, ORIGIN);
  const page = new URL('/', ORIGIN);
  page.searchParams.set('uid', uid);
  page.searchParams.set('strict', '1');
  return { source: 'openings-moe', url: url.href, media: 'video', pageUrl: page.href };
}
