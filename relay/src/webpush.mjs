// Web Push with WebCrypto only: payload encryption (RFC 8291 over RFC 8188 aes128gcm), the sender's signed token (VAPID, RFC 8292),
// and one POST to a push service. Knows nothing about sessions or storage. Used by alerts.mjs.

const enc = new TextEncoder(), P256 = "P-256";
export const b64u = (buf) => { let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export function unb64u(s) { // throws on anything that is not base64url
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(s)) throw new Error("not base64url");
  return Uint8Array.from(atob(s.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

// Only the browsers' own push services may be called, so a stored endpoint can never point the relay at another address.
// Chrome, Edge, Firefox and Safari/iPhone. A suffix starts with a dot, so "evilpush.apple.com" does not match.
const HOSTS = ["fcm.googleapis.com", "jmt17.google.com", "updates.push.services.mozilla.com"], SUFFIXES = [".push.apple.com", ".notify.windows.com"];
export const MAX_ENDPOINT = 1500;
export function endpointOf(s) { // the endpoint, normalised, or null when it may not be used
  if (typeof s !== "string" || s.length > MAX_ENDPOINT) return null;
  let u; try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "https:" || u.port || u.username || u.password || u.hash || u.pathname.length < 2) return null;
  return HOSTS.includes(u.hostname) || SUFFIXES.some((x) => u.hostname.endsWith(x)) ? u.href : null;
}

const pubKey = (raw) => crypto.subtle.importKey("raw", raw, { name: "ECDH", namedCurve: P256 }, true, []);
export async function receiverKeys(keys) { // {p256dh, auth} as the browser gives them, checked (the point must be on the curve), or null
  try {
    const p = unb64u(keys.p256dh), a = unb64u(keys.auth);
    if (p.length !== 65 || p[0] !== 4 || a.length !== 16) return null;
    await pubKey(p); return { p256dh: b64u(p), auth: b64u(a) };
  } catch { return null; }
}

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
// The body for one receiver: header (salt, record size, our public key) and one encrypted record. `size` pads short texts to one
// length, so the push service can't tell the kinds apart. `pair` and `salt` are only given by the test of the RFC's example.
export async function encrypt(text, keys, { size = 0, pair, salt } = {}) {
  const ua = unb64u(keys.p256dh), auth = unb64u(keys.auth), plain = enc.encode(text);
  pair = pair || await crypto.subtle.generateKey({ name: "ECDH", namedCurve: P256 }, true, ["deriveBits"]);
  salt = salt || crypto.getRandomValues(new Uint8Array(16));
  const as = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await pubKey(ua) }, pair.privateKey, 256));
  const ikm = await hkdf(auth, secret, join(enc.encode("WebPush: info\0"), ua, as), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const record = join(plain, [2], new Uint8Array(Math.max(0, size - plain.length)));   // 2 ends the text of the last record, zeros pad it
  if (record.length + 16 > 3993) throw new Error("push text too long");                // RFC 8291: one record of at most 4096 bytes in all
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  return join(salt, [0, 0, 16, 0], [as.length], as, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, record)));
}

// The relay's own key pair: `pub` goes to the browser, `jwk` is private and stays in storage.
export async function newVapid() {
  const p = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: P256 }, true, ["sign", "verify"]);
  return { pub: b64u(await crypto.subtle.exportKey("raw", p.publicKey)), jwk: await crypto.subtle.exportKey("jwk", p.privateKey) };
}
export async function vapidToken(jwk, aud, sub, exp) {
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: P256 }, false, ["sign"]);
  const head = b64u(enc.encode('{"typ":"JWT","alg":"ES256"}')) + "." + b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(exp), sub })));
  return head + "." + b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head)));
}

// One POST to the push service: {status, reason}. status 0 means it could not be reached. Never follows a redirect, never throws.
export async function post(fetcher, sub, { body, token, pub, topic, urgency = "high", ttl = 3600 }) {
  if (!endpointOf(sub.endpoint)) return { status: 0, reason: "NotAllowed" };
  try {
    const r = await fetcher(sub.endpoint, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), body,
      headers: { Authorization: `vapid t=${token}, k=${pub}`, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl), Urgency: urgency, ...(topic ? { Topic: topic } : {}) } });
    let reason = "";   // Apple names what is wrong: {"reason":"BadJwtToken"}; nothing else of the answer is kept
    if (r.status >= 400 && +(r.headers.get("Content-Length") || 0) < 2000) reason = (((await r.text().catch(() => "")).slice(0, 2000)).match(/"reason"\s*:\s*"([A-Za-z]{1,40})"/) || [])[1] || "";
    else await r.body?.cancel?.().catch(() => {});
    return { status: r.status, reason };
  } catch { return { status: 0, reason: "Unreachable" }; }
}
