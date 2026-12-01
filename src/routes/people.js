// People, teams and accounts: My team / People, Users & teams, Add user.
export function peopleRoutes(router) {
  const roles = (ctx) => ctx.services.roleStore;

  router.add('GET', 'people', (ctx) => roles(ctx).directoryFor(ctx.call, ctx.session.id));

  router.add('GET', 'teams', (ctx) => roles(ctx).listTeams());
  router.add('POST', 'teams', async (ctx) => {
    ctx.status = 201;
    return roles(ctx).createTeam(ctx.call, ctx.session.id, await ctx.body());
  });
  router.add('PATCH', /^teams\/([a-z0-9-]{1,60})$/, async (ctx, teamId) =>
    roles(ctx).renameTeam(ctx.call, ctx.session.id, teamId, await ctx.body()));

  router.add('POST', 'users', async (ctx) => {
    ctx.status = 201;
    return roles(ctx).createUser(ctx.call, ctx.services.taiga, ctx.session.id, await ctx.body());
  });

  // Users & teams (Admin): find an account by worker ID or username, then set its role or team.
  router.add('GET', 'admin/users', (ctx) => roles(ctx).lookup(ctx.call, ctx.session.id, ctx.search.get('username')));
  router.add('PUT', /^admin\/users\/([1-9]\d*)\/role$/, async (ctx, userId) =>
    roles(ctx).assign(ctx.call, ctx.session.id, Number(userId), await ctx.body()));
  router.add('PUT', /^admin\/users\/([1-9]\d*)\/team$/, async (ctx, userId) =>
    roles(ctx).assignTeam(ctx.call, ctx.session.id, Number(userId), await ctx.body()));
}
