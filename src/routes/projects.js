// Projects: details, creation, missions, activity and project members.
import {
  assignedProject, createMission, createProject, manageTeam, managesAssignments,
} from '../domain/project-work.js';
import { projectActivity } from '../domain/profile-data.js';

const project = (pattern = '') => new RegExp(`^projects\\/([1-9]\\d*)${pattern}$`);

export function projectRoutes(router) {
  router.add('POST', 'projects', async (ctx) => {
    ctx.status = 201;
    return createProject(ctx.call, await ctx.actor(), await ctx.body());
  });

  router.add('GET', project(), async (ctx, id) => {
    const user = await ctx.actor();
    const details = await assignedProject(ctx.call, Number(id));
    details.can_manage_team = user.can('projects.manageTeam') && details.i_am_admin;
    details.can_assign_missions = managesAssignments(details, user);
    return details;
  });

  router.add('POST', project('\\/missions'), async (ctx, id) => {
    ctx.status = 201;
    return createMission(ctx.call, await ctx.actor(), Number(id), await ctx.body());
  });

  router.add('GET', project('\\/activity'), (ctx, id) => projectActivity(ctx.call, Number(id)));

  // Read-only roster for every project member.
  router.add('GET', project('\\/members'), async (ctx, id) => {
    const { roleStore } = ctx.services;
    const details = await assignedProject(ctx.call, Number(id));
    return Promise.all((details.members || []).filter((member) => member.is_active).map(async (member) => ({
      id: member.id, name: member.full_name_display || member.full_name || member.username,
      username: member.username, role: member.role_name, team: await roleStore.teamFor(member.id),
    })));
  });

  // Project members, for Team Leads and Admins who administer the project.
  router.add('GET', project('\\/team'), async (ctx, id) => {
    const { roleStore } = ctx.services;
    const members = await manageTeam(ctx.call, await ctx.actor(), Number(id), 'GET');
    return Promise.all(members.map(async ({ email, ...member }) => ({
      ...member, name: member.name === email ? 'Invitation' : member.name, team: await roleStore.teamFor(member.userId),
    })));
  });

  router.add('POST', project('\\/team'), async (ctx, id) => {
    const body = await ctx.body();
    const target = await ctx.services.roleStore.memberTarget(ctx.call, ctx.session.id, Number(body?.userId));
    return manageTeam(ctx.call, await ctx.actor(), Number(id), 'POST', undefined, body, target);
  });

  router.add('PATCH', project('\\/team\\/([1-9]\\d*)'), async (ctx, id, memberId) =>
    manageTeam(ctx.call, await ctx.actor(), Number(id), 'PATCH', Number(memberId), await ctx.body()));

  // People the actor may add to the project.
  router.add('GET', project('\\/candidates'), async (ctx, id) => {
    // Make sure the actor administers this project before listing people.
    await manageTeam(ctx.call, await ctx.actor(), Number(id), 'GET');
    return ctx.services.roleStore.memberCandidates(ctx.call, ctx.session.id);
  });
}
