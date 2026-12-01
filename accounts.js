// Taiga account creation. Taiga has no admin "create user" API, so TaigAYA
// uses Taiga's register endpoint. Taiga must run with PUBLIC_REGISTER_ENABLED=True.
import { WorkError } from './project-work.js';

const usernamePattern = /^[\w.-]{1,150}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const placeholderDomain = 'taigaya.local';

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Mirrors Taiga's BaseRegisterSerializer so errors show up before the request.
export function validateNewUser(body) {
  const username = text(body?.username);
  const email = text(body?.email);
  const fullName = text(body?.full_name).replace(/\s+/g, ' ');
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!usernamePattern.test(username)) {
    throw new WorkError(400, 'Use a username of letters, numbers, dots, dashes, or underscores.');
  }
  if (email && (!emailPattern.test(email) || email.length > 254)) throw new WorkError(400, 'Enter a valid email address or leave it empty.');
  if (!fullName || fullName.length > 36 || /[<>]|https?:/i.test(fullName)) {
    throw new WorkError(400, 'Enter a full name of up to 36 characters.');
  }
  if (password.length < 8 || password.length > 256) {
    throw new WorkError(400, 'Use a starting password of at least 8 characters.');
  }
  // Taiga needs an email on every account. Offline, fill a placeholder that is
  // never mailed; TaigAYA uses it only as Taiga's key when adding project members.
  return { username, email: email || `${username.toLowerCase()}@${placeholderDomain}`, full_name: fullName, password };
}

function taigaMessage(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (typeof payload._error_message === 'string') return payload._error_message;
  return Object.values(payload).flat(Infinity).find((value) => typeof value === 'string') || '';
}

// `register` posts to Taiga without the actor's token: register is an anonymous endpoint.
export async function registerTaigaUser(register, fields) {
  const response = await register('auth/register', {
    method: 'POST',
    body: { type: 'public', accepted_terms: true, ...fields },
  });
  if (response.status >= 500) throw new WorkError(502, 'Taiga could not create the account. Check its email settings and try again.');
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const reason = taigaMessage(payload);
    if (/registration is disabled/i.test(reason)) {
      throw new WorkError(503, 'Account creation is turned off in Taiga. Set PUBLIC_REGISTER_ENABLED=True on the Taiga server.');
    }
    throw new WorkError(response.status === 429 ? 429 : 400, reason || 'Taiga could not create this account.');
  }
  if (!Number.isSafeInteger(payload?.id) || typeof payload?.username !== 'string') {
    throw new WorkError(502, 'Taiga returned an incomplete account.');
  }
  return { id: payload.id, username: payload.username, full_name: payload.full_name, full_name_display: payload.full_name_display, is_active: true };
}
