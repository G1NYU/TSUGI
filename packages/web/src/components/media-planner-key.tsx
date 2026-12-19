import { Trans } from '@lingui/react/macro';
import { supportsNvidiaPlanner } from '@/lib/media-planner';

export function MediaPlannerKey({value, onChange, disabled}: {
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
}) {
  if (!supportsNvidiaPlanner()) return null;
  return <details className="text-sm">
    <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[--tsugi-accent]">
      <Trans>NVIDIA (optional, for testing)</Trans>
    </summary>
    <p className="mt-2 text-[--tsugi-muted]"><Trans>With a key, generating a preview sends your request and shortlisted titles and metadata to NVIDIA. The key is not saved.</Trans></p>
    <label className="mt-3 grid gap-2">
      <span><Trans>NVIDIA API key</Trans></span>
      <input type="password" autoComplete="off" spellCheck={false} inputMode="text" maxLength={256}
        className="min-h-11 w-full rounded-lg bg-[--tsugi-panel] px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[--tsugi-accent]"
        disabled={disabled} value={value} onChange={event => onChange(event.target.value)} />
    </label>
  </details>;
}
