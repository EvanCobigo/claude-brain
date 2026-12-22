// What makes the chip view an app on a Home Screen: its manifest, its service worker and its icons, as {headers, body} per path.
// All of it is public like the page itself, so nothing here may hold a key or anything about the user. Used by the worker and the dev relay.
import { ICONS } from "./icons.mjs";

export const MANIFEST = { id: "/chip", name: "claude-brain", short_name: "claude-brain", start_url: "/chip", scope: "/", display: "standalone", background_color: "#070b12", theme_color: "#0b111b",
  icons: [192, 512].map((n) => ({ src: `/chip-icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" })) };

// The service worker: it shows an alert and opens the page. No fetch handler, so it never sees or keeps a page, an event or the read key.
// Every push must show something, or Safari takes the permission away: so also one that can't be read.
export const SW = `"use strict";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("push", (ev) => {
  let d = {}; try { d = ev.data.json() || {}; } catch {}
  const s = /^[\\w.:-]{1,100}$/.test(d.s || "") ? d.s : "", kind = String(d.k || "").slice(0, 10);
  ev.waitUntil(self.registration.showNotification("claude-brain", { body: (typeof d.t === "string" ? d.t.slice(0, 80) : "Claude needs you") + (s ? " · session " + s.slice(0, 6) : ""), tag: kind + "|" + s, renotify: true, icon: "/chip-icon-192.png", data: { s } }));
});
self.addEventListener("notificationclick", (ev) => {
  ev.notification.close();
  const s = (ev.notification.data && ev.notification.data.s) || "", url = "/chip" + (s ? "?session=" + encodeURIComponent(s) : "");
  ev.waitUntil((async () => { // an open chip page goes to the session, else a new one opens on it
    const open = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).find((c) => new URL(c.url).pathname === "/chip");
    if (open) try { await open.focus(); open.postMessage({ session: s }); return; } catch {}
    await self.clients.openWindow(url);
  })());
});
`;

const file = (type, body, more) => ({ headers: { "Content-Type": type, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", ...more }, body });
export function appFile(path) { // or null
  if (path === "/chip.webmanifest") return file("application/manifest+json", JSON.stringify(MANIFEST));
  if (path === "/chip-sw.js") return file("text/javascript; charset=utf-8", SW, { "Content-Security-Policy": "default-src 'none'" });   // it loads nothing
  const n = (path.match(/^\/chip-icon-(\d+)\.png$/) || [])[1];
  return n && Object.hasOwn(ICONS, n) ? file("image/png", Uint8Array.from(atob(ICONS[n]), (c) => c.charCodeAt(0)), { "Cache-Control": "public, max-age=86400" }) : null;
}
