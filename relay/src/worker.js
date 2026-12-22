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
import { answer, pageOf } from "./page.mjs";
import * as db from "./store.mjs";

const MAX_BODY_BYTES = 1_000_000;

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    db.init(this.sql);
  }

  append(rows) { return db.append(this.sql, rows); }
  read(since, limit, session) { return db.read(this.sql, since, limit, session); }   // the answer's JSON text
  sessions() { return db.sessions(this.sql); }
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
  return jsonText(JSON.stringify(data), status);
}

function jsonText(text, status = 200) {
  return new Response(text, {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// each page with its headers, worked out once per isolate from the page's own script and text
let viewerPage = null, chipPage = null;

function serve(page, request) {
  const { status, headers, body } = answer(page, request.headers.get("If-None-Match"));
  return new Response(body, { status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const store = env.STORE.get(env.STORE.idFromName("main"));

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      viewerPage = viewerPage || (await pageOf(viewer, await cspFor(viewer)));
      return serve(viewerPage, request);
    }

    if (request.method === "GET" && url.pathname === "/chip") { // the isometric chip view (docs/chip-handoff.md)
      chipPage = chipPage || (await pageOf(chip, await cspFor(chip)));   // the same hash-based CSP as the viewer
      return serve(chipPage, request);
    }

    if (url.pathname === "/event" && request.method === "POST") {
      if (!env.POST_KEY || !same(bearer(request), env.POST_KEY)) return json({ error: "unauthorized" }, 401);
      if (+request.headers.get("Content-Length") > MAX_BODY_BYTES) return json({ error: "too large" }, 413);   // before reading it
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
      let data;
      try {
        data = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        return json({ error: "bad json" }, 400);
      }
      const rows = db.rowsFrom(data);   // one hook event, one {ts, event}, or an array of either
      const n = await store.append(rows);
      return json({ stored: n });
    }

    if (request.method === "GET" && (url.pathname === "/events" || url.pathname === "/sessions")) {
      if (!env.READ_KEY || !same(bearer(request), env.READ_KEY)) return json({ error: "unauthorized" }, 401);
      if (url.pathname === "/sessions") return json({ sessions: await store.sessions() });
      const { since, limit } = db.pageArgs(url.searchParams);
      return jsonText(await store.read(since, limit, url.searchParams.get("session") || ""));
    }

    return json({ error: "not found" }, 404);
  },
};
