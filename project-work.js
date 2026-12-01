const developmentPermissions = [
  'view_project', 'view_milestones', 'view_us', 'add_us', 'modify_us', 'comment_us',
  'view_tasks', 'modify_task', 'comment_task', 'view_issues', 'modify_issue', 'comment_issue',
];
import { projectRoles } from './access.js';

const teamRoles = new Map([
  ['developer', { name: projectRoles.developer.taigaName, permissions: developmentPermissions }],
  ['project-lead', {
    name: projectRoles['project-lead'].taigaName,
    permissions: [...developmentPermissions, 'add_milestone', 'modify_milestone', 'add_task', 'add_issue'],
  }],
]);
const pendingRoles = new Map();

export class WorkError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function field(value, max) {
  return typeof value === 'string' && value.trim().length <= max ? value.trim() : '';
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function errorMessage(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (typeof payload._error_message === 'string') return payload._error_message;
  return Object.values(payload).flat(Infinity).find((value) => typeof value === 'string') || '';
}

async function data(call, path, options) {
  const result = await call(path, options);
  if (result.status >= 500) throw new WorkError(502, 'Taiga is unavailable. Try again shortly.');
  const payload = await result.json();
  if (!result.ok) throw new WorkError(result.status, errorMessage(payload) || 'Taiga could not complete that request.');
  return { payload, next: result.headers.get('x-pagination-next') };
}

export async function listTaiga(call, path, query) {
  const search = new URLSearchParams(query);
  const records = [];
  let page = 1;
  while (true) {
    search.set('page', page);
    const { payload, next } = await data(call, `${path}?${search}`);
    records.push(...payload);
    if (!next) return records;
    const nextPage = Number(new URL(next, 'http://localhost').searchParams.get('page'));
    if (!Number.isSafeInteger(nextPage) || nextPage <= page) throw new WorkError(502, 'Taiga returned an invalid next page.');
    page = nextPage;
  }
}

export async function assignedProject(call, id) {
  const { payload: project } = await data(call, `projects/${id}`);
  if (!project.i_am_member && !project.i_am_owner) throw new WorkError(403, 'You must be assigned to this project.');
  return project;
}

export function managesAssignments(project, user) {
  const role = project.roles?.find((entry) => entry.id === project.members?.find((member) => member.id === user.id)?.role);
  return Boolean((user.can('projects.manageTeam') && project.i_am_admin) || role?.name === teamRoles.get('project-lead').name);
}

export async function createMission(call, user, projectId, body) {
  const subject = field(body?.subject, 500);
  if (!Number.isSafeInteger(projectId) || projectId < 1) {
    throw new WorkError(400, 'Select an assigned project first.');
  }
  if (!subject || !validDate(body?.due_date)) {
    throw new WorkError(400, 'Enter a mission title and a valid due date.');
  }
  if (Object.hasOwn(body, 'project') && body.project !== projectId) {
    throw new WorkError(400, 'The mission must belong to the selected project.');
  }
  const project = await assignedProject(call, projectId);
  if (!project.is_kanban_activated && !project.is_backlog_activated) {
    throw new WorkError(400, 'Enable Kanban or the backlog in Taiga to add missions to this project.');
  }
  if (!project.my_permissions?.some((permission) => ['add_us', 'add_us_to_project'].includes(permission))) {
    throw new WorkError(403, 'Your Taiga role cannot add missions to this project.');
  }
  const { payload } = await data(call, 'userstories', {
    method: 'POST', body: {
      project: projectId, subject, assigned_to: user.id,
      description: field(body.description, 4000), due_date: body.due_date,
    },
  });
  return payload;
}

export async function createProject(call, user, body) {
  if (!user.can('projects.create')) throw new WorkError(403, 'Your role cannot create projects.');
  const name = field(body?.name, 200);
  const description = field(body?.description, 2000);
  if (!name || !description) throw new WorkError(400, 'Enter a project name and description.');
  const { payload } = await data(call, 'projects', {
    method: 'POST', body: {
      name, description, is_private: true,
      is_backlog_activated: true, is_kanban_activated: true,
    },
  });
  return payload;
}

async function ensureRole(call, project, key) {
  const role = teamRoles.get(key);
  const lock = `${project}:${key}`;
  if (!pendingRoles.has(lock)) {
    const pending = (async () => {
      const roles = await listTaiga(call, 'roles', { project });
      const existing = roles.find((entry) => entry.name === role.name);
      if (existing) return existing.id;
      const { payload } = await data(call, 'roles', {
        method: 'POST', body: { project, ...role, computable: false },
      });
      return payload.id;
    })().finally(() => pendingRoles.delete(lock));
    pendingRoles.set(lock, pending);
  }
  return pendingRoles.get(lock);
}

// `target` (POST only) is a person resolved by the role store: { id, name, email }.
// The email is only Taiga's lookup key; nobody types it, and no invitation is sent
// because the account already exists.
export async function manageTeam(call, user, projectId, method, memberId, body, target) {
  if (!user.can('projects.manageTeam')) throw new WorkError(403, 'Only Team Leads and Admins can assign the project team.');
  const project = await assignedProject(call, projectId);
  if (!project.i_am_admin) throw new WorkError(403, 'Taiga project admin access is required to assign the team.');
  const members = await listTaiga(call, 'memberships', { project: projectId });
  if (method === 'GET') return members.map((member) => {
    const email = member.user_email || member.email;
    return {
      id: member.id, userId: member.user, name: member.full_name || email, email, role: member.role_name,
      pending: !member.user, admin: Boolean(member.is_admin || member.is_owner),
    };
  });

  const role = body?.role;
  if (!teamRoles.has(role)) throw new WorkError(400, 'Choose a project role.');
  if (method === 'PATCH') {
    const member = members.find((entry) => entry.id === memberId);
    if (!member) throw new WorkError(404, 'That member does not belong to this project.');
    if (member.is_admin || member.is_owner) throw new WorkError(403, 'Project admins are managed in Taiga.');
    if (member.role_name !== teamRoles.get(role).name) {
      const roleId = await ensureRole(call, projectId, role);
      await data(call, `memberships/${memberId}`, { method: 'PATCH', body: { role: roleId } });
    }
    return { saved: true };
  }

  if (!target?.email) throw new WorkError(400, 'Choose a person to add.');
  if (members.some((entry) => entry.user === target.id)) {
    throw new WorkError(409, `${target.name} is already on the project. Change their role in the list.`);
  }
  const roleId = await ensureRole(call, projectId, role);
  const { payload } = await data(call, 'memberships/bulk_create', {
    method: 'POST', body: { project_id: projectId, bulk_memberships: [{ username: target.email, role_id: roleId }] },
  });
  if (payload[0]?.user !== target.id) {
    // Never leave an email invitation behind on an offline network.
    if (payload[0]?.id) await call(`memberships/${payload[0].id}`, { method: 'DELETE' }).catch(() => {});
    throw new WorkError(409, `Taiga could not match ${target.name}'s account. Ask them to sign in to TaigAYA again.`);
  }
  return { added: target.id };
}
