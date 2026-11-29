import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkError, listTaiga } from './project-work.js';

const roles = new Set(['developer', 'team-lead', 'admin']);
const teams = new Set(['software', 'avionics', 'takshaon']);

function configuredIds(variable) {
  return new Set((process.env[variable] || '').split(',').map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0));
}

function positiveId(id) {
  return Number.isSafeInteger(id) && id > 0;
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

  async function roleFor(id) {
    if (!positiveId(id)) throw new WorkError(400, 'Invalid Taiga user ID.');
    if (adminIds.has(id)) return 'admin';
    const role = (await readOptional(roleFile(id)))?.trim();
    if (role === undefined) return teamLeadIds.has(id) ? 'team-lead' : 'developer';
    if (!roles.has(role)) throw new WorkError(503, 'The account role could not be read.');
    return role;
  }

  async function teamFor(id) {
    if (!positiveId(id)) return null;
    const team = (await readOptional(teamFile(id)))?.trim();
    return teams.has(team) ? team : null;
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

  async function directoryFor(call, actorId) {
    const admin = await roleFor(actorId) === 'admin';
    const actor = await taigaUser(call, 'users/me');
    if (actor.id !== actorId) throw new WorkError(403, 'The Taiga account could not be verified.');
    const team = await teamFor(actorId);
    if (!admin && !team) return { admin, team, members: [] };
    const known = await tracked();
    const members = new Map(known.map((person) => [person.id, person]));
    members.set(actorId, identityOf(actor));
    if (admin) {
      const visible = await listTaiga(call, 'users', {});
      for (const user of visible) {
        if (positiveId(user.id) && user.is_active) members.set(user.id, identityOf(user));
      }
    }
    const people = await Promise.all([...members.values()].map(async (person) => ({ ...person, team: await teamFor(person.id) })));
    const scoped = admin ? people : people.filter((person) => person.team === team);
    scoped.sort((first, second) => first.name.localeCompare(second.name) || first.username.localeCompare(second.username));
    return { admin, team, members: scoped };
  }

  async function requireAdmin(call, actorId, denied = 'Only an Admin can manage account roles.') {
    if (await roleFor(actorId) !== 'admin') throw new WorkError(403, denied);
    const actor = await taigaUser(call, 'users/me');
    if (actor.id !== actorId) throw new WorkError(403, 'The Taiga account could not be verified.');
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
    await requireAdmin(call, actorId);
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

  async function assertAdmin(actorId) {
    if (await roleFor(actorId) !== 'admin') throw new WorkError(403, 'Only an Admin can change account access.');
  }

  async function assignTeam(call, actorId, targetId, body) {
    await requireAdmin(call, actorId);
    if (!positiveId(targetId) || (body?.team !== null && !teams.has(body?.team))) {
      throw new WorkError(400, 'Choose Software, Avionics, Takshaon, or No team.');
    }
    const target = await verifyTarget(call, targetId, body.username);
    await remember(target);
    await persist(teamFile(targetId), body.team ?? '', () => assertAdmin(actorId));
    return describe(target, actorId);
  }

  async function assign(call, actorId, targetId, body) {
    await requireAdmin(call, actorId);
    if (!positiveId(targetId) || !roles.has(body?.role)) {
      throw new WorkError(400, 'Choose a Taiga account and a supported role.');
    }
    if (adminIds.has(targetId) || targetId === actorId) {
      throw new WorkError(403, 'This Admin role is protected.');
    }
    const target = await verifyTarget(call, targetId, body.username);
    await remember(target);
    await persist(roleFile(targetId), body.role, () => assertAdmin(actorId));
    return describe(target, actorId);
  }

  return { roleFor, teamFor, remember, directoryFor, requireAdmin, lookup, assign, assignTeam };
}
