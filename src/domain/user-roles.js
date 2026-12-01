// TaigAYA's own view of people: each Taiga user's team, role and worker ID,
// plus teams. Taiga stays the source of truth for accounts and projects.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkError } from '../errors.js';
import { listTaiga } from '../taiga/client.js';
import { isRole, placementFor, roleCatalog, roleIds, scopeOf } from './access.js';
import { registerTaigaUser, validateNewUser } from './accounts.js';
import { openStore } from '../store/store.js';
import { expandUsername, workerIdOf } from '../../shared/worker-id.js';

const reservedTeamIds = new Set(['all', 'unassigned', 'no-team', 'none']);
const defaultDataDir = fileURLToPath(new URL('../../data/', import.meta.url));

function positiveId(id) {
  return Number.isSafeInteger(id) && id > 0;
}

function teamName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 60) throw new WorkError(400, 'Enter a team name of up to 60 characters.');
  return name;
}

function slug(name) {
  return name.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'team';
}

async function taigaUser(call, path) {
  const response = await call(path);
  if (response.status === 404) throw new WorkError(404, 'Taiga account not found. Check the username.');
  if (!response.ok) throw new WorkError(response.status >= 500 ? 502 : response.status, 'Could not verify the Taiga account.');
  const user = await response.json();
  if (!positiveId(user.id) || !user.is_active) throw new WorkError(404, 'This Taiga account is inactive or unavailable.');
  return user;
}

export function createRoleStore({ upstream, adminIds, teamLeadIds, dataDir, defaultPassword }) {
  const identity = new URL(upstream);
  if (identity.href === 'http://127.0.0.1:9000/api/v1/') identity.hostname = 'localhost';
  const instance = createHash('sha256').update(identity.href).digest('hex');
  const directory = join(dataDir || defaultDataDir, instance);
  const store = openStore(directory, roleIds);

  // Teams --------------------------------------------------------------------

  async function listTeams() {
    return store.listTeams();
  }

  function existingTeam(team) {
    if (team === null) return null;
    if (typeof team !== 'string' || !store.team(team)) throw new WorkError(400, 'Choose an existing team or No team.');
    return team;
  }

  async function createTeam(call, actorId, body) {
    await requireCapability(call, actorId, 'teams.manage', 'Only an Admin can manage teams.');
    const name = teamName(body?.name);
    return store.transaction(() => {
      if (store.teamByName(name)) throw new WorkError(409, 'A team with this name already exists.');
      const base = slug(name);
      let id = reservedTeamIds.has(base) ? base + '-team' : base;
      for (let suffix = 2; store.team(id); suffix++) id = `${base}-${suffix}`;
      store.addTeam(id, name);
      return { id, name };
    });
  }

  async function renameTeam(call, actorId, teamId, body) {
    await requireCapability(call, actorId, 'teams.manage', 'Only an Admin can manage teams.');
    const name = teamName(body?.name);
    return store.transaction(() => {
      if (!store.team(teamId)) throw new WorkError(404, 'That team no longer exists.');
      const clash = store.teamByName(name);
      if (clash && clash.id !== teamId) throw new WorkError(409, 'A team with this name already exists.');
      store.renameTeam(teamId, name);
      return { id: teamId, name };
    });
  }

  // Roles and membership -----------------------------------------------------

  async function roleFor(id) {
    if (!positiveId(id)) throw new WorkError(400, 'Invalid Taiga user ID.');
    if (adminIds.has(id)) return 'admin';
    const role = store.user(id)?.role;
    if (!role) return teamLeadIds.has(id) ? 'team-lead' : 'developer';
    if (!isRole(role)) throw new WorkError(503, 'The account role could not be read.');
    return role;
  }

  async function teamFor(id) {
    if (!positiveId(id)) return null;
    return store.user(id)?.team ?? null;
  }

  async function actorFor(id) {
    return { id, role: await roleFor(id), team: await teamFor(id) };
  }

  function identityOf(user) {
    return {
      id: user.id, username: user.username, workerId: workerIdOf(user.username),
      name: user.full_name_display || user.full_name || user.username,
    };
  }

  // Taiga only returns an email to the user themself or a Taiga superuser.
  async function remember(user) {
    if (!positiveId(user.id) || !user.is_active || typeof user.username !== 'string') return;
    const email = typeof user.email === 'string' && user.email.includes('@') ? user.email : null;
    store.saveIdentity({ ...identityOf(user), email });
  }

  async function verifyActor(call, actorId) {
    const actor = await taigaUser(call, 'users/me');
    if (actor.id !== actorId) throw new WorkError(403, 'The Taiga account could not be verified.');
    return actor;
  }

  async function requireCapability(call, actorId, capability, denied) {
    const scope = scopeOf(await roleFor(actorId), capability);
    if (!scope) throw new WorkError(403, denied);
    await verifyActor(call, actorId);
    return scope;
  }

  async function person(row) {
    return {
      id: row.id, username: row.username, workerId: workerIdOf(row.username), name: row.name || row.username,
      team: row.team ?? null, role: await roleFor(row.id),
    };
  }

  async function directoryFor(call, actorId) {
    const role = await roleFor(actorId);
    const all = scopeOf(role, 'people.view') === 'all';
    const actor = await verifyActor(call, actorId);
    await remember(actor);
    const team = await teamFor(actorId);
    const teams = store.listTeams();
    if (!all && !team) return { admin: all, role, team, teams, members: [] };
    if (all) {
      for (const user of await listTaiga(call, 'users', {})) {
        if (positiveId(user.id) && user.is_active) await remember(user);
      }
    }
    const rows = (all ? store.users() : store.usersInTeam(team)).filter((row) => row.username);
    const members = await Promise.all(rows.map(person));
    members.sort((first, second) => first.name.localeCompare(second.name) || first.username.localeCompare(second.username));
    return { admin: all, role, team, teams, members };
  }

  // People an actor may add to a project: own team for a Team Lead, everyone for an Admin.
  async function memberCandidates(call, actorId) {
    const scope = await requireCapability(call, actorId, 'projects.manageTeam', 'Only Team Leads and Admins can assign the project team.');
    const team = await teamFor(actorId);
    if (scope === 'team' && !team) throw new WorkError(400, 'Ask an Admin to assign you to a team before adding project members.');
    const rows = (scope === 'all' ? store.users() : store.usersInTeam(team)).filter((row) => row.username);
    const people = await Promise.all(rows.map(async (row) => ({ ...(await person(row)), ready: Boolean(row.email) })));
    people.sort((first, second) => (first.team || '~').localeCompare(second.team || '~') || first.name.localeCompare(second.name));
    return { scope, team, people };
  }

  // Resolve a picked user to the key Taiga needs. Throws if outside the actor's scope.
  async function memberTarget(call, actorId, userId) {
    if (!positiveId(userId)) throw new WorkError(400, 'Choose a person to add.');
    const scope = await requireCapability(call, actorId, 'projects.manageTeam', 'Only Team Leads and Admins can assign the project team.');
    const row = store.user(userId);
    if (!row?.username) throw new WorkError(404, 'This person is not known to TaigAYA yet. Ask them to sign in once.');
    if (scope === 'team' && row.team !== await teamFor(actorId)) {
      throw new WorkError(403, 'You can only add members of your own team.');
    }
    if (!row.email) throw new WorkError(409, `${row.name || row.username} must sign in to TaigAYA once before joining a project.`);
    return { id: row.id, username: row.username, name: row.name || row.username, email: row.email };
  }

  async function describe(user, actorId) {
    const stored = store.user(user.id);
    return {
      ...identityOf(user),
      role: await roleFor(user.id),
      team: stored?.team ?? null,
      editable: !adminIds.has(user.id) && user.id !== actorId,
    };
  }

  async function lookup(call, actorId, username) {
    await requireCapability(call, actorId, 'users.assignTeam', 'Only an Admin can manage account roles.');
    // A bare worker ID is short for its "p<ID>" username.
    const name = expandUsername(username);
    if (!name || name.length > 150) throw new WorkError(400, 'Enter a worker ID or username.');
    const user = await taigaUser(call, 'users/by_username?' + new URLSearchParams({ username: name }));
    await remember(user);
    return describe(user, actorId);
  }

  async function verifyTarget(call, targetId, username) {
    const target = await taigaUser(call, 'users/' + targetId);
    if (target.id !== targetId || target.username !== username) {
      throw new WorkError(409, 'The account changed. Find the user again before saving.');
    }
    return target;
  }

  async function assignTeam(call, actorId, targetId, body) {
    await requireCapability(call, actorId, 'users.assignTeam', 'Only an Admin can change account teams.');
    if (!positiveId(targetId) || body?.team === undefined) throw new WorkError(400, 'Choose a team or No team.');
    const team = existingTeam(body.team);
    const target = await verifyTarget(call, targetId, body.username);
    await remember(target);
    if (!scopeOf(await roleFor(actorId), 'users.assignTeam')) throw new WorkError(403, 'Only an Admin can change account access.');
    store.setTeam(targetId, team);
    return describe(target, actorId);
  }

  async function assign(call, actorId, targetId, body) {
    await requireCapability(call, actorId, 'users.assignRole', 'Only an Admin can manage account roles.');
    if (!positiveId(targetId) || !isRole(body?.role)) {
      throw new WorkError(400, 'Choose a Taiga account and a supported role.');
    }
    if (adminIds.has(targetId) || targetId === actorId) {
      throw new WorkError(403, 'This Admin role is protected.');
    }
    const target = await verifyTarget(call, targetId, body.username);
    await remember(target);
    if (!scopeOf(await roleFor(actorId), 'users.assignRole')) throw new WorkError(403, 'Only an Admin can change account access.');
    store.setRole(targetId, body.role);
    return describe(target, actorId);
  }

  // Create a Taiga account, then place it in a team with a role.
  // Team Leads always place new users in their own team (see access.js).
  async function createUser(call, register, actorId, body) {
    await requireCapability(call, actorId, 'users.create', 'Your role cannot create users.');
    const fields = validateNewUser(body, defaultPassword);
    const actor = await actorFor(actorId);
    const placement = placementFor(actor, {
      team: body?.team === undefined || body?.team === '' ? null : body.team,
      role: body?.role,
    }, (status, text) => new WorkError(status, text));
    placement.team = existingTeam(placement.team);
    const user = await registerTaigaUser(register, fields);
    store.transaction(() => {
      store.saveIdentity({ ...identityOf(user), email: fields.email });
      store.setRole(user.id, placement.role);
      store.setTeam(user.id, placement.team);
      store.setMustChangePassword(user.id, true);
    });
    return { ...(await describe(user, actorId)), createdBy: roleCatalog[actor.role].label };
  }

  // Starting-password state, set by createUser and cleared on the first real password.
  const mustChangePassword = (id) => positiveId(id) && store.mustChangePassword(id);
  const passwordChanged = (id) => store.setMustChangePassword(id, false);

  return {
    roleFor, teamFor, actorFor, remember, directoryFor, requireCapability, lookup, assign, assignTeam,
    listTeams, createTeam, renameTeam, createUser, memberCandidates, memberTarget,
    mustChangePassword, passwordChanged,
  };
}
