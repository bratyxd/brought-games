import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_DIR = path.join(REPO_ROOT, 'site');
const SUBPATH_PREFIX = '/brought-games';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.fnt': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function parsePreviewArgs(argv) {
  let host = '127.0.0.1';
  let port = 4173;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--host' && argv[i + 1]) {
      host = argv[++i];
    } else if (argv[i] === '--port' && argv[i + 1]) {
      port = Number.parseInt(argv[++i], 10) || 4173;
    }
  }
  return { host, port };
}

function resolveSafeFile(urlPathname) {
  let cleanPath = decodeURIComponent(urlPathname);
  if (cleanPath === SUBPATH_PREFIX) {
    return { redirect: `${SUBPATH_PREFIX}/` };
  }
  if (cleanPath.startsWith(`${SUBPATH_PREFIX}/`)) {
    cleanPath = cleanPath.slice(SUBPATH_PREFIX.length);
  }

  const normalized = path.posix.normalize(cleanPath);
  if (normalized.includes('..')) {
    return { status: 403 };
  }

  const relSegments = normalized.replace(/^\/+/, '').split('/').filter(Boolean);
  let target = path.join(SITE_DIR, ...relSegments);

  if (existsSync(target) && statSync(target).isDirectory()) {
    if (!urlPathname.endsWith('/')) {
      return { redirect: `${urlPathname}/` };
    }
    target = path.join(target, 'index.html');
  }

  if (!existsSync(target) || !statSync(target).isFile()) {
    return { status: 404 };
  }

  return { filePath: target };
}

const { host, port } = parsePreviewArgs(process.argv.slice(2));

const server = http.createServer((req, res) => {
  const rawUrl = req.url ?? '/';
  const parsed = new URL(rawUrl, `http://${host}:${port}`);
  const resolved = resolveSafeFile(parsed.pathname);

  if (resolved.redirect) {
    res.writeHead(302, { Location: `${resolved.redirect}${parsed.search}` });
    res.end();
    return;
  }

  if (resolved.status) {
    res.writeHead(resolved.status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(resolved.status === 404 ? 'Not Found' : 'Forbidden');
    return;
  }

  const ext = path.extname(resolved.filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
  });
  createReadStream(resolved.filePath).pipe(res);
});

server.listen(port, host, () => {
  console.log(`[preview] Serving site/ at:`);
  console.log(`  Root:    http://${host}:${port}/`);
  console.log(`  Subpath: http://${host}:${port}${SUBPATH_PREFIX}/ (mirrors GitHub Pages)`);
});
