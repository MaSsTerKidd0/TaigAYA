// Signs a person in through Taiga and decides whether they must replace the
// starting password first.
import { WorkError } from '../errors.js';
import { expandUsername } from '../../shared/worker-id.js';

export async function signIn({ taiga, config, roleStore }, credentials) {
  if (typeof credentials?.username !== 'string' || typeof credentials?.password !== 'string' ||
      !credentials.username.trim() || !credentials.password) {
    throw new WorkError(400, 'Enter your ID or username and your password.');
  }
  const { password } = credentials;
  const result = await taiga('auth', {
    method: 'POST',
    // A bare worker ID signs in as "p<ID>", the network username.
    body: { type: config.loginType, username: expandUsername(credentials.username), password },
  });
  if (result.status === 400 && config.loginType !== 'normal') {
    const reason = await result.clone().json().then((body) => body?._error_message || '', () => '');
    if (/invalid login type/i.test(reason)) {
      console.error('Taiga does not support TAIGAYA_LOGIN_TYPE=' + config.loginType + '. Use the LDAP taiga-back image.');
      throw new WorkError(502, 'LDAP sign-in is not set up on the Taiga server. Ask an Admin.');
    }
  }
  if ([400, 401, 403].includes(result.status)) throw new WorkError(401, 'Wrong ID, username or password.');
  if (!result.ok) throw new WorkError(502, 'Taiga sign-in is unavailable. Try again shortly.');
  const { auth_token: token, id: userId } = await result.json();
  if (!token || !Number.isSafeInteger(userId)) throw new WorkError(502, 'Taiga returned an incomplete sign-in response.');

  // Only the shared starting password forces a change. Signing in any other way
  // (for example with the LDAP password) means the person already has their own.
  let mustChangePassword = roleStore.mustChangePassword(userId);
  if (mustChangePassword && password !== config.defaultPassword) {
    roleStore.passwordChanged(userId);
    mustChangePassword = false;
  }
  return { id: userId, token, mustChangePassword };
}
