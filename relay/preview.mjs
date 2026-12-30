// node relay/preview.mjs ["step, point"] [out.html]
// Builds one self-contained page: the real viewer, opening in the office on made-up sessions (no relay, key or address).
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [step = "", out = join(tmpdir(), "claude-brain-preview.html")] = process.argv.slice(2);
let page = readFileSync(new URL("./src/viewer.html", import.meta.url), "utf8");
const swap = (from, to) => { if (!page.includes(from)) throw new Error("preview: viewer.html has changed, not found: " + from); page = page.replace(from, () => to); };

// the simulator is on whatever the address says
swap('SIM = vm?.[1] === "office" && /[#&]sim\\b/.test(location.hash);', 'SIM = true; look = "office";');
// a sandboxed page may have no storage: keep it in memory then
swap("<script>", `<script>
try { localStorage.getItem("x"); } catch (e) { const m = new Map(); Object.defineProperty(window, "localStorage", { value: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) } }); }`);

const label = ("PREVIEW " + step).trim().replace(/[<>&]/g, "");
// The ultracode simulator, and four more made-up repositories, so that there are two places on each side of the tower.
const extra = `<div style="position:fixed;left:8px;bottom:8px;z-index:99;font:12px monospace;color:#cfe8d6;background:#0a100c;border:1px solid #3a5a46;padding:3px 7px;pointer-events:none">${label}</div>
<script>
SIMR.speed = 5; simStart();
for (const [i, repo] of ["books", "mail", "maps", "games"].entries()) {
  const id = "sim-" + repo, list = simEvents(16, 7 + i, id), from = Date.now() / 1000 - 30; let at = 0;
  const feed = () => { const t = (Date.now() / 1000 - from) * (1 + i / 4); let n = 0; while (at < list.length && list[at].ts <= t) { take(sessOf(id), { ts: Date.now() / 1000, event: JSON.parse(JSON.stringify(list[at++].event).replaceAll("/sim/shop", "/sim/" + repo)) }); n++; } if (n) refreshSessions(); };
  feed(); setInterval(feed, 250);
}
</script>
</body>`;
swap("</body>", extra);

swap("<title>claude-brain</title>", `<title>claude-brain office preview</title>
<meta name="claude:search" content="A preview of the claude-brain office view: a low-poly office building where made-up Claude Code sessions run. Drag to turn it, zoom, walk about and tap things.">`);

writeFileSync(out, page);
console.log(out, Math.round(page.length / 1024) + " KB");
