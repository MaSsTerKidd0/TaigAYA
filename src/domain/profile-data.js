import { WorkError } from '../errors.js';
import { assignedProject } from './project-work.js';

const key = 'taigaya-profile';
const settingsPath = 'user-storage/' + key;
const themes = new Set(['light', 'dark', 'system']);
const avatars = new Set(['initials', 'software', 'avionics', 'takshaon']);

function normalize(value) {
  return {
    theme: themes.has(value?.theme) ? value.theme : 'system',
    avatar: avatars.has(value?.avatar) ? value.avatar : 'initials',
  };
}

async function payload(result, message) {
  if (!result.ok) throw new WorkError(result.status >= 500 ? 502 : result.status, message);
  return result.json();
}

export async function readPreferences(call) {
  const result = await call(settingsPath);
  // Nothing saved yet: the browser keeps the theme picked on the sign-in screen.
  if (result.status === 404) return { ...normalize(), saved: false };
  return normalize((await payload(result, 'Could not load your profile settings.')).value);
}

export async function savePreferences(call, body) {
  if (!themes.has(body?.theme) || !avatars.has(body?.avatar)) {
    throw new WorkError(400, 'Choose a supported theme and avatar.');
  }
  const value = normalize(body);
  const entry = { key, value };
  let result = await call(settingsPath, { method: 'PUT', body: entry });
  if (result.status === 404) {
    result = await call('user-storage', { method: 'POST', body: entry });
    if (result.status === 400 || result.status === 409) {
      // A second tab may have created the same preferences entry.
      result = await call(settingsPath, { method: 'PUT', body: entry });
    }
  }
  await payload(result, 'Could not save your profile settings.');
  return value;
}

function statusName(value, statuses) {
  if (value === null || value === undefined) return 'No status';
  if (typeof value === 'string' && value.trim() && !/^\d+$/.test(value.trim())) return value.trim();
  return statuses.get(Number(value)) || 'Status #' + value;
}

export async function projectActivity(call, id) {
  const project = await assignedProject(call, id);
  if (!project.my_permissions?.includes('view_us')) {
    throw new WorkError(403, 'Your project role cannot view mission activity.');
  }
  const members = (project.members || []).filter((member) => member.is_active).map((member) => ({
    id: member.id, name: member.full_name_display || member.full_name || member.username,
  }));
  const memberNames = new Map(members.map((member) => [member.id, member.name]));
  const statuses = new Map((project.us_statuses || []).map((status) => [status.id, status.name]));
  const cutoff = Date.now() - 366 * 86_400_000;
  const events = [];
  let page = 1;
  while (true) {
    const result = await call('timeline/project/' + id + '?page=' + page);
    const entries = await payload(result, 'Could not load mission activity.');
    if (!Array.isArray(entries)) throw new WorkError(502, 'Taiga returned an unexpected activity response.');
    for (const entry of entries) {
      const timestamp = Date.parse(entry.created);
      const actor = entry.data?.user?.id;
      const mission = entry.data?.userstory;
      const change = entry.data?.values_diff?.status;
      if (timestamp < cutoff || !Number.isFinite(timestamp) || entry.project !== id ||
          entry.event_type !== 'userstories.userstory.change' || !memberNames.has(actor) ||
          !Array.isArray(change) || change.length !== 2 || change[0] === change[1] || !mission) continue;
      events.push({
        id: entry.id, date: entry.created, actor, name: memberNames.get(actor),
        ref: mission.ref, title: mission.subject,
        from: statusName(change[0], statuses), to: statusName(change[1], statuses),
      });
    }
    const next = result.headers.get('x-pagination-next');
    if (!entries.length || Date.parse(entries.at(-1).created) < cutoff || !next) break;
    const nextPage = Number(new URL(next, 'http://localhost').searchParams.get('page'));
    if (!Number.isSafeInteger(nextPage) || nextPage <= page) throw new WorkError(502, 'Taiga returned an invalid activity page.');
    page = nextPage;
  }
  return { members, events };
}
