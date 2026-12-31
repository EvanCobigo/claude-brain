// Serves an HTML view with its headers, and 304 when the browser already has this version. Used by the worker and the dev relay.
import { sha256b64, withoutScripts } from "./csp.mjs";

// The ETag covers the policy as well as the page: a browser may keep the old Content-Security-Policy after a 304, so a
// changed policy must count as a new version. It is weak because Cloudflare compresses the page on its way.
export async function pageOf(html, csp) {
  return {
    html,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ETag: `W/"${await sha256b64(csp + "\n" + withoutScripts(html))}"`,   // the policy already holds the hash of every script, which is nearly all of the page: no need to hash them again
    },
  };
}

// If-None-Match may be *, or a list of tags, each weak or strong; for a GET only the quoted part counts
export function matches(ifNoneMatch, etag) {
  const h = (ifNoneMatch || "").trim(), want = etag.replace(/^W\//, "");
  return h === "*" || (h.match(/"[^"]*"/g) || []).includes(want);
}

// {status, headers, body} for a GET of the page
export function answer(page, ifNoneMatch) {
  if (!matches(ifNoneMatch, page.headers.ETag)) return { status: 200, headers: page.headers, body: page.html };
  const { "Content-Type": _, ...headers } = page.headers;   // a 304 has no content to describe
  return { status: 304, headers, body: null };
}
