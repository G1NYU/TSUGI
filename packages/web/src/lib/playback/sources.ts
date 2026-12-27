import { storedMap } from '@/lib/storage';
import type { BaseItemDto, PlaybackInfoResponse, SourceInfo } from '@/lib/jellyfin/types';

export interface LastVersion {
  id: string;
  release?: string;
  service?: string;
}

const stored = storedMap<LastVersion | string>(
  'aiostreams-web-last-versions',
  500
);

/** The version each item last played in, which resuming it goes straight to. */
export const lastVersions = {
  get(itemId: string): LastVersion | undefined {
    const last = stored.get(itemId);
    return typeof last === 'string' ? { id: last } : last;
  },
  set: (itemId: string, last: LastVersion | undefined) =>
    stored.set(itemId, last),
};

const confirmed = storedMap<string>('tsugi-confirmed-resume-versions', 500);
const scope = (base: string, userId: string, itemId: string) => JSON.stringify([base, userId, itemId]);
export const isResumeVideo = (item: BaseItemDto) => item.Type === 'Movie' || item.Type === 'Episode';
export function confirmedResumeMs(item: BaseItemDto): number {
  const ticks = item.UserData?.PlaybackPositionTicks;
  return isResumeVideo(item) && !item.UserData?.Played && typeof ticks === 'number' &&
    Number.isSafeInteger(ticks) && ticks > 0 && (!item.RunTimeTicks || ticks < item.RunTimeTicks)
    ? Math.floor(ticks / 10000) : 0;
}
const safeVersionId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(id);
export const confirmedVersions = {
  get(base: string, userId: string | undefined, item: BaseItemDto) {
    const id = base && userId && item.Id && isResumeVideo(item) ? confirmed.get(scope(base, userId, item.Id)) : undefined;
    return safeVersionId(id) ? id : undefined;
  },
  set(base: string, userId: string | undefined, item: BaseItemDto, sourceId?: string) {
    if (base && userId && item.Id && isResumeVideo(item) && (sourceId === undefined || safeVersionId(sourceId))) confirmed.set(scope(base, userId, item.Id), sourceId);
  },
};

export const lastVersionOf = (source: SourceInfo): LastVersion => ({
  id: source.Id!,
  release: source.aiostreams?.release,
  service: source.aiostreams?.service,
});

export function findVersion(
  sources: SourceInfo[],
  last: LastVersion | undefined
): SourceInfo | undefined {
  if (!last) return undefined;
  return (
    sources.find((s) => s.Id === last.id) ??
    (last.release
      ? sources.find(
          (s) =>
            s.aiostreams?.release === last.release &&
            s.aiostreams?.service === last.service
        )
      : undefined)
  );
}

/** Notices from addons carry text only. */
export function isNotice(source: SourceInfo): boolean {
  return source.Type === 'Placeholder';
}

export function playableSources(
  info: PlaybackInfoResponse | undefined
): SourceInfo[] {
  return ((info?.MediaSources ?? []) as SourceInfo[]).filter(
    (s) => !isNotice(s)
  );
}

/** Notices by the version each came after, `null` for those before them all. */
export function placedNotices(
  info: PlaybackInfoResponse | undefined,
  versions: SourceInfo[]
): Map<SourceInfo | null, SourceInfo[]> {
  const placed = new Map<SourceInfo | null, SourceInfo[]>();
  for (const notice of (info?.MediaSources ?? []) as SourceInfo[]) {
    if (!isNotice(notice)) continue;
    const at = notice.aiostreams?.index ?? Infinity;
    const after =
      versions.filter((v) => (v.aiostreams?.index ?? -Infinity) < at).pop() ??
      null;
    placed.set(after, [...(placed.get(after) ?? []), notice]);
  }
  return placed;
}
