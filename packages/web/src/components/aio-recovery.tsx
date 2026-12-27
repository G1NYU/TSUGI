import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Button } from '@aiostreams/ui/button';
import { ConnectionError, JellyfinError } from '@/lib/jellyfin/client';
import { navigate, to } from '@/lib/paths';

/** Fixed, user-facing errors. Server bodies can include private provider URLs. */
export function aioErrorMessage(error: unknown) {
  if (error instanceof JellyfinError) {
    if (error.status === 401) return t`Your session expired. Sign in again to continue.`;
    if (error.status === 403) return t`Your account does not have access to this request. Check the connection in Settings.`;
    if (error.status === 404) return t`The requested item is no longer available from this server.`;
    if (error.status === 408 || error.status === 504) return t`The server took too long to respond. Try again.`;
    if (error.status === 429) return t`The server is receiving too many requests. Wait a moment, then try again.`;
  }
  if (error instanceof ConnectionError || globalThis.navigator?.onLine===false)
    return t`The server could not be reached. Check the connection and try again.`;
  return t`The server could not complete this request. Try again.`;
}

export function aioAuthRequired(error: unknown) {
  return error instanceof JellyfinError && (error.status === 401 || error.status === 403);
}

/** Keep the surrounding page and any already-loaded content mounted during retry. */
export function AioRecovery({error,retry,busy=false,title}:{
  error:unknown;retry:()=>void;busy?:boolean;title?:string;
}) {
  if (!error) return null;
  const auth=aioAuthRequired(error);
  return <div data-ui="aio-recovery" role="status" className="my-2 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.05] p-3 text-sm text-[--muted]">
    <div className="min-w-0 flex-1">
      {title&&<p className="font-semibold text-[--foreground]">{title}</p>}
      <p>{aioErrorMessage(error)}</p>
    </div>
    <Button size="sm" intent="gray-outline" className="rounded-full" loading={busy} onClick={auth?()=>navigate(to.settings('account')):retry}>
      {auth?<Trans>Account settings</Trans>:<Trans>Try again</Trans>}
    </Button>
  </div>;
}
