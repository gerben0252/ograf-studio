/** Host-mode detection and origin pinning for the host bridge (see docs/HOST_BRIDGE.md). */
export interface HostBridgeConfig {
  /** Exact origin of the embedding page; every message in or out is pinned to it. */
  allowedOrigin: string;
}

export interface HostEnvironment {
  inFrame: boolean;
  search: string;
  hash: string;
  /** `location.ancestorOrigins[0]` where the browser provides it. */
  parentOrigin?: string | null;
  referrer?: string;
  selfOrigin: string;
}

/** Normalizes an http(s) origin; returns null for anything else (`*`, `null`, file:, junk). */
export function normalizeHostOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function hashParams(hash: string): URLSearchParams {
  return new URLSearchParams(hash.replace(/^#/, ''));
}

/** Decides whether host mode is active and which parent origin is trusted. Pure for testing. */
export function resolveHostBridgeConfig(env: HostEnvironment): HostBridgeConfig | null {
  if (!env.inFrame) return null;
  const query = new URLSearchParams(env.search);
  const hash = hashParams(env.hash);
  const enabled = query.get('host') === '1' || hash.has('host');
  if (!enabled) return null;
  const explicit = query.get('hostOrigin') ?? hash.get('hostOrigin');
  if (explicit !== null) {
    // An explicit but invalid origin disables the bridge instead of silently widening trust.
    const origin = normalizeHostOrigin(explicit);
    return origin ? { allowedOrigin: origin } : null;
  }
  const inferred =
    normalizeHostOrigin(env.parentOrigin) ??
    normalizeHostOrigin(env.referrer) ??
    normalizeHostOrigin(env.selfOrigin);
  return inferred ? { allowedOrigin: inferred } : null;
}

function currentHostBridgeConfig(): HostBridgeConfig | null {
  // Every window in a browser has a parent; a stand-in window in a test has none.
  if (typeof window === 'undefined' || !window.parent) return null;
  let inFrame = false;
  try {
    inFrame = window.parent !== window;
  } catch {
    inFrame = true;
  }
  return resolveHostBridgeConfig({
    inFrame,
    search: window.location.search,
    hash: window.location.hash,
    parentOrigin: window.location.ancestorOrigins?.[0] ?? null,
    referrer: document.referrer,
    selfOrigin: window.location.origin,
  });
}

/** Resolved once at startup; null when Studio is not hosted. */
export const hostBridgeConfig: HostBridgeConfig | null = currentHostBridgeConfig();

export function isHostMode(): boolean {
  return hostBridgeConfig !== null;
}
