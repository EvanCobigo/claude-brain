// A throwaway local relay for trying the viewer without Cloudflare: node dev-relay.mjs [port]
// It serves the viewer at /, the chip view at /chip, the factory sketches at /factory/, and stores events in memory, taking any key. Extra args name=path serve another viewer file at /name
// (to compare versions side by side on the same events). Feed it with:
//   claude-brain demo-feed http://127.0.0.1:8787 --key x --speed 4
import http from "node:http";
import fs from "node:fs";
import { cspFor } from "./src/csp.mjs";

const port = +(process.argv[2] || 8787), rows = [];
const viewer = new URL("./src/viewer.html", import.meta.url), extra = Object.fromEntries(process.argv.slice(3).map((a) => a.split("=")));
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const json = (data, status = 200) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(data)); };
  if (req.method === "GET" && url.pathname === "/") { const html = fs.readFileSync(viewer, "utf8");   // the same hash-based CSP as the worker
    cspFor(html).then((csp) => { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "Content-Security-Policy": csp }); res.end(html); }); return; }
  if (req.method === "GET" && url.pathname === "/chip") { const html = fs.readFileSync(new URL("./src/chip.html", import.meta.url), "utf8");   // same CSP as the worker
    cspFor(html).then((csp) => { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "Content-Security-Policy": csp }); res.end(html); }); return; }
  if (req.method === "GET" && /^\/factory\/[\w.-]*$/.test(url.pathname)) { // the factory prototypes (src/factory)
    const f = new URL("./src/factory/" + (url.pathname.slice(9) || "index.html"), import.meta.url);
    if (!fs.existsSync(f)) return json({ error: "not found" }, 404);
    res.writeHead(200, { "Content-Type": f.pathname.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8", "Cache-Control": "no-cache" }); return res.end(fs.readFileSync(f));
  }
  if (req.method === "GET" && url.pathname === "/factory") { res.writeHead(302, { Location: "/factory/" }); return res.end(); }
  if (req.method === "GET" && extra[url.pathname.slice(1)]) { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }); return res.end(fs.readFileSync(extra[url.pathname.slice(1)])); }
  if (req.method === "POST" && url.pathname === "/event") {
    let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
      try { const data = JSON.parse(body), now = Date.now() / 1000;
        for (const it of Array.isArray(data) ? data : [data]) { const event = it.event && typeof it.event === "object" ? it.event : it; rows.push({ seq: rows.length + 1, ts: typeof it.ts === "number" && it.event ? it.ts : now, event }); }
        json({ stored: rows.length }); } catch { json({ error: "bad json" }, 400); }
    }); return;
  }
  if (req.method === "GET" && url.pathname === "/events") {
    const since = +url.searchParams.get("since") || 0, limit = Math.min(2000, +url.searchParams.get("limit") || 1000), out = rows.filter((r) => r.seq > since).slice(0, limit);
    return json({ events: out, next: out.length ? out[out.length - 1].seq : since, more: out.length === limit });
  }
  json({ error: "not found" }, 404);
}).listen(port, "127.0.0.1", () => console.log(`dev relay on http://127.0.0.1:${port}  (open it with #key=x)`));
