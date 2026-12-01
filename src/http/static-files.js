// Serves the browser app: public/ at "/", and shared/ at "/shared/".
// The file list is read once at startup, so no request can reach other paths.
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const root = fileURLToPath(new URL('../../', import.meta.url));
const mounts = [['/', 'public'], ['/shared/', 'shared']];

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function buildIndex() {
  const index = new Map();
  for (const [prefix, folder] of mounts) {
    const base = join(root, folder);
    for (const path of walk(base)) {
      const type = types[extname(path)];
      if (!type) continue;
      index.set(prefix + relative(base, path).split(sep).join('/'), { path, type });
    }
  }
  index.set('/', index.get('/index.html'));
  return index;
}

export function createStaticFiles() {
  const index = buildIndex();
  // Returns true when it answered the request.
  return async function serveStatic(request, response, pathname) {
    const file = request.method === 'GET' && index.get(pathname);
    if (!file) return false;
    const contents = await readFile(file.path);
    if (file.type.startsWith('image/')) response.setHeader('Cache-Control', 'public, max-age=86400');
    response.writeHead(200, { 'Content-Type': file.type.startsWith('text/') ? file.type + '; charset=utf-8' : file.type });
    response.end(contents);
    return true;
  };
}
