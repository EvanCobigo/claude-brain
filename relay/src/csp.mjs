// The viewer's Content-Security-Policy: scripts run only if their text hashes to one listed here, so no
// 'unsafe-inline' for scripts. The hash is taken from the served page itself, so it always matches the
// viewer that is deployed. Used by the worker, the dev relay and the tests.

// the text of every inline <script> (no src) in a page, exactly as the browser hashes it. The HTML parser turns every
// CRLF and lone CR into LF before a script's text is hashed, so a page saved with Windows line endings (as a deploy from
// a Windows checkout is) must be normalised the same way, or its hash never matches and the viewer stays dark.
export function inlineScripts(html) {
  const out = [];
  for (const m of String(html).replace(/\r\n?/g, "\n").matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) if (!/\bsrc\s*=/i.test(m[1] || "")) out.push(m[2]);
  return out;
}

// the page with the text of those scripts taken out
export const withoutScripts = (html) => String(html).replace(/(<script(\s[^>]*)?>)[\s\S]*?<\/script>/gi, (all, open, a) => /\bsrc\s*=/i.test(a || "") ? all : open);

export async function sha256b64(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}

export async function cspFor(html) {
  const hashes = await Promise.all(inlineScripts(html).map(sha256b64));
  return [
    "default-src 'self'",
    "script-src " + (hashes.length ? hashes.map((h) => `'sha256-${h}'`).join(" ") : "'none'"),
    "style-src 'unsafe-inline'",   // inline style attributes and the one <style> block; no script can run through them
    "img-src 'self' blob: data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    ...(html.includes("serviceWorker.register(") ? ["worker-src 'self'"] : []),   // only for a page that has one (the chip's alerts); its manifest falls under default-src
  ].join("; ");
}
