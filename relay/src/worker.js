// claude-brain relay: cloud Claude Code sessions POST hook events here,
// and the viewer (or the claude-brain terminal app) reads them back.
//
// Secrets (set with `npx wrangler secret put NAME`):
//   POST_KEY  sessions must send it as "Authorization: Bearer <POST_KEY>"
//   READ_KEY  viewers must send it as "Authorization: Bearer <READ_KEY>"
//
// Events live in one SQLite-backed Durable Object and are kept for 7 days.

import { DurableObject } from "cloudflare:workers";
import viewer from "./viewer.html";
import chip from "./chip.html";
import { cspFor } from "./csp.mjs";

const RETENTION_SECONDS = 7 * 24 * 3600;
const MAX_BODY_BYTES = 1_000_000;
const MAX_EVENT_BYTES = 64_000;

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      ts REAL NOT NULL,
      session TEXT NOT NULL,
      body TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS events_session ON events(session, seq)");
  }

  append(rows) {
    for (const r of rows) {
      this.sql.exec("INSERT INTO events (ts, session, body) VALUES (?, ?, ?)", r.ts, r.session, r.body);
    }
    if (Math.random() < 0.02) {
      this.sql.exec("DELETE FROM events WHERE ts < ?", Date.now() / 1000 - RETENTION_SECONDS);
    }
    return rows.length;
  }

  read(since, limit, session) {
    const rows = session
      ? this.sql.exec("SELECT seq, body FROM events WHERE seq > ? AND session = ? ORDER BY seq LIMIT ?", since, session, limit).toArray()
      : this.sql.exec("SELECT seq, body FROM events WHERE seq > ? ORDER BY seq LIMIT ?", since, limit).toArray();
    return rows;
  }

  sessions() {
    return this.sql
      .exec("SELECT session, MIN(ts) AS first, MAX(ts) AS last, COUNT(*) AS events FROM events GROUP BY session ORDER BY last DESC LIMIT 100")
      .toArray();
  }
}

function bearer(request) {
  const h = request.headers.get("Authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

function same(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  if (!b || x.byteLength !== y.byteLength) return false;
  return crypto.subtle.timingSafeEqual(x, y);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

let viewerCsp = null;   // computed once per isolate from the viewer's own script
let chipCsp = null;     // the same for the chip view

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const store = env.STORE.get(env.STORE.idFromName("main"));

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      viewerCsp = viewerCsp || (await cspFor(viewer));
      return new Response(viewer, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
          "Content-Security-Policy": viewerCsp,
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        },
      });
    }

    if (request.method === "GET" && url.pathname === "/chip") { // the isometric chip view (docs/chip-handoff.md)
      chipCsp = chipCsp || (await cspFor(chip));   // the same hash-based CSP as the viewer
      return new Response(chip, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
          "Content-Security-Policy": chipCsp,
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        },
      });
    }

    if (url.pathname === "/event" && request.method === "POST") {
      if (!env.POST_KEY || !same(bearer(request), env.POST_KEY)) return json({ error: "unauthorized" }, 401);
      const text = await request.text();
      if (text.length > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        return json({ error: "bad json" }, 400);
      }
      // Accepts one hook event, one {ts, event}, or an array of either.
      const items = Array.isArray(data) ? data : [data];
      const now = Date.now() / 1000;
      const rows = [];
      for (const it of items.slice(0, 500)) {
        if (!it || typeof it !== "object") continue;
        const event = it.event && typeof it.event === "object" ? it.event : it;
        let ts = typeof it.ts === "number" && it.event ? it.ts : now;
        if (!(ts > now - RETENTION_SECONDS && ts < now + 300)) ts = now;
        const body = JSON.stringify({ ts, event });
        if (body.length > MAX_EVENT_BYTES) continue;
        rows.push({ ts, session: String(event.session_id || "default").slice(0, 100), body });
      }
      const n = await store.append(rows);
      return json({ stored: n });
    }

    if (request.method === "GET" && (url.pathname === "/events" || url.pathname === "/sessions")) {
      if (!env.READ_KEY || !same(bearer(request), env.READ_KEY)) return json({ error: "unauthorized" }, 401);
      if (url.pathname === "/sessions") return json({ sessions: await store.sessions() });
      const since = Math.max(0, parseInt(url.searchParams.get("since") || "0", 10) || 0);
      const limit = Math.min(2000, Math.max(1, parseInt(url.searchParams.get("limit") || "1000", 10) || 1000));
      const session = url.searchParams.get("session") || "";
      const rows = await store.read(since, limit, session);
      const events = rows.map((r) => ({ seq: r.seq, ...JSON.parse(r.body) }));
      const next = rows.length ? rows[rows.length - 1].seq : since;
      return json({ events, next, more: rows.length === limit });
    }

    return json({ error: "not found" }, 404);
  },
};
