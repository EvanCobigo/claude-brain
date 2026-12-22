// Runs widget/claude-brain.js in a vm with stand-ins for Scriptable's globals; a widget becomes a plain tree.
import vm from "node:vm";
import fs from "node:fs";

const SRC = fs.readFileSync(new URL("../../widget/claude-brain.js", import.meta.url), "utf8");
const node = (type, x = {}) => {
  const n = { type, kids: [], ...x }, add = (t, x) => { const k = node(t, x); n.kids.push(k); return k; };
  return Object.assign(n, { addText: (text) => { if (typeof text !== "string") throw new Error("addText takes a string"); return add("text", { text }); }, addStack: () => add("stack"), addImage: (image) => add("image", { image }), addDate: (date) => add("date", { date }), addSpacer: (len) => add("spacer", { len }),
    centerAlignContent() { n.center = true; }, layoutVertically() { n.vertical = true; }, centerAlignText() {}, applyRelativeStyle() { n.style = "relative"; }, applyTimeStyle() { n.style = "time"; }, setPadding(...p) { n.pad = p; }, async presentSmall() {}, async presentMedium() {}, async presentLarge() {} });
};
// `fetcher(url, headers)` gives {status, text}; `answers` are the button numbers and typed texts of each alert, in order
export async function run({ keychain = {}, disk = {}, family = "small", inWidget = true, fetcher = async () => ({ status: 200, text: '{"events":[],"next":0,"more":false}' }), answers = [], now } = {}) {
  const out = { widget: null, keychain, disk, requests: [], alerts: [] };
  class FakeDate extends Date { constructor(...a) { if (a.length || !now) super(...a); else super(now * 1000); } static now() { return now ? now * 1000 : Date.now(); } }
  const box = {
    console: { log() {} }, URLScheme: { forRunningScript: () => "scriptable:///run/claude-brain" }, Date: FakeDate,
    config: { runsInWidget: inWidget && !family.startsWith("accessory"), runsInAccessoryWidget: inWidget && family.startsWith("accessory"), widgetFamily: inWidget ? family : null },
    Script: { setWidget: (w) => { out.widget = w; }, complete() {} },
    Keychain: { contains: (k) => k in keychain, get: (k) => keychain[k], set: (k, v) => { keychain[k] = v; } },
    FileManager: { local: () => ({ libraryDirectory: () => "/lib", joinPath: (a, b) => a + "/" + b, readString: (p) => { if (!(p in disk)) throw new Error("no file"); return disk[p]; }, writeString: (p, t) => { disk[p] = t; } }) },
    Request: class { constructor(url) { this.url = url; } async loadString() { out.requests.push({ url: this.url, headers: this.headers }); const r = await fetcher(this.url, this.headers); this.response = { statusCode: r.status }; return r.text; } },
    Alert: class { constructor() { this.fields = []; this.a = answers.shift() || {}; out.alerts.push(this); } addTextField() {} addSecureTextField() {} addAction() {} addCancelAction() {} textFieldValue(i) { return this.a.text[i]; } async presentAlert() { return this.a.button ?? -1; } async presentSheet() { return this.a.button ?? -1; } },
    ListWidget: function () { return node("widget"); }, Color: class { constructor(hex) { this.hex = hex; } }, Size: class { constructor(width, height) { Object.assign(this, { width, height }); } }, Rect: class { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); } },
    Font: { systemFont: (size) => ({ size }), semiboldSystemFont: (size) => ({ size, bold: true }) }, SFSymbol: { named: (symbol) => ({ image: { symbol } }) },
    Path: class { addRoundedRect(r) { this.rect = r; } }, DrawContext: class { constructor() { this.parts = []; } addPath(p) { this.path = p; } setFillColor(c) { this.fill = c.hex; } fillPath() { this.parts.push([this.path.rect.width, this.fill]); } getImage() { return { bar: this.parts, size: this.size }; } },
  };
  const names = "PRICES, newCache, step, stateOf, listOf, windowOf, build, parseRelay, short, modelName, price";
  out.api = await vm.runInContext(`(async () => { ${SRC}\nreturn { ${names} }; })()`, vm.createContext(box));
  return out;
}
export const texts = (n) => [...(n.text ? [n.text] : []), ...n.kids.flatMap(texts)];
