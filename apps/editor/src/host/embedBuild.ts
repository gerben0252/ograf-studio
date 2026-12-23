/**
 * True in the static embed build (`vite --mode embed`, `.env.embed`). The page that embeds Studio
 * owns the documents and decides what may be contacted, so this build opens no connection by itself
 * and keeps no document, media or plugin in the browser. See docs/HOST_BRIDGE.md.
 */
export function isEmbedBuild(): boolean {
  return import.meta.env.VITE_OGRAF_EMBED === '1';
}

/** The browser database for documents, media and plugins; the embed build has none. */
export function studioIndexedDb(): IDBFactory | undefined {
  return isEmbedBuild() || typeof indexedDB === 'undefined' ? undefined : indexedDB;
}
