// Wires the pieces together: config, Taiga client, role store, sessions and routes.
import { createServer } from 'node:http';
import { loadConfig } from './config.js';
import { WorkError } from './errors.js';
import { createTaigaClient } from './taiga/client.js';
import { createRoleStore } from './domain/user-roles.js';
import { can } from './domain/access.js';
import { json, readJson, securityHeaders } from './http/respond.js';
import { createSessions } from './http/sessions.js';
import { createStaticFiles } from './http/static-files.js';
import { createRouter } from './http/router.js';
import { sessionHandler } from './routes/session.js';
import { analyticsRoutes } from './routes/analytics.js';
import { peopleRoutes } from './routes/people.js';
import { profileRoutes } from './routes/profile.js';
import { projectRoutes } from './routes/projects.js';
import { workItemRoutes } from './routes/work-items.js';

export function createApp(config = loadConfig()) {
  const taiga = createTaigaClient(config.upstream);
  const roleStore = createRoleStore(config);
  const services = { config, taiga, roleStore };
  const sessions = createSessions();
  const serveStatic = createStaticFiles();
  const router = createRouter();
  for (const register of [analyticsRoutes, peopleRoutes, profileRoutes, projectRoutes, workItemRoutes]) register(router);

  const localHosts = new Set([`localhost:${config.port}`, `127.0.0.1:${config.port}`]);
  // Browsers always resolve *.localhost to loopback. Each subdomain keeps its own
  // session cookie, so e.g. dev1.localhost and dev2.localhost can be signed in side by side.
  const subdomainHost = new RegExp(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.localhost:${config.port}$`);

  async function handleApi(request, response, path, search) {
    const route = router.match(request.method, path);
    if (!route) return json(response, 404, { message: 'Page not found.' });
    const { id, session } = sessions.read(request);
    if (!session) return json(response, 401, { message: 'Sign in again to continue.' });
    if (session.mustChangePassword) {
      return json(response, 403, { message: 'Choose a new password to continue.', code: 'password_change_required' });
    }
    let actor;
    const ctx = {
      request, response, search, session, services, status: 200,
      call: (resource, options) => taiga(resource, { ...options, token: session.token }),
      body: () => readJson(request),
      // The signed-in user with their TaigAYA role: { id, role, can(capability) }.
      actor: async () => {
        if (!actor) {
          const role = await roleStore.roleFor(session.id);
          actor = { id: session.id, role, can: (capability) => can(role, capability) };
        }
        return actor;
      },
    };
    try {
      const result = await route.handler(ctx, ...route.params);
      if (!response.writableEnded) json(response, ctx.status, result);
    } catch (error) {
      if (!(error instanceof WorkError) || error.status !== 401) throw error;
      sessions.end(response, id);
      json(response, 401, { message: 'Your Taiga session expired. Sign in again to continue.' });
    }
  }

  return createServer(async (request, response) => {
    securityHeaders(response);
    try {
      const { host, origin } = request.headers;
      if (!localHosts.has(host) && !subdomainHost.test(host || '')) {
        return json(response, 400, { message: 'Use the dashboard’s localhost address.' });
      }
      if (request.method !== 'GET' && origin !== `http://${host}`) {
        return json(response, 403, { message: 'This action must come from the dashboard.' });
      }
      const { pathname, searchParams } = new URL(request.url, `http://${host}`);
      if (await serveStatic(request, response, pathname)) return;

      const session = sessionHandler(request.method, pathname);
      if (session) return await session({ request, response, sessions, services, ...sessions.read(request) });
      if (pathname.startsWith('/api/')) return await handleApi(request, response, pathname.slice(5), searchParams);
      return json(response, 404, { message: 'Page not found.' });
    } catch (error) {
      if (error instanceof WorkError) return json(response, error.status, { message: error.message || 'Request failed.' });
      console.error('Dashboard request failed', error.name, error.cause?.code || '', error.message);
      return json(response, 502, { message: 'Could not reach Taiga. Check that the API is running and try again.' });
    }
  });
}
