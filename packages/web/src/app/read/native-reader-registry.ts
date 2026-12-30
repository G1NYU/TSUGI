// Native registry admission and permission states are independent of catalogue
// health and legacy isInstalled. The bridge remains the authority for mutations.
export type ExtensionAdmission = 'review-required' | 'metadata-only' | 'untrusted' | 'ambiguous' | 'owned-elsewhere' | 'obsolete' | 'installed';
export type RegistryExtension = {
  admission?: ExtensionAdmission;
  admissionReason?: string | null;
  isInstalled: boolean;
  isObsolete: boolean;
  hasUpdate?: boolean;
  storeIndexUrl?: string | null;
};
export function canInstallReaderExtension(extension: RegistryExtension, native: boolean): boolean {
  return !extension.isInstalled && !extension.isObsolete && (!native || extension.admission === 'review-required' && !!extension.storeIndexUrl);
}
export function canUpdateReaderExtension(extension: RegistryExtension, native: boolean): boolean {
  return extension.isInstalled && !!extension.hasUpdate && !extension.isObsolete && (!native || extension.admission === 'installed' && !!extension.storeIndexUrl);
}
export function canUninstallReaderExtension(extension: RegistryExtension, native: boolean): boolean {
  return extension.isInstalled && (!native || (extension.admission === 'installed' || extension.admission === 'obsolete') && !!extension.storeIndexUrl);
}
export type NativeUninstallResult = { status: 'cancelled' } | { status: 'uninstalled'; package: string; versionCodeLong: string; retainedData: true };
export function checkedNativeUninstallResult(value: unknown, pkg: string): NativeUninstallResult {
  const x = value as NativeUninstallResult;
  if (x?.status === 'cancelled') return x;
  if (x?.status === 'uninstalled' && x.package === pkg && x.retainedData === true &&
    typeof x.versionCodeLong === 'string' && /^[1-9]\d{0,18}$/.test(x.versionCodeLong)) return x;
  throw Error('The uninstall result could not be verified. Reload the extension list.');
}
export type NativeExtensionResult = { status: 'cancelled' } | { status: 'installed'; action: 'install' | 'update'; package: string; versionName: string; versionCodeLong: string };
export function checkedNativeExtensionResult(value: unknown, pkg: string, action: 'install' | 'update'): NativeExtensionResult {
  const x = value as NativeExtensionResult;
  if (x?.status === 'cancelled') return x;
  if (x?.status === 'installed' && x.package === pkg && x.action === action &&
    typeof x.versionName === 'string' && x.versionName.length > 0 && x.versionName.length <= 500 &&
    typeof x.versionCodeLong === 'string' && /^[1-9]\d{0,18}$/.test(x.versionCodeLong)) return x;
  throw Error('The extension result could not be verified. Reload the extension list.');
}

const operationBits = { popular: 1, search: 2, details: 4, pages: 8, image: 16 } as const;
export type ReaderNetworkOperation = keyof typeof operationBits;
export type ReaderNetworkScope = {
  metadataOrigins: string[]; mediaOrigins: string[]; capabilities: number; operations: ReaderNetworkOperation[];
};
export type ReaderSourcePermission = {
  source: string; package: string; versionCodeLong: string;
  artifactSha256: string; catalogSha256: string | null;
  status: 'metadata-only' | 'review-required' | 'approved'; reason: string | null;
  available: ReaderNetworkScope & { reviewableMedia: boolean }; approved: (ReaderNetworkScope & { dynamicMediaOrigins: string[] }) | null;
  networkPolicyVerified: boolean;
};
const exactText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;
const hash = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
function canonicalOrigin(value: unknown): value is string {
  if (!exactText(value, 260)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !url.port &&
      !url.username && !url.password && url.hostname.includes('.') &&
      !/^[0-9.]+$/.test(url.hostname) && !url.hostname.endsWith('.');
  } catch { return false; }
}
function origins(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 64 && value.every(canonicalOrigin) && new Set(value).size === value.length;
}
function scope(value: unknown): value is ReaderNetworkScope {
  const x = value as ReaderNetworkScope;
  if (!x || !origins(x.metadataOrigins) || !origins(x.mediaOrigins) || !Array.isArray(x.operations) || x.operations.length > 5 ||
    new Set(x.operations).size !== x.operations.length || x.operations.some(op => !Object.hasOwn(operationBits, op))) return false;
  return Number.isInteger(x.capabilities) && x.capabilities === x.operations.reduce((mask, op) => mask | operationBits[op], 0);
}
function subset(approved: ReaderNetworkScope, available: ReaderNetworkScope): boolean {
  return approved.metadataOrigins.every(x => available.metadataOrigins.includes(x)) &&
    approved.mediaOrigins.every(x => available.mediaOrigins.includes(x)) &&
    approved.operations.every(x => available.operations.includes(x));
}
export function checkedSourcePermission(value: unknown, source: string): ReaderSourcePermission {
  const x = value as ReaderSourcePermission;
  if (x && x.source === source && exactText(x.package, 300) && typeof x.versionCodeLong === 'string' &&
    /^[1-9]\d{0,18}$/.test(x.versionCodeLong) && hash(x.artifactSha256) && (x.catalogSha256 === null || hash(x.catalogSha256)) &&
    ['metadata-only', 'review-required', 'approved'].includes(x.status) && (x.reason === null || exactText(x.reason, 1000)) &&
    scope(x.available) && typeof x.available.reviewableMedia === 'boolean' &&
    (!x.available.reviewableMedia || x.available.operations.includes('pages')) && typeof x.networkPolicyVerified === 'boolean' &&
    (x.status === 'approved' ? scope(x.approved) && subset(x.approved, x.available) &&
      origins(x.approved.dynamicMediaOrigins) && (x.available.reviewableMedia || !x.approved.dynamicMediaOrigins.length)
      : x.approved === null && !x.networkPolicyVerified)) return x;
  throw Error('The source permission response could not be verified. Reload permissions.');
}
export function checkedSourceRevocation(value: unknown, source: string): { status: 'revoked'; source: string; revoked: boolean } {
  const x = value as { status: 'revoked'; source: string; revoked: boolean };
  if (x?.status === 'revoked' && x.source === source && typeof x.revoked === 'boolean') return x;
  throw Error('The revocation response could not be verified. Reload permissions.');
}
