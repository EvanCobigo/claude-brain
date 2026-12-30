// The library as the page builds it, for the tests: the room at a stage with the shelves in it, which are laid down apart from it in pieces of four bays.
export const NAMES = "OFFICE, OROOM, REST, placesOf, OFIT, LIB, BAYS, BAYS_IN, SHELF, LROWS, furnish, stir, shaper, shelfOf, shelfAdd, newShelf, bookAt, bookSpot, spotOf, libFloor, libWay, floorAt, dirOf, dirKey, dirName, shelfName, officeHome, homeSort";
// an office's books from a list of paths, numbered in this order
export function books(g, paths) { const e = g.officeHome(1); paths.forEach((path, k) => e.books.set(path, { k, key: "f:" + path, path, first: k, last: k, edited: false, s: [] })); e.count = paths.length; return g.homeSort(e); }
export const paths = (n, each = 9) => Array.from({ length: n }, (_, i) => `src/part${Math.floor(i / each) % 97}/sub${Math.floor(i / each)}/f${i}.js`);
// the room of the library: e: its books (null: made-up ones, n of them), stage: how large it is, else as large as the books want it
export function room(g, e, stage = null, n = 0) { e ||= {}; const L = g.LIB, Q = g.shelfOf(e, n - 1), k = Math.max(stage ?? 0, n ? Q.stage : stage ?? Q.stage); return { id: "library", key: "o|library", stage: k, A: L.half[k] * 2, B: L.deep[k], high: L.high[k], books: e }; }
// all that stands still in it: m: the picture, uses, blocks. n: so many books
export function build(g, r, n, x = {}, f = (p) => p, near = true) {
  const m = x.m || g.shaper(), uses = [], blocks = [], kit = { use: (kind, f, b, i) => uses.push({ kind, i, p: f([(b[0] + b[3]) / 2, b[1], (b[2] + b[5]) / 2]), lo: f([b[0], b[1], b[2]]), hi: f([b[3], b[4], b[5]]) }), block: (...b) => blocks.push(b), sign: () => [0, 0, 1, 1] }, Q = g.shelfOf(r.books, n - 1);
  g.furnish(m, "library", f, { files: n, edited: 0, eds: "", busy: 0, at: 0, seed: 1, live: true, n: 0, ...x, stage: r.stage }, kit); const still = m.n;
  for (let k = 0; k * g.LIB.stack < g.LIB.bays[r.stage]; k++) g.furnish(m, "stack", f, { r, n: k, near, words: near, Q, eds: x.eds || null, marks: x.marks, out: new Set(x.out || []) }, kit);
  return { m, uses, blocks, Q, still };
}
