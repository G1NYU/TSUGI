import React from 'react';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useNativeMusicDialog } from './use-native-music-dialog';
import type { useRememberedMusicFolder } from './use-remembered-folder';

export function FolderRecoveryDialog({folder}: {folder: ReturnType<typeof useRememberedMusicFolder>}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  useNativeMusicDialog(dialog);
  const preview = folder.preview;
  if (!preview) return null;
  return <dialog ref={dialog} className="tsugi-global-settings tsugi-track-download" aria-label={t`Locate music folder`} onCancel={event=>{event.preventDefault();folder.cancelPreview();}}>
    <header><h2><Trans>Locate music folder</Trans></h2><button className="tsugi-read-action" type="button" disabled={folder.busy} onClick={folder.cancelPreview}><Trans>Cancel</Trans></button></header>
    <p className="tsugi-track-download-title break-words">{preview.handle.name}</p>
    <p className="mb-3 text-sm text-[--tsugi-muted]"><Trans>Matches use the same relative path, file size and last modified time. File contents are not compared. Unmatched tracks keep their old playlist identities; playlists are not rewritten.</Trans></p>
    <dl className="grid grid-cols-2 gap-2 my-3 text-sm">
      <dt><Trans>Existing tracks matched</Trans></dt><dd className="text-end tabular-nums">{preview.matched}</dd>
      <dt><Trans>Previous tracks not found</Trans></dt><dd className="text-end tabular-nums">{preview.missing}</dd>
      <dt><Trans>New or changed files</Trans></dt><dd className="text-end tabular-nums">{preview.unmatched}</dd>
    </dl>
    {preview.matchedPaths.length > 0 && <details className="my-3"><summary><Trans>Matched paths</Trans></summary><ul className="text-sm max-h-40 overflow-auto">{preview.matchedPaths.map(path=><li key={path} className="break-all">{path}</li>)}</ul></details>}
    {preview.truncated&&<p className="mb-3 text-sm text-amber-200"><Trans>Only the bounded folder scan is included in this preview.</Trans></p>}
    {folder.folderError&&<p role="alert" className="mb-3 text-sm text-amber-200"><Trans>Files changed while you were reviewing. Check the updated matches before continuing.</Trans></p>}
    <button type="button" className="tsugi-read-action" disabled={folder.busy} onClick={()=>void folder.applyPreview()}>{folder.busy?<Trans>Checking folder…</Trans>:preview.matched?<Trans>Relink matched tracks</Trans>:<Trans>Use this folder</Trans>}</button>
  </dialog>;
}
