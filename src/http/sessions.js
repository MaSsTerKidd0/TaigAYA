// Signed-in sessions, kept in memory. The Taiga token never reaches the browser.
import { randomBytes } from 'node:crypto';

const cookieName = 'taigaya_session';
const sessionAge = 8 * 60 * 60;
const cookiePattern = new RegExp(`(?:^|;\\s*)${cookieName}=([a-f0-9]{64})(?:;|$)`);

export function createSessions() {
  const sessions = new Map();

  setInterval(() => {
    for (const [id, session] of sessions) {
      if (session.expires <= Date.now()) sessions.delete(id);
    }
  }, 60_000).unref();

  function setCookie(response, value, age) {
    response.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict`);
  }

  return {
    // { id, session } for the request; session is null when signed out or expired.
    read(request) {
      const id = request.headers.cookie?.match(cookiePattern)?.[1];
      const session = sessions.get(id);
      return { id, session: session && session.expires > Date.now() ? session : null };
    },
    // `values`: { id: Taiga user id, token, mustChangePassword }.
    start(response, previousId, values) {
      sessions.delete(previousId);
      const id = randomBytes(32).toString('hex');
      sessions.set(id, { ...values, expires: Date.now() + sessionAge * 1000 });
      setCookie(response, id, sessionAge);
    },
    end(response, id) {
      sessions.delete(id);
      setCookie(response, '', 0);
    },
  };
}
