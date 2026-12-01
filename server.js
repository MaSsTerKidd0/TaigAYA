import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { WorkError, assignedProject, createMission, createProject, manageTeam, managesAssignments } from './project-work.js';
import { projectActivity, readPreferences, savePreferences } from './profile-data.js';
import { createRoleStore } from './user-roles.js';
import { missionAnalytics } from './analytics.js';
import { analyticsExporter } from './analytics-export.js';
import { can, capabilitiesFor, roleCatalog } from './access.js';

const port = Number(process.env.TAIGAYA_PORT || 9100);
const upstream = new URL(process.env.TAIGA_API_URL || 'http://localhost:9000/api/v1/');
if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password || upstream.search || upstream.hash) {
  throw new Error('TAIGA_API_URL must be an HTTP(S) API base URL.');
}
upstream.pathname = `${upstream.pathname.replace(/\/+$/, '')}/`;
const roleStore = createRoleStore(upstream);
const loginType = (process.env.TAIGAYA_LOGIN_TYPE || 'normal').trim().toLowerCase();
if (!['normal', 'ldap'].includes(loginType)) throw new Error('TAIGAYA_LOGIN_TYPE must be normal or ldap.');

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript']],
  ['/dashboard.css', ['dashboard.css', 'text/css']],
  ['/profile.js', ['profile.js', 'text/javascript']],
  ['/profile.css', ['profile.css', 'text/css']],
  ['/analytics.js', ['analytics.js', 'text/javascript']],
  ['/analytics.css', ['analytics.css', 'text/css']],
  ['/avatars/software.png', ['avatars/software.png', 'image/png']],
  ['/avatars/avionics.png', ['avatars/avionics.png', 'image/png']],
  ['/avatars/takshaon.png', ['avatars/takshaon.png', 'image/png']],
]);
const sessions = new Map();
const sessionAge = 8 * 60 * 60;
const sessionCookie = 'taigaya_session';
const localHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
// Browsers always resolve *.localhost to loopback. Each subdomain keeps its own
// session cookie, so e.g. dev1.localhost and dev2.localhost can be signed in side by side.
const subdomainHost = new RegExp(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.localhost:${port}$`);
const allowedReads = /^(users\/me|projects(?:\/\d+)?|(?:userstories|tasks|issues)(?:\/\d+)?)$/;
const allowedWrites = /^(userstories|tasks|issues)\/\d+$/;
const teamRoute = /^projects\/(\d+)\/team(?:\/(\d+))?$/;
const candidatesRoute = /^projects\/([1-9]\d*)\/candidates$/;
const projectMembersRoute = /^projects\/([1-9]\d*)\/members$/;
const missionRoute = /^projects\/(\d+)\/missions$/;
const activityRoute = /^projects\/([1-9]\d*)\/activity$/;
const accountRoleRoute = /^admin\/users\/([1-9]\d*)\/role$/;
const accountTeamRoute = /^admin\/users\/([1-9]\d*)\/team$/;
const teamEditRoute = /^teams\/([a-z0-9-]{1,60})$/;

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 8192) throw new Error('Request body is too large.');
  }
  return JSON.parse(body);
}

function cookie(response, value, age) {
  response.setHeader('Set-Cookie', `${sessionCookie}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict`);
}

function taiga(path, { token, body, method = 'GET' } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(new URL(path, upstream), {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(20_000),
  });
}

async function signIn(request, response, currentId) {
  const credentials = await readJson(request).catch(() => null);
  if (typeof credentials?.username !== 'string' || typeof credentials?.password !== 'string' ||
      !credentials.username.trim() || !credentials.password) {
    return json(response, 400, { message: 'Enter your Taiga username and password.' });
  }
  const result = await taiga('auth', {
    method: 'POST',
    body: { type: loginType, username: credentials.username.trim(), password: credentials.password },
  });
  if (result.status === 400 && loginType !== 'normal') {
    const reason = await result.clone().json().then((body) => body?._error_message || '', () => '');
    if (/invalid login type/i.test(reason)) {
      console.error('Taiga does not support TAIGAYA_LOGIN_TYPE=' + loginType + '. Use the LDAP taiga-back image.');
      return json(response, 502, { message: 'LDAP sign-in is not set up on the Taiga server. Ask an Admin.' });
    }
  }
  if ([400, 401, 403].includes(result.status)) {
    return json(response, 401, { message: 'Taiga rejected this username or password.' });
  }
  if (!result.ok) return json(response, 502, { message: 'Taiga sign-in is unavailable. Try again shortly.' });
  const { auth_token: token, id: userId } = await result.json();
  if (!token || !Number.isSafeInteger(userId)) return json(response, 502, { message: 'Taiga returned an incomplete sign-in response.' });
  sessions.delete(currentId);
  const id = randomBytes(32).toString('hex');
  sessions.set(id, { id: userId, token, expires: Date.now() + sessionAge * 1000 });
  cookie(response, id, sessionAge);
  return json(response, 200, { signedIn: true });
}

setInterval(() => {
  for (const [id, session] of sessions) {
    if (session.expires <= Date.now()) sessions.delete(id);
  }
}, 60_000).unref();

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");

  try {
    const { host, origin } = request.headers;
    if (!localHosts.has(host) && !subdomainHost.test(host || '')) return json(response, 400, { message: 'Use the dashboard’s localhost address.' });
    if (request.method !== 'GET' && origin !== `http://${host}`) {
      return json(response, 403, { message: 'This action must come from the dashboard.' });
    }
    const { pathname, search } = new URL(request.url, `http://${host}`);
    const file = files.get(pathname);
    if (file && request.method === 'GET') {
      const [name, type] = file;
      const contents = await readFile(new URL(`./public/${name}`, import.meta.url));
      if (type === 'image/png') response.setHeader('Cache-Control', 'public, max-age=86400');
      response.writeHead(200, { 'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type });
      return response.end(contents);
    }

    const id = request.headers.cookie?.match(/(?:^|;\s*)taigaya_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const session = sessions.get(id);
    const signedIn = Boolean(session && session.expires > Date.now());
    if (pathname === '/session') {
      if (request.method === 'GET') return json(response, 200, { signedIn, loginType });
      if (request.method === 'POST') return await signIn(request, response, id);
      if (request.method === 'DELETE') {
        sessions.delete(id);
        cookie(response, '', 0);
        return json(response, 200, { signedIn: false });
      }
    }

    const path = pathname.startsWith('/api/') ? pathname.slice(5) : '';
    const method = request.method;
    const team = path.match(teamRoute);
    const teamAction = team && ((!team[2] && ['GET', 'POST'].includes(method)) || (team[2] && method === 'PATCH'));
    const candidates = method === 'GET' && path.match(candidatesRoute);
    const projectMembers = method === 'GET' && path.match(projectMembersRoute);
    const people = method === 'GET' && path === 'people';
    const mission = method === 'POST' && path.match(missionRoute);
    const create = method === 'POST' && (path === 'projects' || mission);
    const activity = method === 'GET' && path.match(activityRoute);
    const preferences = path === 'profile/preferences' && ['GET', 'PUT'].includes(method);
    const accountLookup = method === 'GET' && path === 'admin/users';
    const accountRole = method === 'PUT' && path.match(accountRoleRoute);
    const accountTeam = method === 'PUT' && path.match(accountTeamRoute);
    const analytics = method === 'GET' && path === 'analytics';
    const analyticsExport = method === 'GET' && path === 'analytics/export';
    const teamList = method === 'GET' && path === 'teams';
    const teamCreate = method === 'POST' && path === 'teams';
    const teamEdit = method === 'PATCH' && path.match(teamEditRoute);
    const userCreate = method === 'POST' && path === 'users';
    if (!(method === 'GET' && allowedReads.test(path)) && !(method === 'PATCH' && allowedWrites.test(path)) &&
        !teamAction && !candidates && !projectMembers && !people && !create && !activity && !preferences &&
        !accountLookup && !accountRole && !accountTeam && !analytics && !analyticsExport &&
        !teamList && !teamCreate && !teamEdit && !userCreate) {
      return json(response, 404, { message: 'Page not found.' });
    }
    if (!signedIn) return json(response, 401, { message: 'Sign in again to continue.' });
    const call = (resource, options) => taiga(resource, { ...options, token: session.token });

    try {
      if (analytics || analyticsExport) {
        const reach = await roleStore.requireCapability(call, session.id, 'analytics.view',
          'Only Team Leads and Admins can view or export analytics.');
        const params = new URLSearchParams(search);
        const format = params.get('format');
        const exporter = analyticsExport && analyticsExporter(format);
        if (analyticsExport && !exporter) throw new WorkError(400, 'Choose Excel (.xlsx) or Excel 97–2003 (.xls).');
        const { missions, ...report } = await missionAnalytics(call, roleStore, session.id, params.get('project'), reach);
        if (analytics) return json(response, 200, report);
        const contents = exporter.write({ ...report, missions });
        response.writeHead(200, {
          'Content-Type': exporter.type,
          'Content-Disposition': `attachment; filename="taigaya-analytics-${report.asOf}.${format}"`,
          'Content-Length': contents.length,
        });
        return response.end(contents);
      }
      if (teamList) return json(response, 200, await roleStore.listTeams());
      if (teamCreate) {
        const body = await readJson(request).catch(() => null);
        return json(response, 201, await roleStore.createTeam(call, session.id, body));
      }
      if (teamEdit) {
        const body = await readJson(request).catch(() => null);
        return json(response, 200, await roleStore.renameTeam(call, session.id, teamEdit[1], body));
      }
      if (userCreate) {
        const body = await readJson(request).catch(() => null);
        return json(response, 201, await roleStore.createUser(call, taiga, session.id, body));
      }
      if (accountLookup) {
        const username = new URLSearchParams(search).get('username');
        return json(response, 200, await roleStore.lookup(call, session.id, username));
      }
      if (accountRole) {
        const body = await readJson(request).catch(() => null);
        return json(response, 200, await roleStore.assign(call, session.id, Number(accountRole[1]), body));
      }
      if (accountTeam) {
        const body = await readJson(request).catch(() => null);
        return json(response, 200, await roleStore.assignTeam(call, session.id, Number(accountTeam[1]), body));
      }
      if (people) return json(response, 200, await roleStore.directoryFor(call, session.id));
      if (projectMembers) {
        const project = await assignedProject(call, Number(projectMembers[1]));
        const roster = await Promise.all((project.members || []).filter((member) => member.is_active).map(async (member) => ({
          id: member.id, name: member.full_name_display || member.full_name || member.username,
          username: member.username, role: member.role_name, team: await roleStore.teamFor(member.id),
        })));
        return json(response, 200, roster);
      }
      if (activity) return json(response, 200, await projectActivity(call, Number(activity[1])));
      if (preferences) {
        const result = method === 'GET' ? await readPreferences(call)
          : await savePreferences(call, await readJson(request).catch(() => null));
        return json(response, 200, result);
      }
      const appRole = await roleStore.roleFor(session.id);
      const user = { id: session.id, role: appRole, can: (capability) => can(appRole, capability) };
      if (candidates) {
        // Make sure the actor administers this project before listing people.
        await manageTeam(call, user, Number(candidates[1]), 'GET');
        return json(response, 200, await roleStore.memberCandidates(call, session.id));
      }
      if (teamAction) {
        const body = method === 'GET' ? undefined : await readJson(request).catch(() => null);
        const target = method === 'POST' ? await roleStore.memberTarget(call, session.id, Number(body?.userId)) : undefined;
        const result = await manageTeam(call, user, Number(team[1]), method, Number(team[2]), body, target);
        if (method !== 'GET') return json(response, 200, result);
        const roster = await Promise.all(result.map(async ({ email, ...member }) => ({
          ...member, name: member.name === email ? 'Invitation' : member.name, team: await roleStore.teamFor(member.userId),
        })));
        return json(response, 200, roster);
      }
      if (create) {
        const body = await readJson(request).catch(() => null);
        const result = mission ? await createMission(call, user, Number(mission[1]), body) : await createProject(call, user, body);
        return json(response, 201, result);
      }

      if (/^projects\/\d+$/.test(path)) {
        const project = await assignedProject(call, Number(path.split('/')[1]));
        project.can_manage_team = user.can('projects.manageTeam') && project.i_am_admin;
        project.can_assign_missions = managesAssignments(project, user);
        return json(response, 200, project);
      }
      const query = new URLSearchParams(search);
      if (path === 'projects') {
        query.set('member', session.id);
      } else if (path !== 'users/me') {
        const projectId = Number(query.get('project'));
        if (!Number.isSafeInteger(projectId) || projectId < 1) throw new WorkError(400, 'Select an assigned project first.');
        query.set('project', String(projectId));
        const project = await assignedProject(call, projectId);
        if (allowedWrites.test(path)) {
          const itemResult = await call(path);
          if (itemResult.status === 401) throw new WorkError(401);
          if (!itemResult.ok) throw new WorkError(itemResult.status, 'Could not load this work item.');
          const item = await itemResult.json();
          if (item.project !== projectId) throw new WorkError(403, 'This item belongs to a different project.');
          if (method === 'GET') return json(response, 200, item);
        }

        if (method === 'PATCH') {
          const update = await readJson(request).catch(() => null);
          if (!Number.isSafeInteger(update?.status) || !Number.isSafeInteger(update?.version)) {
            throw new WorkError(400, 'A valid status and item version are required.');
          }
          const body = { status: update.status, version: update.version };
          if (Object.hasOwn(update, 'assigned_to')) {
            if (!path.startsWith('userstories/') || !managesAssignments(project, user)) {
              throw new WorkError(403, 'Only the project lead or team lead can reassign a mission.');
            }
            if (update.assigned_to !== null && !project.members?.some((member) => member.id === update.assigned_to && member.is_active)) {
              throw new WorkError(400, 'Choose an active project member.');
            }
            body.assigned_to = update.assigned_to;
          }
          const result = await call(path, { method, body });
          if (result.status === 401) throw new WorkError(401);
          if (result.status >= 500) throw new WorkError(502, 'Taiga is unavailable. Try again shortly.');
          return json(response, result.status, await result.json());
        }
      }

      const result = await call(`${path}?${query}`);
      if (result.status === 401) throw new WorkError(401);
      if (result.status >= 500) throw new WorkError(502, 'Taiga is unavailable. Try again shortly.');
      const next = result.headers.get('x-pagination-next');
      if (next) {
        const nextPage = new URL(next, upstream).searchParams.get('page');
        if (/^[1-9]\d*$/.test(nextPage || '')) response.setHeader('X-Taiga-Next-Page', nextPage);
      }
      const payload = await result.json();
      if (path === 'users/me' && result.ok) {
        await roleStore.remember(payload);
        payload.app_role = appRole;
        payload.role_label = roleCatalog[appRole].label;
        payload.capabilities = capabilitiesFor(appRole);
        payload.can_create_projects = user.can('projects.create');
        payload.team = await roleStore.teamFor(session.id);
      }
      return json(response, result.status, payload);
    } catch (error) {
      if (!(error instanceof WorkError)) throw error;
      if (error.status !== 401) return json(response, error.status, { message: error.message });
      sessions.delete(id);
      cookie(response, '', 0);
      return json(response, 401, { message: 'Your Taiga session expired. Sign in again to continue.' });
    }
  } catch (error) {
    console.error('Dashboard request failed', error.name, error.cause?.code || '');
    return json(response, 502, { message: 'Could not reach Taiga. Check that the API is running and try again.' });
  }
});

server.listen(port, '127.0.0.1', () => console.log(`TaigAYA dashboard at http://localhost:${port}/`));
