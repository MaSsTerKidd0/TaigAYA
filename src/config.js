// Reads and checks every environment setting once, at startup.
const loginTypes = ['normal', 'ldap'];

function idList(value) {
  return new Set((value || '').split(',').map(Number).filter((id) => Number.isSafeInteger(id) && id > 0));
}

function apiUrl(value) {
  const url = new URL(value || 'http://localhost:9000/api/v1/');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('TAIGA_API_URL must be an HTTP(S) API base URL.');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/`;
  return url;
}

export function loadConfig(env = process.env) {
  const loginType = (env.TAIGAYA_LOGIN_TYPE || 'normal').trim().toLowerCase();
  if (!loginTypes.includes(loginType)) throw new Error('TAIGAYA_LOGIN_TYPE must be normal or ldap.');
  return Object.freeze({
    port: Number(env.TAIGAYA_PORT || 9100),
    upstream: apiUrl(env.TAIGA_API_URL),
    loginType,
    adminIds: idList(env.TAIGAYA_ADMIN_IDS),
    teamLeadIds: idList(env.TAIGAYA_TEAM_LEAD_IDS),
    // Every account made with Add user starts with this password and must change it on first sign-in.
    defaultPassword: env.TAIGAYA_DEFAULT_PASSWORD || '',
    dataDir: env.TAIGAYA_ROLE_DATA_DIR || '',
  });
}
