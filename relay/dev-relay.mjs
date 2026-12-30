// A throwaway local relay for trying the viewer without Cloudflare: node dev-relay.mjs [port]
// It serves the viewer at /, the chip view at /chip, the factory sketches at /factory/, and stores events in memory, taking any key. Extra args name=path serve another viewer file at /name
// (to compare versions side by side on the same events). Feed it with:
//   claude-brain demo-feed http://127.0.0.1:8787 --key x --speed 4
// Alerts work as on the worker, but are kept in memory. With PUSH_SINK=http://127.0.0.1:PORT every push goes there instead of to the browser's push service.
import http from "node:http";
import fs from "node:fs";
import { cspFor } from "./src/csp.mjs";
import { answer, pageOf } from "./src/page.mjs";
import { memoryKv, page, pageArgs, rowsFrom } from "./src/store.mjs";
import { Memory, listNotes } from "./src/memory.mjs";
import { Offices, listOffices, openArgs } from "./src/offices.mjs";
import { ACTIONS, Alerts, MAX_BODY } from "./src/alerts.mjs";
import { appFile } from "./src/sw.mjs";

const port = +(process.argv[2] || 8787), rows = [];   // rows[i] has seq i + 1
const VIEWS = { "/": "viewer.html", "/index.html": "viewer.html", "/chip": "chip.html" }, extra = Object.fromEntries(process.argv.slice(3).map((a) => a.split("=")));
const notes = listNotes(rows), memory = new Memory({ store: notes, days: 1e6, events: Infinity }), offices = new Offices({ store: listOffices(), events: notes.after, days: 1e6, keep: 1e12 });   // any age is kept here
const sink = process.env.PUSH_SINK; let timer = null;
const alerts = new Alerts({ kv: memoryKv(), setAlarm: (ms) => { clearTimeout(timer); timer = setTimeout(() => alerts.run().catch((err) => console.error("alarm:", err.name)), ms - Date.now()); },
  ...(sink ? { fetcher: (url, o) => fetch(sink, { ...o, headers: { ...o.headers, "X-Endpoint": url } }) } : {}) });
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const text = (body, status = 200) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(body); };
  const json = (data, status) => text(JSON.stringify(data), status);
  if (req.method === "GET" && Object.hasOwn(VIEWS, url.pathname)) { // read from disk each time, then served as the worker does
    const html = fs.readFileSync(new URL("./src/" + VIEWS[url.pathname], import.meta.url), "utf8");
    cspFor(html).then((csp) => pageOf(html, csp)).then((p) => { const a = answer(p, req.headers["if-none-match"]); res.writeHead(a.status, a.headers); res.end(a.body); }); return;
  }
  if (req.method === "GET" && /^\/factory\/[\w.-]*$/.test(url.pathname)) { // the factory prototypes (src/factory)
    const f = new URL("./src/factory/" + (url.pathname.slice(9) || "index.html"), import.meta.url);
    if (!fs.existsSync(f)) return json({ error: "not found" }, 404);
    res.writeHead(200, { "Content-Type": f.pathname.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8", "Cache-Control": "no-cache" }); return res.end(fs.readFileSync(f));
  }
  if (req.method === "GET" && url.pathname === "/factory") { res.writeHead(302, { Location: "/factory/" }); return res.end(); }
  if (req.method === "GET" && extra[url.pathname.slice(1)]) { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }); return res.end(fs.readFileSync(extra[url.pathname.slice(1)])); }
  if (req.method === "POST" && url.pathname === "/event") {
    const chunks = []; req.on("data", (c) => chunks.push(c)); req.on("end", () => {   // joined before decoding: a character may be split over two chunks
      let data; try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { return json({ error: "bad json" }, 400); }
      const add = rowsFrom(data, Date.now() / 1000, Infinity);   // any age is kept, so old captures can be played
      for (const r of add) rows.push({ seq: rows.length + 1, ts: r.ts, session: r.session, body: r.body });
      memory.append(add.length); offices.append(add.length);
      alerts.append(add);
      json({ stored: add.length });
    }); return;
  }
  if (req.method === "GET" && url.pathname === "/events") {
    const { since, limit } = pageArgs(url.searchParams), want = url.searchParams.get("session") || "";
    const from = function* () { for (let i = since; i < rows.length; i++) if (!want || rows[i].session === want) yield rows[i]; };   // page() stops at the limit
    return text(page(from(), since, limit));
  }
  if (req.method === "GET" && url.pathname === "/sessions") return text(memory.sessions());
  if (req.method === "GET" && url.pathname === "/memory") return text(memory.notes());
  if (req.method === "GET" && url.pathname === "/offices") return text(offices.view(...openArgs(url.searchParams)));
  if (url.pathname.startsWith("/push/")) {
    const action = url.pathname.slice(6); if (!Object.hasOwn(ACTIONS, action) || req.method !== ACTIONS[action]) return json({ error: "not found" }, 404);
    if (!/^Bearer \S/.test(req.headers.authorization || "")) return json({ error: "unauthorized" }, 401);   // any key, but one
    const chunks = []; let n = 0; req.on("data", (c) => { if ((n += c.length) <= MAX_BODY) chunks.push(c); }); req.on("end", () => {
      if (n > MAX_BODY) return json({ error: "too large" }, 413);
      alerts.request(action, Buffer.concat(chunks).toString()).then((r) => json(r.data, r.status), () => json({ error: "failed" }, 500));
    }); return;
  }
  const file = req.method === "GET" && appFile(url.pathname); if (file) { res.writeHead(200, file.headers); return res.end(file.body); }
  json({ error: "not found" }, 404);
}).listen(port, "127.0.0.1", () => console.log(`dev relay on http://127.0.0.1:${port}  (open it with #key=x)`));
