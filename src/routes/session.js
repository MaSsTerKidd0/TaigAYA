// /session: sign in, sign out, session state and the first-sign-in password change.
import { WorkError } from '../errors.js';
import { json, readJson } from '../http/respond.js';
import { signIn } from '../domain/sign-in.js';
import { changeStartingPassword } from '../domain/accounts.js';

async function sessionState({ response, session, services }) {
  json(response, 200, {
    signedIn: Boolean(session), loginType: services.config.loginType,
    mustChangePassword: Boolean(session?.mustChangePassword),
  });
}

async function startSession({ request, response, id, sessions, services }) {
  const result = await signIn(services, await readJson(request));
  sessions.start(response, id, result);
  json(response, 200, { signedIn: true, mustChangePassword: result.mustChangePassword });
}

async function endSession({ response, id, sessions }) {
  sessions.end(response, id);
  json(response, 200, { signedIn: false });
}

async function replaceStartingPassword({ request, response, session, services }) {
  if (!session) throw new WorkError(401, 'Sign in again to continue.');
  if (!session.mustChangePassword) throw new WorkError(409, 'Your password is already set.');
  const body = await readJson(request);
  if (typeof body?.password !== 'string') throw new WorkError(400, 'Enter a new password.');
  const call = (path, options) => services.taiga(path, { ...options, token: session.token });
  await changeStartingPassword(call, { current: services.config.defaultPassword, next: body.password });
  services.roleStore.passwordChanged(session.id);
  session.mustChangePassword = false;
  json(response, 200, { mustChangePassword: false });
}

const handlers = new Map([
  ['GET /session', sessionState],
  ['POST /session', startSession],
  ['DELETE /session', endSession],
  ['POST /session/password', replaceStartingPassword],
]);

// Returns the handler for a /session request, or undefined.
export function sessionHandler(method, pathname) {
  return handlers.get(`${method} ${pathname}`);
}
