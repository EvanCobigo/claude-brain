// The relay's storage, apart from Cloudflare so it can be tested with node:sqlite: every function takes `sql`, an object
// with exec(query, ...bindings) that returns a cursor (iterable, with toArray()), as a Durable Object's storage.sql has.
// Used by the worker; the dev relay shares rowsFrom() and page().

export const RETENTION_SECONDS = 7 * 24 * 3600;
export const MAX_EVENT_CHARS = 64_000;     // one event's JSON; larger ones are skipped
export const MAX_ITEMS = 5_000;            // events in one POST: a hook's first look at a long transcript sends thousands at once
export const MAX_PAGE_CHARS = 8_000_000;   // one GET /events: a Durable Object can't return more than 32 MiB, and strings may take 2 bytes a character
export const SWEEP_ROWS = 1_000;           // expired rows removed per append, beyond as many as it added

export function init(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      ts REAL NOT NULL,
      session TEXT NOT NULL,
      body TEXT NOT NULL
    )`);
  // where each session begins: with that its events are read from there on, without an index over all events, which would cost a second row written for every event that comes and another when it goes
  sql.exec("CREATE TABLE IF NOT EXISTS began (session TEXT PRIMARY KEY, seq INTEGER NOT NULL) WITHOUT ROWID");
  if (!sql.exec("SELECT seq FROM began LIMIT 1").toArray().length) sql.exec("INSERT INTO began SELECT session, min(seq) FROM events GROUP BY session");   // a store from before this table
  sql.exec("DROP INDEX IF EXISTS events_session");
  sql.exec("CREATE TABLE IF NOT EXISTS push (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID");   // what alerts.mjs keeps, the private push key too: nothing that answers a request reads this table
}

// named JSON values in the push table; memoryKv() is the same without a database, for the dev relay
export const sqlKv = (sql) => ({
  get(k) { const r = sql.exec("SELECT v FROM push WHERE k = ?", k).toArray()[0]; return r ? JSON.parse(r.v) : null; },
  put(k, v) { sql.exec("INSERT INTO push (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v)); },
  del(k) { sql.exec("DELETE FROM push WHERE k = ?", k); },
  list(prefix) { return sql.exec("SELECT k, v FROM push WHERE k >= ? AND k < ?", prefix, prefix + "\uffff").toArray().map((r) => [r.k, JSON.parse(r.v)]); },
});
export const memoryKv = (m = new Map()) => ({
  get: (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), put: (k, v) => void m.set(k, JSON.stringify(v)), del: (k) => void m.delete(k),
  list: (prefix) => [...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, JSON.parse(v)]),
});

// The rows of one POST: one hook event, one {ts, event}, or an array of either. What can't be stored is skipped, so one
// bad item never loses the others. A ts outside the retention time (or over 5 minutes ahead) becomes now.
export function rowsFrom(data, now = Date.now() / 1000, retention = RETENTION_SECONDS) {
  const rows = [];
  for (const it of (Array.isArray(data) ? data : [data]).slice(0, MAX_ITEMS)) {
    if (!it || typeof it !== "object") continue;
    const event = it.event && typeof it.event === "object" ? it.event : it;
    let ts = typeof it.ts === "number" && it.event ? it.ts : now;
    if (!(ts > now - retention && ts < now + 300)) ts = now;
    try {
      const body = JSON.stringify({ ts, event });   // throws on absurdly deep nesting, and String() on an object with a broken toString
      if (body.length <= MAX_EVENT_CHARS) rows.push({ ts, session: String(event.session_id || "default").slice(0, 100), body });
    } catch { /* skip this one */ }
  }
  return rows;
}

export function append(sql, rows, now = Date.now() / 1000) {
  const at = sql.exec("SELECT max(seq) AS n FROM events").toArray()[0]?.n || 0, is = new Set(rows.map((r) => r.session));
  for (const r of rows) sql.exec("INSERT INTO events (ts, session, body) VALUES (?, ?, ?)", r.ts, r.session, r.body);
  for (const id of is) sql.exec("INSERT INTO began (session, seq) VALUES (?, ?) ON CONFLICT (session) DO NOTHING", id, at);   // no row is written for one that is there
  sweep(sql, now - RETENTION_SECONDS, rows.length + SWEEP_ROWS);
  return rows.length;
}

// Deletes the expired rows at the front of the table, at most `max` of them, without scanning the rest: it goes up from the
// oldest row and stops at the first one that has not expired, so with nothing to delete it reads two rows. Rows are in order
// of arrival, which is nearly, not exactly, the order of ts: a row is removed once it and every row stored before it have
// expired. So none goes before its 7 days, and since ts is at most 5 minutes ahead of the arrival, none stays longer than
// 7 days and 5 minutes after it arrived (given appends to run this; one that arrived with an old ts stays that long too).
export function sweep(sql, cutoff, max = SWEEP_ROWS) {
  const first = sql.exec("SELECT seq FROM events ORDER BY seq LIMIT 1").toArray()[0]?.seq;
  if (first === undefined) return;
  const keep = sql.exec("SELECT seq FROM events WHERE seq < ? AND ts >= ? ORDER BY seq LIMIT 1", first + max, cutoff).toArray()[0]?.seq ?? first + max;
  if (keep > first) sql.exec("DELETE FROM events WHERE seq < ?", keep);
}

// The JSON text of one GET /events answer, {events: [{seq, ts, event}], next, more}, from rows of {seq, body} in seq order.
// A body is the JSON.stringify of {ts, event}, so "seq" is put in after its brace and nothing is parsed. A page also ends,
// with more: true, once it holds MAX_PAGE_CHARS, so a page of very large events still gets through.
export function page(rows, since, limit) {
  let out = "", n = 0, next = since, full = false;
  for (const r of rows) {
    out += (n ? ',{"seq":' : '{"seq":') + r.seq + "," + r.body.slice(1);
    next = r.seq; n++;
    if (n >= limit || out.length >= MAX_PAGE_CHARS) { full = true; break; }
  }
  return `{"events":[${out}],"next":${next},"more":${full}}`;
}

export function read(sql, since, limit, session) {
  if (session) since = Math.max(since, (sql.exec("SELECT seq FROM began WHERE session = ?", session).toArray()[0]?.seq ?? 0) - 1);
  return page(session
    ? sql.exec("SELECT seq, body FROM events WHERE seq > ? AND session = ? ORDER BY seq LIMIT ?", since, session, limit)
    : sql.exec("SELECT seq, body FROM events WHERE seq > ? ORDER BY seq LIMIT ?", since, limit), since, limit);
}

// since and limit of a GET /events, made safe
export function pageArgs(params) {
  return {
    since: Math.max(0, parseInt(params.get("since") || "0", 10) || 0),
    limit: Math.min(2000, Math.max(1, parseInt(params.get("limit") || "1000", 10) || 1000)),
  };
}
