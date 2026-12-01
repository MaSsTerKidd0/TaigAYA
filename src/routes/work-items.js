// Pass-through reads and status updates for the signed-in user's own Taiga data:
// users/me, the project list, and missions, tasks and issues of one project.
import { WorkError } from '../errors.js';
import { assignedProject, managesAssignments } from '../domain/project-work.js';
import { capabilitiesFor, roleCatalog } from '../domain/access.js';
import { workerIdOf } from '../../shared/worker-id.js';

const kinds = '(userstories|tasks|issues)';

async function forward(ctx, path, query) {
  const result = await ctx.call(`${path}?${query}`);
  if (result.status === 401) throw new WorkError(401);
  if (result.status >= 500) throw new WorkError(502, 'Taiga is unavailable. Try again shortly.');
  const next = result.headers.get('x-pagination-next');
  if (next) {
    const nextPage = new URL(next, ctx.services.config.upstream).searchParams.get('page');
    if (/^[1-9]\d*$/.test(nextPage || '')) ctx.response.setHeader('X-Taiga-Next-Page', nextPage);
  }
  ctx.status = result.status;
  return { ok: result.ok, payload: await result.json() };
}

// The project from ?project=, checked to be one the user is assigned to.
async function selectedProject(ctx) {
  const projectId = Number(ctx.search.get('project'));
  if (!Number.isSafeInteger(projectId) || projectId < 1) throw new WorkError(400, 'Select an assigned project first.');
  return assignedProject(ctx.call, projectId);
}

async function itemInProject(ctx, path, projectId) {
  const result = await ctx.call(path);
  if (result.status === 401) throw new WorkError(401);
  if (!result.ok) throw new WorkError(result.status, 'Could not load this work item.');
  const item = await result.json();
  if (item.project !== projectId) throw new WorkError(403, 'This item belongs to a different project.');
  return item;
}

export function workItemRoutes(router) {
  router.add('GET', 'users/me', async (ctx) => {
    const { roleStore } = ctx.services;
    const user = await ctx.actor();
    const { ok, payload } = await forward(ctx, 'users/me', new URLSearchParams(ctx.search));
    if (!ok) return payload;
    await roleStore.remember(payload);
    return {
      ...payload,
      worker_id: workerIdOf(payload.username),
      app_role: user.role,
      role_label: roleCatalog[user.role].label,
      capabilities: capabilitiesFor(user.role),
      can_create_projects: user.can('projects.create'),
      team: await roleStore.teamFor(ctx.session.id),
    };
  });

  router.add('GET', 'projects', async (ctx) => {
    const query = new URLSearchParams(ctx.search);
    query.set('member', ctx.session.id);
    return (await forward(ctx, 'projects', query)).payload;
  });

  router.add('GET', new RegExp(`^${kinds}$`), async (ctx, kind) => {
    const project = await selectedProject(ctx);
    const query = new URLSearchParams(ctx.search);
    query.set('project', String(project.id));
    return (await forward(ctx, kind, query)).payload;
  });

  router.add('GET', new RegExp(`^${kinds}\\/(\\d+)$`), async (ctx, kind, itemId) => {
    const project = await selectedProject(ctx);
    return itemInProject(ctx, `${kind}/${itemId}`, project.id);
  });

  router.add('PATCH', new RegExp(`^${kinds}\\/(\\d+)$`), async (ctx, kind, itemId) => {
    const project = await selectedProject(ctx);
    const path = `${kind}/${itemId}`;
    await itemInProject(ctx, path, project.id);
    const update = await ctx.body();
    if (!Number.isSafeInteger(update?.status) || !Number.isSafeInteger(update?.version)) {
      throw new WorkError(400, 'A valid status and item version are required.');
    }
    const body = { status: update.status, version: update.version };
    if (Object.hasOwn(update, 'assigned_to')) {
      if (kind !== 'userstories' || !managesAssignments(project, await ctx.actor())) {
        throw new WorkError(403, 'Only the project lead or team lead can reassign a mission.');
      }
      if (update.assigned_to !== null && !project.members?.some((member) => member.id === update.assigned_to && member.is_active)) {
        throw new WorkError(400, 'Choose an active project member.');
      }
      body.assigned_to = update.assigned_to;
    }
    const result = await ctx.call(path, { method: 'PATCH', body });
    if (result.status === 401) throw new WorkError(401);
    if (result.status >= 500) throw new WorkError(502, 'Taiga is unavailable. Try again shortly.');
    ctx.status = result.status;
    return result.json();
  });
}
