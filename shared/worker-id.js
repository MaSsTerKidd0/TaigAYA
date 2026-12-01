// Worker ID <-> username. The network (LDAP) username is "p" + the worker ID,
// so accounts made in TaigAYA match the LDAP account of the same person.
// Used by the server and the browser.
export const usernamePrefix = 'p';
export const workerIdPattern = /^\d{1,20}$/;

export function isWorkerId(value) {
  return typeof value === 'string' && workerIdPattern.test(value.trim());
}

export function usernameForWorkerId(workerId) {
  return usernamePrefix + workerId.trim();
}

// The worker ID inside a username, or null for accounts like "admin".
export function workerIdOf(username) {
  const match = typeof username === 'string' && username.match(/^p(\d{1,20})$/i);
  return match ? match[1] : null;
}

// Sign-in and lookups accept a bare worker ID as a short form of the username.
export function expandUsername(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return isWorkerId(text) ? usernameForWorkerId(text) : text;
}
