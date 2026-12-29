// Finds faces that lie in one plane, look the same way and cover each other: the graphics card can't say which is in front, and they flicker (z-fighting).
// d: the vertices of a shaper (12 numbers each: place, normal, colour, kind, u, v), n: how many. skip(kind): not looked at. Faces back to back are no trouble: one of them is always turned away.
const V = 12;
export function fights({ d, n }, { near = .0008, area = 2e-5, skip = () => false, of = null } = {}) {
  const planes = new Map(), out = [];
  for (let i = 0; i + 2 < n; i += 3) {
    const o = i * V, k = d[o + 9]; if (skip(k)) continue; const p = [0, 1, 2].map((j) => [d[o + j * V], d[o + j * V + 1], d[o + j * V + 2]]), u = [0, 1, 2].map((j) => p[1][j] - p[0][j]), w = [0, 1, 2].map((j) => p[2][j] - p[0][j]);
    let N = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(...N); if (l < 2 * area) continue; N = N.map((v) => v / l);
    const at = N[0] * p[0][0] + N[1] * p[0][1] + N[2] * p[0][2], a = Math.abs(N[0]), b = Math.abs(N[1]), c = Math.abs(N[2]), q = p.map((v) => a >= b && a >= c ? [v[1], v[2]] : b >= c ? [v[2], v[0]] : [v[0], v[1]]), f = { i, k, N, at, q, p, box: [Math.min(q[0][0], q[1][0], q[2][0]), Math.min(q[0][1], q[1][1], q[2][1]), Math.max(q[0][0], q[1][0], q[2][0]), Math.max(q[0][1], q[1][1], q[2][1])], real: Math.max(a, b, c) };
    // the plane's cell and those beside it: nothing is lost at a border
    const key = (r) => `${Math.round(N[0] * 200)},${Math.round(N[1] * 200)},${Math.round(N[2] * 200)},${Math.floor(at / .01) + r}`; for (const r of [0]) { const s = key(r); let g = planes.get(s); if (!g) planes.set(s, g = []); g.push(f); } f.keys = [key(-1), key(0), key(1)];
  }
  const cross = (P, Q) => {   // the area two triangles share: one is cut along the sides of the other
    const s = (t) => (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[1][1] - t[0][1]) * (t[2][0] - t[0][0]); if (s(Q) < 0) Q = [Q[0], Q[2], Q[1]]; let r = P; for (let e = 0; e < 3 && r.length; e++) { const a = Q[e], b = Q[(e + 1) % 3], h = (v) => (b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (v[0] - a[0]), o = []; r.forEach((v, i) => { const x = r[(i + 1) % r.length], hv = h(v), hx = h(x); if (hv >= 0) o.push(v); if ((hv > 0 && hx < 0) || (hv < 0 && hx > 0)) { const t = hv / (hv - hx); o.push([v[0] + (x[0] - v[0]) * t, v[1] + (x[1] - v[1]) * t]); } }); r = o; } let A = 0; r.forEach((v, i) => { const x = r[(i + 1) % r.length]; A += v[0] * x[1] - v[1] * x[0]; }); return Math.abs(A) / 2; };
  for (const g of planes.values()) for (const f of g) for (const key of f.keys) { const h = planes.get(key); if (!h) continue; for (const e of h) {
    if (e.i <= f.i || Math.abs(e.at - f.at) > near + 1e-9 || e.box[0] >= f.box[2] || f.box[0] >= e.box[2] || e.box[1] >= f.box[3] || f.box[1] >= e.box[3] || e.N[0] * f.N[0] + e.N[1] * f.N[1] + e.N[2] * f.N[2] < .99999) continue;
    const A = cross(f.q, e.q) / f.real; if (A > area) { const m = [0, 1, 2].map((j) => +((e.p[0][j] + e.p[1][j] + e.p[2][j]) / 3).toFixed(3)); out.push({ area: +A.toFixed(5), kinds: [f.k, e.k], normal: f.N.map((v) => +v.toFixed(2)), gap: +(e.at - f.at).toFixed(5), at: m, tris: [f.i, e.i], who: of ? [of(f.i), of(e.i)] : null }); } } }
  return out.sort((a, b) => b.area - a.area);
}
