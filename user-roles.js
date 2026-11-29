import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkError, listTaiga } from './project-work.js';
import { isRole, placementFor, roleCatalog, scopeOf } from './access.js';
import { registerTaigaUser, validateNewUser } from './accounts.js';

const defaultTeams = [
  { id: 'software', name: 'Software' },
  { id: 'avionics', name: 'Avionics' },
  { id: 'takshaon', name: 'Takshaon' },
];
const reservedTeamIds = new Set(['all', 'unassigned', 'no-team', 'none']);

function configuredIds(variable) {
  return new Set((process.env[variable] || '').split(',').map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0));
}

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

export function createRoleStore(upstream) {
  const adminIds = configuredIds('TAIGAYA_ADMIN_IDS');
  const teamLeadIds = configuredIds('TAIGAYA_TEAM_LEAD_IDS');
  const identity = new URL(upstream);
  if (identity.href === 'http://127.0.0.1:9000/api/v1/') identity.hostname = 'localhost';
  const instance = createHash('sha256').update(identity.href).digest('hex');
  const directory = join(process.env.TAIGAYA_ROLE_DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url)), instance);
  const roleFile = (id) => join(directory, String(id) + '.role');
  const teamFile = (id) => join(directory, String(id) + '.team');
  const personFile = (id) => join(directory, String(id) + '.member.json');
  const teamsFile = join(directory, 'teams.json');
  let teamsQueue = Promise.resolve();

  async function readOptional(file) {
    try {
      return await readFile(file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }
  }

  async function persist(file, content, authorize) {
    await mkdir(directory, { recursive: true });
    const temporary = join(directory, randomUUID() + '.tmp');
    try {
      await writeFile(temporary, content + '\n', { flag: 'wx', mode: 0o600 });
      if (authorize) await authorize();
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  // Teams --------------------------------------------------------------------

  async function listTeams() {
    const contents = await readOptional(teamsFile);
    if (contents === null) return defaultTeams.map((team) => ({ ...team }));
    let teams;
    try {
      teams = JSON.parse(contents);
    } catch {
      throw new WorkError(503, 'The team list could not be read.');
    }
    if (!Array.isArray(teams)) throw new WorkError(503, 'The team list could not be read.');
    return teams.filter((team) => typeof team?.id === 'string' && typeof team?.name === 'string');
  }

  async function teamIds() {
    return new Set((await listTeams()).map((team) => team.id));
  }

  // Serialize team-list writes so two Admins cannot overwrite each other.
  function updateTeams(change) {
    const next = teamsQueue.then(async () => {
      const teams = await listTeams();
      const result = change(teams);
      await persist(teamsFile, JSON.stringify(teams, null, 2));
      return result;
    });
    teamsQueue = next.catch(() => {});
    return next;
  }

  async function createTeam(call, actorId, body) {
    await requireCapability(call, actorId, 'teams.manage', 'Only an Admin can manage teams.');
    const name = teamName(body?.name);
    return updateTeams((teams) => {
      if (teams.some((team) => team.name.toLowerCase() === name.toLowerCase())) {
        throw new WorkError(409, 'A team with this name already exists.');
      }
      const base = slug(name);
      let id = reservedTeamIds.has(base) ? base + '-team' : base;
      for (let suffix = 2; teams.some((team) => team.id === id); suffix++) id = `${base}-${suffix}`;
      const team = { id, name };
      teams.push(team);
      return team;
    });
  }

  async function renameTeam(call, actorId, teamId, body) {
    await requireCapability(call, actorId, 'teams.manage', 'Only an Admin can manage teams.');
    const name = teamName(body?.name);
    return updateTeams((teams) => {
      const team = teams.find((entry) => entry.id === teamId);
      if (!team) throw new WorkError(404, 'That team no longer exists.');
      if (teams.some((entry) => entry !== team && entry.name.toLowerCase() === name.toLowerCase())) {
        throw new WorkError(409, 'A team with this name already exists.');
      }
      team.name = name;
      return { ...team };
    });
  }

  // Roles and membership -----------------------------------------------------

  async function roleFor(id) {
    if (!positiveId(id)) throw new WorkError(400, 'Invalid Taiga user ID.');
    if (adminIds.has(id)) return 'admin';
    const role = (await readOptional(roleFile(id)))?.trim();
    if (role === undefined) return teamLeadIds.has(id) ? 'team-lead' : 'developer';
    if (!isRole(role)) throw new WorkError(503, 'The account role could not be read.');
    return role;
  }

  async function teamFor(id) {
    if (!positiveId(id)) return null;
    const team = (await readOptional(teamFile(id)))?.trim();
    return team && (await teamIds()).has(team) ? team : null;
  }

  async function actorFor(id) {
    return { id, role: await roleFor(id), team: await teamFor(id) };
  }

  function identityOf(user) {
    return { id: user.id, username: user.username, name: user.full_name_display || user.full_name || user.username };
  }

  async function remember(user) {
    if (!positiveId(user.id) || !user.is_active || typeof user.username !== 'string') return;
    const identity = JSON.stringify(identityOf(user));
    const file = personFile(user.id);
    if ((await readOptional(file))?.trim() !== identity) await persist(file, identity);
  }

  async function tracked() {
    let files;
    try {
      files = await readdir(directory);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return [];
    }
    return (await Promise.all(files.filter((file) => /^[1-9]\d*\.member\.json$/.test(file)).map(async (file) => {
      const contents = await readOptional(join(directory, file));
      return contents ? JSON.parse(contents) : null;
    }))).filter(Boolean);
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

  async function directoryFor(call, actorId) {
    const role = await roleFor(actorId);
    const all = scopeOf(role, 'people.view') === 'all';
    const actor = await verifyActor(call, actorId);
    const team = await teamFor(actorId);
    const teams = await listTeams();
    if (!all && !team) return { admin: all, role, team, teams, members: [] };
    const known = await tracked();
    const members = new Map(known.map((person) => [person.id, person]));
    members.set(actorId, identityOf(actor));
    if (all) {
      const visible = await listTaiga(call, 'users', {});
      for (const user of visible) {
        if (positiveId(user.id) && user.is_active) members.set(user.id, identityOf(user));
      }
    }
    const people = await Promise.all([...members.values()].map(async (person) => ({
      ...person, team: await teamFor(person.id), role: await roleFor(person.id),
    })));
    const scoped = all ? people : people.filter((person) => person.team === team);
    scoped.sort((first, second) => first.name.localeCompare(second.name) || first.username.localeCompare(second.username));
    return { admin: all, role, team, teams, members: scoped };
  }

  async function describe(user, actorId) {
    return {
      ...identityOf(user),
      role: await roleFor(user.id),
      team: await teamFor(user.id),
      editable: !adminIds.has(user.id) && user.id !== actorId,
    };
  }

  async function lookup(call, actorId, username) {
    await requireCapability(call, actorId, 'users.assignTeam', 'Only an Admin can manage account roles.');
    const name = username?.trim();
    if (!name || name.length > 150) throw new WorkError(400, 'Enter a Taiga username.');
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

  async function assertCapability(actorId, capability) {
    if (!scopeOf(await roleFor(actorId), capability)) throw new WorkError(403, 'Only an Admin can change account access.');
  }

  async function validTeam(team) {
    if (team === null) return null;
    if (typeof team !== 'string' || !(await teamIds()).has(team)) throw new WorkError(400, 'Choose an existing team or No team.');
    return team;
  }

  async function assignTeam(call, actorId, targetId, body) {
    await requireCapability(call, actorId, 'users.assignTeam', 'Only an Admin can change account teams.');
    if (!positiveId(targetId) || body?.team === undefined) throw new WorkError(400, 'Choose a team or No team.');
    const team = await validTeam(body.team);
    const target = await verifyTarget(call, targetId, body.username);
    await remember(target);
    await persist(teamFile(targetId), team ?? '', () => assertCapability(actorId, 'users.assignTeam'));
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
    await persist(roleFile(targetId), body.role, () => assertCapability(actorId, 'users.assignRole'));
    return describe(target, actorId);
  }

  // Create a Taiga account, then place it in a team with a role.
  // Team Leads always place new users in their own team (see access.js).
  async function createUser(call, register, actorId, body) {
    await requireCapability(call, actorId, 'users.create', 'Your role cannot create users.');
    const fields = validateNewUser(body);
    const actor = await actorFor(actorId);
    const placement = placementFor(actor, {
      team: body?.team === undefined || body?.team === '' ? null : body.team,
      role: body?.role,
    }, (status, text) => new WorkError(status, text));
    placement.team = await validTeam(placement.team);
    const user = await registerTaigaUser(register, fields);
    await remember(user);
    await persist(roleFile(user.id), placement.role);
    await persist(teamFile(user.id), placement.team ?? '');
    return { ...(await describe(user, actorId)), createdBy: roleCatalog[actor.role].label };
  }

  return {
    roleFor, teamFor, actorFor, remember, directoryFor, requireCapability, lookup, assign, assignTeam,
    listTeams, createTeam, renameTeam, createUser,
  };
}
