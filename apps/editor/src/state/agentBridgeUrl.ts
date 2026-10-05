export interface BrowserLocation {
  protocol: string;
  host: string;
}

/** Returns null when the agent bridge is disabled (`off`), e.g. for static embedded builds. */
export function resolveAgentBridgeUrl(
  configuredUrl: string | undefined,
  location: BrowserLocation,
): string | null {
  if (configuredUrl === 'off') return null;
  if (configuredUrl && configuredUrl !== 'same-origin') return configuredUrl;
  if (configuredUrl === 'same-origin') {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${location.host}/editor`;
  }
  return 'ws://127.0.0.1:4318/editor';
}
