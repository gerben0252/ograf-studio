/**
 * True in the static embed build (`vite --mode embed`, `.env.embed`). A page that embeds Studio owns
 * the documents and decides what may be contacted, so this build opens no connection and keeps no
 * document, media or plugin on its own; see docs/HOST_BRIDGE.md.
 */
export function isEmbedBuild(): boolean {
  return import.meta.env.VITE_OGRAF_EMBED === '1';
}
