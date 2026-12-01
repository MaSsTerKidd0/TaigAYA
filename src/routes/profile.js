// My profile: saved theme and avatar.
import { readPreferences, savePreferences } from '../domain/profile-data.js';

export function profileRoutes(router) {
  router.add('GET', 'profile/preferences', (ctx) => readPreferences(ctx.call));
  router.add('PUT', 'profile/preferences', async (ctx) => savePreferences(ctx.call, await ctx.body()));
}
