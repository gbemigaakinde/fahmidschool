/* Passkey (Face ID / fingerprint / PIN) sign-in for TEACHERS and ADMINS only.
   Routes (POST): /passkey/register/start|finish, /passkey/login/start|finish, /passkey/list, /passkey/remove
   Needs the secret PASSKEY_SECRET (32+ characters) in Cloudflare. */
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from './webauthn-lib.js';
const STAFF = ['teacher', 'admin'];
const RP_ID = 'fahmidschool.com.ng';   // one passkey works with and without www

const PROJECT_ID = 'fahmid-school';
const FS  = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents';
const IDT = 'https://identitytoolkit.googleapis.com/v1/projects/' + PROJECT_ID;

const CHALLENGE_TTL_MS   = 3 * 60 * 1000;
const RECENT_LOGIN_SECS  = 5 * 60;
const MAX_PASSKEYS       = 10;
const MAX_BODY_CHARS     = 20000;

/* ── small helpers ─────────────────────────────────────────── */
class Refuse extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const enc = new TextEncoder();
function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
}
const isB64url = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9_-]+$/.test(s);
const randomId = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

async function hmac(env, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.PASSKEY_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text))));
}

/* A passkey record is only trusted if this Worker wrote it. Even if the database
   rules were ever too open, a record planted by someone else fails this check. */
const sealOf = (env, id, r) => hmac(env, ['passkey-v1', id, r.uid, r.publicKey, r.rpId, r.createdAt].join('|'));

/* ── configuration ─────────────────────────────────────────── */
function config(env) {
  const origins = String(env.PASSKEY_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  if (!origins.length || String(env.PASSKEY_SECRET || '').length < 32 ||
      !env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
    console.error('[passkey] not configured: need PASSKEY_ORIGINS, PASSKEY_SECRET (32+ characters), FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY');
    throw new Refuse(503, 'not-configured', 'Passkey sign-in is not set up yet. Please use your password.');
  }
  return { origins };
}

/* ── abuse protection ──────────────────────────────────────── */
async function limit(env, binding, key) {
  if (!env[binding]) return;   // binding declared in wrangler.jsonc
  const { success } = await env[binding].limit({ key });
  if (!success) throw new Refuse(429, 'too-many', 'Too many tries. Please wait a minute, then try again.');
}

/* ── Google service account: signing and access token ──────── */
async function signRs256(env, claims) {
  const pem = env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n').replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const part = o => b64url(enc.encode(JSON.stringify(o)));
  const input = part({ alg: 'RS256', typ: 'JWT' }) + '.' + part(claims);
  return input + '.' + b64url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(input))));
}

let _access = null;
async function accessToken(env) {
  if (_access && _access.email === env.FIREBASE_CLIENT_EMAIL && _access.until > Date.now()) return _access.token;
  const now = Math.floor(Date.now() / 1000);
  const jwt = await signRs256(env, {
    iss: env.FIREBASE_CLIENT_EMAIL, sub: env.FIREBASE_CLIENT_EMAIL,
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + jwt,
  });
  if (!res.ok) throw new Error('token exchange failed: ' + res.status);
  const j = await res.json();
  _access = { email: env.FIREBASE_CLIENT_EMAIL, token: j.access_token, until: Date.now() + 50 * 60 * 1000 };
  return _access.token;
}

/* Firebase Auth's own record of an account: { uid, email, disabled, validSince } or null */
async function account(env, query) {
  const res = await fetch(IDT + '/accounts:lookup', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + await accessToken(env), 'Content-Type': 'application/json' },
    body: JSON.stringify(query),
  });
  if (!res.ok) throw new Error('accounts:lookup failed: ' + res.status + ' ' + (await res.text()).slice(0, 200));
  const u = ((await res.json()).users || [])[0];
  return u ? { uid: u.localId, email: u.email || '', disabled: !!u.disabled, validSince: Number(u.validSince || 0) } : null;
}

/* ── Firestore REST (same style as worker-files.js) ────────── */
const toValue = v => v === null || v === undefined ? { nullValue: null }
  : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? { integerValue: String(Math.trunc(v)) }
  : Array.isArray(v) ? { arrayValue: { values: v.map(toValue) } }
  : { stringValue: String(v) };
const fromValue = v => 'stringValue' in v ? v.stringValue
  : 'integerValue' in v ? Number(v.integerValue)
  : 'booleanValue' in v ? v.booleanValue
  : 'arrayValue' in v ? (v.arrayValue.values || []).map(fromValue)
  : null;
const fields = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toValue(v)]));
const decode = doc => ({
  _id: doc.name.split('/').pop(), _updateTime: doc.updateTime,
  ...Object.fromEntries(Object.entries(doc.fields || {}).map(([k, v]) => [k, fromValue(v)])),
});

async function fs(env, path, init) {
  return fetch(FS + path, {
    ...init,
    headers: { Authorization: 'Bearer ' + await accessToken(env), 'Content-Type': 'application/json' },
  });
}
async function getDoc(env, col, id) {
  const res = await fs(env, '/' + col + '/' + encodeURIComponent(id));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('read ' + col + ' failed: ' + res.status);
  return decode(await res.json());
}
async function createDoc(env, col, id, data) {
  const res = await fs(env, '/' + col + '?documentId=' + encodeURIComponent(id), { method: 'POST', body: JSON.stringify({ fields: fields(data) }) });
  if (res.status === 409) return false;
  if (!res.ok) throw new Error('write ' + col + ' failed: ' + res.status);
  return true;
}
async function query(env, col, field, op, value, max) {
  const res = await fs(env, ':runQuery', {
    method: 'POST',
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: col }],
      where: { fieldFilter: { field: { fieldPath: field }, op, value: toValue(value) } },
      limit: max,
    } }),
  });
  if (!res.ok) throw new Error('query ' + col + ' failed: ' + res.status);
  return (await res.json()).filter(r => r.document).map(r => decode(r.document));
}
const passkeysOf = (env, uid) => query(env, 'passkeys', 'uid', 'EQUAL', uid, 50);

/* ── challenges: single use, short lived ───────────────────── */
async function saveChallenge(env, type, challenge, uid) {
  const id = randomId();
  await createDoc(env, 'passkeyChallenges', id, { type, challenge, uid: uid || '', expiresAt: Date.now() + CHALLENGE_TTL_MS });
  return id;
}
async function useChallenge(env, id, type) {
  const expired = new Refuse(400, 'challenge-expired', 'That took too long. Please try again.');
  if (!isB64url(id, 64)) throw expired;
  const doc = await getDoc(env, 'passkeyChallenges', id);
  if (!doc) throw expired;
  // The delete only succeeds for ONE request, so a replay (even a simultaneous one) is refused.
  const del = await fs(env, '/passkeyChallenges/' + id + '?currentDocument.exists=true', { method: 'DELETE' });
  if (!del.ok) throw expired;
  if (doc.type !== type || !(doc.expiresAt > Date.now())) throw expired;
  return doc;
}

/* Called by the 5-minute cron: clears challenges nobody came back for. */
export async function sweepPasskeyChallenges(env) {
  if (!env.PASSKEY_SECRET || !env.FIREBASE_PRIVATE_KEY) return;
  try {
    const old = await query(env, 'passkeyChallenges', 'expiresAt', 'LESS_THAN', Date.now(), 200);
    await Promise.all(old.map(d => fs(env, '/passkeyChallenges/' + d._id, { method: 'DELETE' })));
  } catch (e) { console.warn('[passkey] sweep failed:', e.message); }
}

/* ── who is calling? ───────────────────────────────────────── */
async function signedIn(env, request, needRecent, verifyIdToken) {
  const again = new Refuse(401, 'sign-in', 'Please sign in again.');
  const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const user = await verifyIdToken(env, bearer).catch(() => null);   // signature, project, expiry
  if (!user) throw again;
  // Safe to read the claims now: the token above is verified.
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(request.headers.get('Authorization').split('.')[1])));
  const acct = await account(env, { localId: [user.uid] });
  if (!acct || acct.disabled || !(claims.auth_time >= acct.validSince)) throw again;
  if (needRecent && !(Date.now() / 1000 - claims.auth_time <= RECENT_LOGIN_SECS)) {
    throw new Refuse(401, 'recent-login-required', 'For your safety, confirm your password first.');
  }
  return acct;
}

/* Strictly teachers and admins, checked on the server from users/{uid}.role. */
async function isMember(env, uid) {
  const user = await getDoc(env, 'users', uid);
  return !!user && STAFF.includes(user.role);
}

function cleanName(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) || 'Passkey';
}

/* ── routes ────────────────────────────────────────────────── */
const ROUTES = {

  async 'register/start'({ env, request, cfg, verify }) {
    const me = await signedIn(env, request, true, verify);
    await limit(env, 'PASSKEY_ACCOUNT_RATE', 'reg:' + me.uid);
    if (!(await isMember(env, me.uid))) throw new Refuse(403, 'not-allowed', 'Your account cannot add a passkey yet.');
    const have = await passkeysOf(env, me.uid);
    if (have.length >= MAX_PASSKEYS) throw new Refuse(409, 'too-many-passkeys', 'You already have ' + MAX_PASSKEYS + ' passkeys. Remove one first.');
    const options = await generateRegistrationOptions({
      rpName: 'Fahmid School', rpID: cfg.rpID,
      userName: me.email || me.uid, userDisplayName: me.email || 'Fahmid staff',
      userID: enc.encode(me.uid),
      attestationType: 'none',
      excludeCredentials: have.filter(p => p.rpId === cfg.rpID).map(p => ({ id: p._id, transports: p.transports })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      timeout: CHALLENGE_TTL_MS,
    });
    return { challengeId: await saveChallenge(env, 'register', options.challenge, me.uid), options };
  },

  async 'register/finish'({ env, request, cfg, body, verify }) {
    const me = await signedIn(env, request, true, verify);
    await limit(env, 'PASSKEY_ACCOUNT_RATE', 'regf:' + me.uid);
    const ch = await useChallenge(env, body.challengeId, 'register');
    if (ch.uid !== me.uid) throw new Refuse(403, 'not-allowed', 'This request belongs to a different account.');
    if (!(await isMember(env, me.uid))) throw new Refuse(403, 'not-allowed', 'Your account cannot add a passkey yet.');

    let result;
    try {
      result = await verifyRegistrationResponse({
        response: body.response, expectedChallenge: ch.challenge,
        expectedOrigin: cfg.origin, expectedRPID: cfg.rpID, requireUserVerification: true,
      });
    } catch (e) { console.warn('[passkey] registration rejected:', e.message); result = null; }
    if (!result || !result.verified) throw new Refuse(400, 'verify-failed', 'We could not confirm that passkey. Please try again.');

    const { credential, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
    // Firestore document ids are limited to 1500 bytes.
    if (!isB64url(credential.id, 1400)) throw new Refuse(400, 'verify-failed', 'This passkey type is not supported.');
    if ((await passkeysOf(env, me.uid)).length >= MAX_PASSKEYS) throw new Refuse(409, 'too-many-passkeys', 'Remove a passkey first.');

    const record = {
      uid: me.uid,
      credentialId: credential.id,
      publicKey: b64url(credential.publicKey),
      counter: credential.counter,
      transports: (credential.transports || []).filter(t => typeof t === 'string').slice(0, 8),
      deviceName: cleanName(body.deviceName),
      deviceType: credentialDeviceType,
      backedUp: !!credentialBackedUp,
      rpId: cfg.rpID,
      createdAt: Date.now(),
      lastUsedAt: 0,
    };
    record.seal = await sealOf(env, credential.id, record);
    if (!(await createDoc(env, 'passkeys', credential.id, record))) {
      throw new Refuse(409, 'already-registered', 'This passkey is already registered.');
    }
    return { ok: true };
  },

  async 'login/start'({ env, cfg, body, ip }) {
    const email = String(body.email || '').trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Refuse(400, 'bad-email', 'Please enter a valid email address.');
    await limit(env, 'PASSKEY_ACCOUNT_RATE', 'start:' + ip + ':' + email);

    const acct = await account(env, { email: [email] });
    const have = acct && !acct.disabled && await isMember(env, acct.uid) ? (await passkeysOf(env, acct.uid)).filter(p => p.rpId === cfg.rpID) : [];
    // Unknown accounts get a stable made-up id, so this route does not reveal who has an account.
    const allow = have.length ? have.map(p => ({ id: p._id })) : [{ id: await hmac(env, 'decoy|' + email) }];
    const options = await generateAuthenticationOptions({
      rpID: cfg.rpID, userVerification: 'required', allowCredentials: allow, timeout: CHALLENGE_TTL_MS,
    });
    // `enrolled` lets the sign-in page explain how to set it up, instead of opening a device prompt
    // that cannot succeed. It is the same "false" for unknown accounts and accounts without a passkey.
    return { challengeId: await saveChallenge(env, 'login', options.challenge, have.length ? acct.uid : ''), options, enrolled: have.length > 0 };
  },

  async 'login/finish'({ env, cfg, body }) {
    const failed = new Refuse(401, 'passkey-failed', 'That passkey did not work for this account. Use your password, then set it up again in Settings.');
    const ch = await useChallenge(env, body.challengeId, 'login');
    const id = body.response && body.response.id;
    if (!ch.uid || !isB64url(id, 1400)) throw failed;

    const rec = await getDoc(env, 'passkeys', id);
    if (!rec || rec.uid !== ch.uid || rec.rpId !== cfg.rpID || rec.seal !== await sealOf(env, id, rec)) throw failed;

    const handle = body.response.response && body.response.response.userHandle;
    if (handle && (!isB64url(handle, 200) || new TextDecoder().decode(fromB64url(handle)) !== rec.uid)) throw failed;

    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: body.response, expectedChallenge: ch.challenge,
        expectedOrigin: cfg.origin, expectedRPID: cfg.rpID, requireUserVerification: true,
        credential: { id, publicKey: fromB64url(rec.publicKey), counter: rec.counter, transports: rec.transports },
      });
    } catch (e) { console.warn('[passkey] login rejected:', e.message); result = null; }
    if (!result || !result.verified || !result.authenticationInfo.userVerified) throw failed;

    // A custom token for a deleted account would silently re-create it, so check it still exists.
    const acct = await account(env, { localId: [rec.uid] });
    if (!acct || acct.disabled) throw failed;
    // Password reset / change, or sessions revoked, after this passkey was added: the passkey is retired.
    if (acct.validSince > Math.floor(rec.createdAt / 1000)) {
      await fs(env, '/passkeys/' + id, { method: 'DELETE' });
      throw new Refuse(401, 'passkey-retired', 'Your password changed, so this passkey was switched off. Sign in with your password and set it up again.');
    }
    if (!(await isMember(env, rec.uid))) throw new Refuse(403, 'not-allowed', 'Passkey sign-in is not available for this account. Use your password.');

    // Precondition: the record must not have changed (or been removed) since it was read.
    const mask = 'updateMask.fieldPaths=counter&updateMask.fieldPaths=lastUsedAt';
    const upd = await fs(env, '/passkeys/' + id + '?' + mask + '&currentDocument.updateTime=' + encodeURIComponent(rec._updateTime), {
      method: 'PATCH', body: JSON.stringify({ fields: fields({ counter: result.authenticationInfo.newCounter, lastUsedAt: Date.now() }) }),
    });
    if (!upd.ok) throw new Refuse(409, 'try-again', 'Please try again.');

    const now = Math.floor(Date.now() / 1000);
    const token = await signRs256(env, {
      iss: env.FIREBASE_CLIENT_EMAIL, sub: env.FIREBASE_CLIENT_EMAIL,
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: now, exp: now + 300, uid: rec.uid,
    });
    return { token };
  },

  async list({ env, request, verify }) {
    const me = await signedIn(env, request, false, verify);
    await limit(env, 'PASSKEY_IP_RATE', 'list:' + me.uid);
    if (!(await isMember(env, me.uid))) throw new Refuse(403, 'not-allowed', 'Only teachers and admins can use this.');
    const list = (await passkeysOf(env, me.uid)).sort((a, b) => b.createdAt - a.createdAt);
    return { passkeys: list.map(p => ({ id: p._id, deviceName: p.deviceName, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt, backedUp: p.backedUp, domain: p.rpId })) };
  },

  async remove({ env, request, body, verify }) {
    const me = await signedIn(env, request, true, verify);
    await limit(env, 'PASSKEY_ACCOUNT_RATE', 'rm:' + me.uid);
    if (!(await isMember(env, me.uid))) throw new Refuse(403, 'not-allowed', 'Only teachers and admins can use this.');
    const gone = new Refuse(404, 'not-found', 'That passkey was not found.');
    if (!isB64url(body.id, 1400)) throw gone;
    const rec = await getDoc(env, 'passkeys', body.id);
    if (!rec || rec.uid !== me.uid) throw gone;   // same answer for "not yours" and "does not exist"
    const res = await fs(env, '/passkeys/' + body.id, { method: 'DELETE' });
    if (!res.ok) throw new Error('delete failed: ' + res.status);
    return { ok: true };
  },
};

export async function handlePasskey(request, path, env, body, headers, deps) {
  const reply = (data, status) => new Response(JSON.stringify(data), { status: status || 200, headers });
  try {
    const name = path.slice('/passkey/'.length);
    if (!Object.prototype.hasOwnProperty.call(ROUTES, name)) return reply({ ok: false, error: 'Not found.' }, 404);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    await limit(env, 'PASSKEY_IP_RATE', ip);
    const cfg = config(env);
    const origin = request.headers.get('Origin');
    if (cfg.origins.indexOf(origin) === -1) throw new Refuse(403, 'bad-origin', 'This website address is not allowed to use passkeys.');
    cfg.origin = origin;
    cfg.rpID = RP_ID;
    if (JSON.stringify(body).length > MAX_BODY_CHARS) throw new Refuse(413, 'too-large', 'Request too large.');
    return reply(await ROUTES[name]({ env, request, cfg, body, ip, verify: deps.verifyIdToken }));
  } catch (e) {
    if (e instanceof Refuse) return reply({ ok: false, error: e.message, code: e.code }, e.status);
    console.error('[passkey] error:', e && e.message);
    return reply({ ok: false, error: 'Passkey service is unavailable right now. Please use your password.', code: 'server' }, 503);
  }
}
