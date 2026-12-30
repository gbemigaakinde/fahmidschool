// Sends the school's account emails through Resend.
import { buildEmail } from './templates.js';

const FROM = 'Fahmid Nursery and Primary School <noreply@fahmidschool.com.ng>';
const lastSent = new Map();

async function send(env, to, type, data, HttpError) {
  if (!env.RESEND_API_KEY) throw new HttpError(503, 'Email is not set up yet.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], ...buildEmail(type, data) })
  });
  if (!res.ok) {
    console.error('Resend error', res.status, await res.text());
    throw new HttpError(503, 'The email could not be sent.');
  }
}

// Asks Firebase for a secure one-time code, then points it at our own page.
async function actionLink(env, identityToolkit, requestType, email, mode) {
  const out = await identityToolkit(env, ':sendOobCode', { requestType, email, returnOobLink: true });
  const code = new URL(out.oobLink).searchParams.get('oobCode');
  return `${env.SITE_URL}/action.html?mode=${mode}&oobCode=${encodeURIComponent(code)}`;
}

export async function handleEmail(env, request, body, path, deps) {
  const { identityToolkit, requireUser, rateLimit, HttpError } = deps;
  rateLimit(request, 'mail', 10, 10 * 60 * 1000);
  let email, type, requestType, mode;

  if (path === '/email/password-reset') {
    email = String(body.email || '').trim().toLowerCase().slice(0, 200);
    if (!email.includes('@')) throw new HttpError(400, 'Enter a valid email address.');
    [type, requestType, mode] = ['reset', 'PASSWORD_RESET', 'resetPassword'];
  } else if (path === '/email/verify') {
    // Only a signed-in person can ask, and only for their own address.
    const user = await requireUser(env, request);
    email = user.email;
    if (!email) throw new HttpError(400, 'This account has no email address.');
    [type, requestType, mode] = ['verify', 'VERIFY_EMAIL', 'verifyEmail'];
  } else {
    throw new HttpError(404, 'Not found');
  }

  // At most one email of each kind per address each minute.
  const key = type + '|' + email;
  if (Date.now() - (lastSent.get(key) || 0) < 60000) return { ok: true };
  let link;
  try {
    link = await actionLink(env, identityToolkit, requestType, email, mode);
  } catch (e) {
    if (type === 'reset' && e.notFound) return { ok: true };   // never reveal who has an account
    throw e;
  }
  await send(env, email, type, { email, link }, HttpError);
  lastSent.set(key, Date.now());
  return { ok: true };
}

// Ready for a future "change my email" feature (nothing calls it yet).
export function sendEmailChangedNotice(env, oldEmail, newEmail, HttpError) {
  return send(env, oldEmail, 'changed', { email: oldEmail, newEmail }, HttpError);
}
