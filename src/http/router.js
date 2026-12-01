// A tiny route table. Each route module calls `add` with a method, a path
// (string or RegExp, matched against the path after "/api/") and a handler.
export function createRouter() {
  const routes = [];
  return {
    add(method, path, handler) {
      routes.push({ method, path, handler });
    },
    // { handler, params } for the first matching route, or null.
    match(method, path) {
      for (const route of routes) {
        if (route.method !== method) continue;
        if (typeof route.path === 'string') {
          if (route.path === path) return { handler: route.handler, params: [] };
        } else {
          const found = path.match(route.path);
          if (found) return { handler: route.handler, params: found.slice(1) };
        }
      }
      return null;
    },
  };
}
