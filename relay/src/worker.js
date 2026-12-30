// claude-brain relay: cloud Claude Code sessions POST hook events here,
// and the viewer (or the claude-brain terminal app) reads them back.
//
// Secrets (set with `npx wrangler secret put NAME`):
//   POST_KEY  sessions must send it as "Authorization: Bearer <POST_KEY>"
//   READ_KEY  viewers must send it as "Authorization: Bearer <READ_KEY>"
//
// Optional variable: PUSH_SUBJECT, a contact (https: or mailto:) the push services see with every alert (see alerts.mjs).
//
// Optional variable: MEMORY_DAYS, how long the short note of a session is kept (see memory.mjs; 400 by default, 0: only as long as its events).
//
// Events live in one SQLite-backed Durable Object and are kept for 7 days.

import { DurableObject } from "cloudflare:workers";
import viewer from "./viewer.html";
import chip from "./chip.html";
import { cspFor } from "./csp.mjs";
import { answer, pageOf } from "./page.mjs";
import * as db from "./store.mjs";
import { ACTIONS, Alerts, MAX_BODY } from "./alerts.mjs";
import { Memory, sqlNotes } from "./memory.mjs";
import { Offices, openArgs, sqlOffices, sqlPast } from "./offices.mjs";
import { appFile } from "./sw.mjs";

const MAX_BODY_BYTES = 1_000_000;

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    db.init(this.sql);
    const days = env.MEMORY_DAYS === undefined || env.MEMORY_DAYS === "" ? undefined : env.MEMORY_DAYS, notes = sqlNotes(this.sql);
    this.memory = new Memory({ store: notes, days, events: db.RETENTION_SECONDS });
    this.offices = new Offices({ store: sqlOffices(this.sql), events: notes.after, notes: sqlPast(this.sql, notes.at), days, keep: db.RETENTION_SECONDS });
    this.alerts = new Alerts({ kv: db.sqlKv(this.sql), subject: env.PUSH_SUBJECT, setAlarm: (ms) => { Promise.resolve(ctx.storage.setAlarm(ms)).catch(() => {}); } });
  }

  append(rows) { const n = db.append(this.sql, rows); this.memory.append(n); this.offices.append(n); this.alerts.append(rows); return n; }   // alerts never throw, and only the alarm sends
  async alarm() { try { await this.alerts.run(); } catch (err) { console.error("alarm:", err?.name); } }
  push(action, text) { return this.alerts.request(action, text); }
  read(since, limit, session) { return db.read(this.sql, since, limit, session); }   // the answer's JSON text
  sessions() { return this.memory.sessions(); }
  notes() { return this.memory.notes(); }
  building(since, open) { return this.offices.view(since, open); }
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

    if (request.method === "GET" && ["/events", "/sessions", "/memory", "/offices"].includes(url.pathname)) {
      if (!env.READ_KEY || !same(bearer(request), env.READ_KEY)) return json({ error: "unauthorized" }, 401);
      if (url.pathname === "/sessions") return jsonText(await store.sessions());
      if (url.pathname === "/memory") return jsonText(await store.notes());
      if (url.pathname === "/offices") return jsonText(await store.building(...openArgs(url.searchParams)));
      const { since, limit } = db.pageArgs(url.searchParams);
      return jsonText(await store.read(since, limit, url.searchParams.get("session") || ""));
    }

    if (url.pathname.startsWith("/push/")) { // alerts on a phone or a desktop, set up from the chip view
      if (!env.READ_KEY || !same(bearer(request), env.READ_KEY)) return json({ error: "unauthorized" }, 401);
      const action = url.pathname.slice(6); if (!Object.hasOwn(ACTIONS, action) || request.method !== ACTIONS[action]) return json({ error: "not found" }, 404);
      if (+request.headers.get("Content-Length") > MAX_BODY) return json({ error: "too large" }, 413);
      const bytes = request.method === "POST" ? await request.arrayBuffer() : new ArrayBuffer(0); if (bytes.byteLength > MAX_BODY) return json({ error: "too large" }, 413);
      const { status, data } = await store.push(action, new TextDecoder().decode(bytes));
      return json(data, status);
    }

    const file = request.method === "GET" && appFile(url.pathname);   // the chip view's manifest, service worker and icons
    if (file) return new Response(file.body, { headers: file.headers });

    return json({ error: "not found" }, 404);
  },
};
