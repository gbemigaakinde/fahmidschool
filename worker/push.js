/**
 * Web Push sender (server only). No libraries: uses the Web Crypto built into Cloudflare.
 * Encryption: RFC 8291 (aes128gcm). Server identification: RFC 8292 (VAPID).
 */
const enc = new TextEncoder();

export function b64uToBytes(s) {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - t.length % 4) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
export function bytesToB64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}
const one = new Uint8Array([1]);

// Only the real phone/browser push services. Stops anyone making the server call other addresses.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/i;

export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    if (url.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname) || sub.endpoint.length > 1000) return false;
    const pub = b64uToBytes(sub.keys.p256dh);
    return pub.length === 65 && pub[0] === 4 && b64uToBytes(sub.keys.auth).length === 16;
  } catch (e) { return false; }
}

export const pushConfigured = env => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

export async function encryptPayload(p256dh, authSecret, text) {
  const uaPublic = b64uToBytes(p256dh);
  const auth = b64uToBytes(authSecret);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, pair.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const prkKey = await hmac(auth, shared);
  const ikm = await hmac(prkKey, join(enc.encode('WebPush: info\0'), uaPublic, asPublic, one));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, join(enc.encode('Content-Encoding: aes128gcm\0'), one))).slice(0, 16);
  const nonce = (await hmac(prk, join(enc.encode('Content-Encoding: nonce\0'), one))).slice(0, 12);

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const record = join(enc.encode(text), new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, record));
  const header = new Uint8Array([0, 0, 16, 0, asPublic.length]);   // record size 4096, key length
  return join(salt, header, asPublic, cipher);
}

const jwtCache = new Map();
async function vapidHeader(env, endpoint) {
  const aud = new URL(endpoint).origin;
  const hit = jwtCache.get(aud);
  if (hit && hit.pub === env.VAPID_PUBLIC_KEY && hit.exp > Date.now()) return hit.value;

  const jwk = JSON.parse(env.VAPID_PRIVATE_KEY);
  const pub = b64uToBytes(env.VAPID_PUBLIC_KEY);
  if (jwk.x !== bytesToB64u(pub.slice(1, 33)) || jwk.y !== bytesToB64u(pub.slice(33, 65))) {
    throw new Error('VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not a matching pair.');
  }
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = o => bytesToB64u(enc.encode(JSON.stringify(o)));
  const input = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({
    aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT || 'https://fahmidschool.com.ng'
  });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(input));
  const value = 'vapid t=' + input + '.' + bytesToB64u(sig) + ', k=' + env.VAPID_PUBLIC_KEY;
  jwtCache.set(aud, { value, pub: env.VAPID_PUBLIC_KEY, exp: Date.now() + 11 * 3600 * 1000 });
  return value;
}

/** Returns 'sent', 'gone' (device no longer subscribed), 'retry' (temporary) or 'failed'. */
export async function sendPush(env, sub, payload, options) {
  try {
    const body = await encryptPayload(sub.p256dh, sub.auth, JSON.stringify(payload));
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': await vapidHeader(env, sub.endpoint),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'TTL': String(options.ttl),
        'Urgency': options.urgency
      },
      body
    });
    if (res.ok) return 'sent';
    if (res.status === 404 || res.status === 410) return 'gone';
    console.warn('Push refused:', res.status, (await res.text().catch(() => '')).slice(0, 200));
    return res.status === 429 || res.status >= 500 ? 'retry' : 'failed';
  } catch (e) {
    console.warn('Push error:', e.message);
    return 'retry';
  }
}
