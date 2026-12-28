import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRelativeAssetHtml, validateCatalog } from './validate-catalog.mjs';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AUTO_COVER_CANDIDATES = [
  'cover.png',
  'cover.webp',
  'cover.jpg',
  'cover.jpeg',
  'thumbnail.png',
  'thumbnail.webp',
  'thumbnail.jpg',
  'thumbnail.jpeg',
  'public/cover.png',
  'public/cover.webp',
  'public/cover.jpg',
  'public/thumbnail.png',
  'public/thumbnail.webp',
  'public/thumbnail.jpg',
];

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_DIR = path.join(REPO_ROOT, 'site');
const CATALOG_PATH = path.join(SITE_DIR, 'games.json');
const PAGES_BASE_URL = 'https://bratyxd.github.io/brought-games';

function printUsage() {
  console.log(`Usage:
  node scripts/publish-game.mjs <game-dir> [options]

Options:
  --build                Run "pnpm exec brought build" inside <game-dir> before publishing
  --slug <slug>          Override kebab-case slug (defaults to game-meta.json.slug or folder name)
  --title <title>        Override display title
  --description <text>   Override player-facing description
  --tags <a,b,c>         Comma-separated lowercase tags
  --controls <text>      Human-readable controls summary
  --cover <path>         Cover image path (PNG/WebP/JPG); copied to site/games/<slug>/cover.<ext>
  --no-cover             Omit cover image (sets cover: null)
  --dist <dir>           Override built web output dir (defaults to brought.config.json web.outDir or "dist-web")
  -h, --help             Show this help message

Examples:
  node scripts/publish-game.mjs games/brought-demo --build
  pnpm run publish-game -- games/my-game --build --tags "3d,arcade,webgpu" --controls "WASD Move · Mouse Aim"
`);
}

function parseArgs(rawArgs) {
  const args = rawArgs.filter((arg, index) => !(arg === '--' && index === 0));
  const flags = {
    gameDir: null,
    build: false,
    slug: undefined,
    title: undefined,
    description: undefined,
    tags: undefined,
    controls: undefined,
    cover: undefined,
    noCover: false,
    dist: undefined,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
    } else if (arg === '--build') {
      flags.build = true;
    } else if (arg === '--no-cover') {
      flags.noCover = true;
    } else if (
      arg === '--slug' ||
      arg === '--title' ||
      arg === '--description' ||
      arg === '--tags' ||
      arg === '--controls' ||
      arg === '--cover' ||
      arg === '--dist'
    ) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      const key = arg.slice(2);
      flags[key] = value;
      i++;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!flags.gameDir) {
      flags.gameDir = arg;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  return flags;
}

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(
      `Failed to parse JSON at ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function toTitleCase(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function normalizeTags(input) {
  if (!input) {
    return [];
  }
  const rawList = Array.isArray(input) ? input : String(input).split(',');
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const normalized = String(item).trim().toLowerCase();
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

function resolveEngineVersion(gameDir, pkgJson) {
  const installedBroughtPkg = readJsonIfExists(
    path.join(gameDir, 'node_modules', 'brought', 'package.json'),
  );
  if (typeof installedBroughtPkg?.version === 'string' && installedBroughtPkg.version.trim()) {
    return installedBroughtPkg.version.trim();
  }

  const depSpec = pkgJson?.dependencies?.brought ?? pkgJson?.devDependencies?.brought;
  if (typeof depSpec === 'string' && depSpec.startsWith('file:')) {
    const linkedPath = path.resolve(gameDir, depSpec.slice('file:'.length), 'package.json');
    const linkedPkg = readJsonIfExists(linkedPath);
    if (typeof linkedPkg?.version === 'string' && linkedPkg.version.trim()) {
      return linkedPkg.version.trim();
    }
  }

  if (typeof depSpec === 'string' && depSpec.trim().length > 0) {
    return depSpec.replace(/^[\^~]/, '').trim();
  }

  return '0.1.0';
}

function resolveCoverFile(gameDir, flags, gameMeta) {
  if (flags.noCover) {
    return null;
  }

  if (flags.cover !== undefined) {
    const fromCwd = path.resolve(process.cwd(), flags.cover);
    const fromGame = path.resolve(gameDir, flags.cover);
    const chosen = existsSync(fromCwd) ? fromCwd : existsSync(fromGame) ? fromGame : null;
    if (!chosen || !statSync(chosen).isFile()) {
      throw new Error(`Cover image not found: ${flags.cover}`);
    }
    return chosen;
  }

  if (typeof gameMeta?.cover === 'string' && gameMeta.cover.trim().length > 0) {
    const metaCover = path.resolve(gameDir, gameMeta.cover.trim());
    if (!existsSync(metaCover) || !statSync(metaCover).isFile()) {
      throw new Error(
        `game-meta.json specifies cover "${gameMeta.cover}", but file was not found at ${metaCover}`,
      );
    }
    return metaCover;
  }

  for (const rel of AUTO_COVER_CANDIDATES) {
    const candidate = path.join(gameDir, ...rel.split('/'));
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }

  return null;
}

function runBroughtBuild(gameDir) {
  console.log(`[publish] Running "pnpm exec brought build" in ${gameDir}...`);
  const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  const result = spawnSync(pnpmCmd, ['exec', 'brought', 'build'], {
    cwd: gameDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) {
    throw new Error(`Failed to spawn pnpm: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`"pnpm exec brought build" exited with code ${result.status}`);
  }
}

function toPosixRelative(fromDir, toDir) {
  return path.relative(fromDir, toDir).split(path.sep).join('/');
}

function main() {
  const flags = parseArgs(process.argv.slice(2));
  if (flags.help) {
    printUsage();
    process.exit(0);
  }
  if (!flags.gameDir) {
    printUsage();
    throw new Error('Missing required <game-dir> argument.');
  }

  let gameDir = path.resolve(process.cwd(), flags.gameDir);
  if (!existsSync(gameDir)) {
    const repoCandidate = path.resolve(REPO_ROOT, flags.gameDir);
    if (existsSync(repoCandidate)) {
      gameDir = repoCandidate;
    }
  }
  if (!existsSync(gameDir) || !statSync(gameDir).isDirectory()) {
    throw new Error(`Game directory not found: ${flags.gameDir}`);
  }

  const broughtConfig = readJsonIfExists(path.join(gameDir, 'brought.config.json'));
  const pkgJson = readJsonIfExists(path.join(gameDir, 'package.json'));
  const gameMeta = readJsonIfExists(path.join(gameDir, 'game-meta.json'));

  const configuredBase = broughtConfig?.web?.base;
  if (typeof configuredBase === 'string' && /^\/(?!\/)/.test(configuredBase.trim())) {
    throw new Error(
      `brought.config.json sets web.base to "${configuredBase}". For GitHub Pages subpath hosting, set "web": { "base": "./", "outDir": "dist-web" } and rebuild.`,
    );
  }

  if (flags.build) {
    runBroughtBuild(gameDir);
  }

  const distDirName =
    flags.dist ??
    (typeof broughtConfig?.web?.outDir === 'string' && broughtConfig.web.outDir.trim()
      ? broughtConfig.web.outDir.trim()
      : 'dist-web');
  const distDir = path.isAbsolute(distDirName)
    ? distDirName
    : path.resolve(gameDir, distDirName);
  const distIndexPath = path.join(distDir, 'index.html');

  if (!existsSync(distIndexPath) || !statSync(distIndexPath).isFile()) {
    throw new Error(
      `Built web bundle not found at ${distIndexPath}. Build the game first ("pnpm run build" inside ${flags.gameDir}) or pass --build.`,
    );
  }

  const builtHtml = readFileSync(distIndexPath, 'utf8');
  const htmlErrors = checkRelativeAssetHtml(builtHtml, distIndexPath);
  if (htmlErrors.length > 0) {
    throw new Error(htmlErrors.join('\n'));
  }

  const slug = String(flags.slug ?? gameMeta?.slug ?? path.basename(gameDir))
    .trim()
    .toLowerCase();
  if (!SLUG_RE.test(slug)) {
    throw new Error(
      `Invalid game slug "${slug}". Use lowercase kebab-case matching ${SLUG_RE} (or pass --slug <slug>).`,
    );
  }

  const title = String(
    flags.title ??
      gameMeta?.title ??
      broughtConfig?.name ??
      pkgJson?.name ??
      toTitleCase(slug),
  ).trim();

  const description = String(
    flags.description ??
      gameMeta?.description ??
      pkgJson?.description ??
      '',
  ).trim();

  const tags = normalizeTags(flags.tags ?? gameMeta?.tags ?? []);
  const controls = String(flags.controls ?? gameMeta?.controls ?? '').trim();

  const rawRendererPref = Array.isArray(broughtConfig?.renderer?.preference)
    ? broughtConfig.renderer.preference.filter((p) => p === 'webgpu' || p === 'webgl')
    : [];
  const rendererPreference =
    rawRendererPref.length > 0 ? Array.from(new Set(rawRendererPref)) : ['webgpu', 'webgl'];

  const engineVersion = resolveEngineVersion(gameDir, pkgJson);

  const relFromRepo = toPosixRelative(REPO_ROOT, gameDir);
  const sourcePath =
    relFromRepo && !relFromRepo.startsWith('..') && !path.isAbsolute(relFromRepo)
      ? relFromRepo
      : `games/${slug}`;

  const coverSource = resolveCoverFile(gameDir, flags, gameMeta);

  // Sync dist-web/ -> site/games/<slug>/
  const targetDir = path.join(SITE_DIR, 'games', slug);
  mkdirSync(path.join(SITE_DIR, 'games'), { recursive: true });
  rmSync(targetDir, { recursive: true, force: true });
  cpSync(distDir, targetDir, { recursive: true });

  let coverRelPath = null;
  if (coverSource) {
    const rawExt = path.extname(coverSource).toLowerCase();
    const ext = rawExt === '.jpeg' ? '.jpg' : rawExt || '.png';
    const destCover = path.join(targetDir, `cover${ext}`);
    copyFileSync(coverSource, destCover);
    coverRelPath = `games/${slug}/cover${ext}`;
  }

  // Ensure site/.nojekyll exists
  const nojekyllPath = path.join(SITE_DIR, '.nojekyll');
  if (!existsSync(nojekyllPath)) {
    writeFileSync(nojekyllPath, '', 'utf8');
  }

  // Upsert entry in site/games.json
  const nowIso = new Date().toISOString();
  const existingCatalog = readJsonIfExists(CATALOG_PATH) ?? {
    version: 1,
    updatedAt: nowIso,
    games: [],
  };
  const existingGames = Array.isArray(existingCatalog.games) ? existingCatalog.games : [];
  const existingEntry = existingGames.find((g) => g?.slug === slug);

  const newEntry = {
    slug,
    title,
    description,
    tags,
    controls,
    playPath: `games/${slug}/`,
    sourcePath,
    cover: coverRelPath,
    engineVersion,
    rendererPreference,
    addedAt:
      typeof existingEntry?.addedAt === 'string' && !Number.isNaN(Date.parse(existingEntry.addedAt))
        ? existingEntry.addedAt
        : nowIso,
    updatedAt: nowIso,
  };

  const nextGames = [
    ...existingGames.filter((g) => g?.slug !== slug),
    newEntry,
  ].sort((a, b) => {
    const timeDiff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (Number.isFinite(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    return String(a.title).localeCompare(String(b.title), 'en', { sensitivity: 'base' });
  });

  const nextCatalog = {
    version: 1,
    updatedAt: nowIso,
    games: nextGames,
  };

  writeFileSync(CATALOG_PATH, `${JSON.stringify(nextCatalog, null, 2)}\n`, 'utf8');

  // Run catalog validator automatically.
  const validation = validateCatalog(REPO_ROOT);
  for (const warning of validation.warnings) {
    console.warn(`[publish] WARN: ${warning}`);
  }
  if (!validation.ok) {
    for (const err of validation.errors) {
      console.error(`[publish] VALIDATION ERROR: ${err}`);
    }
    process.exit(1);
  }

  console.log(`[publish] Published "${title}" (${slug}) to site/games/${slug}/`);
  if (coverRelPath) {
    console.log(`[publish] Cover copied to site/${coverRelPath}`);
  }
  console.log(`[publish] Catalog updated: site/games.json (${validation.gameCount} game(s))`);
  console.log(`[publish] Local preview: pnpm run preview -> http://127.0.0.1:4173/brought-games/games/${slug}/`);
  console.log(`[publish] Live URL (after push): ${PAGES_BASE_URL}/games/${slug}/`);
}

try {
  main();
} catch (err) {
  console.error(`[publish] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
