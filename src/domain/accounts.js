// Taiga account creation and password changes.
// Taiga has no admin "create user" API, so TaigAYA uses Taiga's register
// endpoint. Taiga must run with PUBLIC_REGISTER_ENABLED=True.
import { WorkError } from '../errors.js';
import { taigaMessage } from '../taiga/client.js';
import { isWorkerId, usernameForWorkerId } from '../../shared/worker-id.js';
import { brokenPasswordRules } from '../../shared/password-policy.js';

const placeholderDomain = 'taigaya.local';

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Checks the Add user form. The username is always "p" + worker ID, the same
// name the person has on the network (LDAP). The email is a placeholder that is
// never mailed; TaigAYA only uses it as Taiga's key when adding project members.
export function validateNewUser(body, defaultPassword) {
  const workerId = text(body?.workerId);
  const fullName = text(body?.full_name).replace(/\s+/g, ' ');
  if (!isWorkerId(workerId)) throw new WorkError(400, 'Enter the worker ID: digits only, up to 20.');
  if (!fullName || fullName.length > 36 || /[<>]|https?:/i.test(fullName)) {
    throw new WorkError(400, 'Enter a full name of up to 36 characters.');
  }
  if (defaultPassword.length < 8) {
    throw new WorkError(503, 'Set TAIGAYA_DEFAULT_PASSWORD (8 or more characters) in taigaya.env, then restart TaigAYA.');
  }
  const username = usernameForWorkerId(workerId);
  return { username, email: `${username}@${placeholderDomain}`, full_name: fullName, password: defaultPassword };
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
    if (/username.*(exists|taken|in use)|already.*username/i.test(reason)) {
      throw new WorkError(409, `A user with ID ${fields.username.slice(1)} already exists.`);
    }
    throw new WorkError(response.status === 429 ? 429 : 400, reason || 'Taiga could not create this account.');
  }
  if (!Number.isSafeInteger(payload?.id) || typeof payload?.username !== 'string') {
    throw new WorkError(502, 'Taiga returned an incomplete account.');
  }
  return { id: payload.id, username: payload.username, full_name: payload.full_name, full_name_display: payload.full_name_display, is_active: true };
}

// Replaces the starting password. `call` is bound to the user's own Taiga token.
export async function changeStartingPassword(call, { current, next }) {
  const broken = brokenPasswordRules(next);
  if (broken.length) throw new WorkError(400, 'The new password needs: ' + broken.join(', ').toLowerCase() + '.');
  if (next === current) throw new WorkError(400, 'Choose a password different from the starting password.');
  const response = await call('users/change_password', {
    method: 'POST', body: { current_password: current, password: next },
  });
  if (response.status === 401) throw new WorkError(401);
  if (response.status >= 500) throw new WorkError(502, 'Taiga is unavailable. Try again shortly.');
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new WorkError(400, taigaMessage(payload) || 'Taiga did not accept the new password.');
  }
}
