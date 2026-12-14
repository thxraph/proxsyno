/**
 * Minimal Cookie-header parser for the WebSocket upgrade handshake (Express's
 * cookie-parser only runs on HTTP routes). Must never throw: it runs on
 * unauthenticated input inside the server's "upgrade" handler.
 */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v; // malformed %-escape: keep the raw value (like cookie-parser)
    }
  }
  return out;
}
