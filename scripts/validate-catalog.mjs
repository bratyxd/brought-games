import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_RENDERERS = new Set(['webgpu', 'webgl']);
const ROOT_ABSOLUTE_FIX =
  'Set "web": { "base": "./", "outDir": "dist-web" } in brought.config.json (using broughtViteConfig() in vite.config.ts) and replace root-absolute URLs (e.g. "/assets/...", "/draco/...") with relative "./..." paths.';

function isValidIsoTimestamp(value) {
  return typeof value === 'string' && value.length >= 10 && !Number.isNaN(Date.parse(value));
}

function isSafeRelativePosixPath(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return false;
  }
  if (value.startsWith('/') || value.includes('\\')) {
    return false;
  }
  const segments = value.split('/');
  return !segments.some((seg) => seg === '..');
}

/**
 * Inspects a built `index.html` string for root-absolute asset URLs (`src="/..."`,
 * `href="/..."`, `poster="/..."`, or CSS `url("/...")`) that would 404 when hosted
 * under a GitHub Pages subpath (`/brought-games/games/<slug>/`).
 *
 * @param {string} html
 * @param {string} displayPath
 * @returns {string[]} List of validation error messages.
 */
export function checkRelativeAssetHtml(html, displayPath) {
  const errors = [];
  // Remove HTML comments and script bodies while keeping opening <script ...> tags intact.
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const tagSurface = withoutComments.replace(
    /(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi,
    '$1$2',
  );

  const attrPattern = /\b(src|href|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const match of tagSurface.matchAll(attrPattern)) {
    const attrName = match[1];
    const url = (match[2] ?? match[3] ?? '').trim();
    if (/^\/(?!\/)/.test(url)) {
      errors.push(
        `${displayPath}: root-absolute attribute ${attrName}="${url}" will 404 under GitHub Pages subpath hosting. ${ROOT_ABSOLUTE_FIX}`,
      );
    }
  }

  const stylePattern = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  for (const styleMatch of withoutComments.matchAll(stylePattern)) {
    const cssBody = styleMatch[1] ?? '';
    const cssUrlPattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi;
    for (const urlMatch of cssBody.matchAll(cssUrlPattern)) {
      const url = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? '').trim();
      if (/^\/(?!\/)/.test(url)) {
        errors.push(
          `${displayPath}: root-absolute CSS url("${url}") will 404 under GitHub Pages subpath hosting. ${ROOT_ABSOLUTE_FIX}`,
        );
      }
    }
  }

  return errors;
}

/**
 * Validates `site/games.json`, `site/.nojekyll`, every listed game's built
 * `index.html` and optional cover asset, and warns about unlisted directories
 * under `site/games/`.
 *
 * @param {string} [repoRoot]
 */
export function validateCatalog(repoRoot) {
  const root =
    repoRoot ??
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const siteDir = path.join(root, 'site');
  const catalogPath = path.join(siteDir, 'games.json');
  const nojekyllPath = path.join(siteDir, '.nojekyll');
  const siteGamesDir = path.join(siteDir, 'games');

  const errors = [];
  const warnings = [];

  if (!existsSync(nojekyllPath)) {
    errors.push('Missing site/.nojekyll (required for GitHub Pages static assets).');
  }

  if (!existsSync(catalogPath)) {
    errors.push('Missing site/games.json.');
    return { ok: false, errors, warnings, gameCount: 0 };
  }

  let catalog;
  try {
    catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  } catch (err) {
    errors.push(
      `site/games.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
    return { ok: false, errors, warnings, gameCount: 0 };
  }

  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    errors.push('site/games.json root must be a JSON object.');
    return { ok: false, errors, warnings, gameCount: 0 };
  }

  if (catalog.version !== 1) {
    errors.push(`site/games.json: "version" must be 1 (got ${JSON.stringify(catalog.version)}).`);
  }

  if (!isValidIsoTimestamp(catalog.updatedAt)) {
    errors.push(
      `site/games.json: "updatedAt" must be a valid ISO-8601 timestamp (got ${JSON.stringify(catalog.updatedAt)}).`,
    );
  }

  if (!Array.isArray(catalog.games)) {
    errors.push('site/games.json: "games" must be an array.');
    return { ok: false, errors, warnings, gameCount: 0 };
  }

  const seenSlugs = new Set();

  for (let i = 0; i < catalog.games.length; i++) {
    const game = catalog.games[i];
    const label = `games[${i}]`;

    if (!game || typeof game !== 'object' || Array.isArray(game)) {
      errors.push(`${label}: entry must be an object.`);
      continue;
    }

    const slug = game.slug;
    if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
      errors.push(
        `${label}: "slug" must be lowercase kebab-case matching ${SLUG_RE} (got ${JSON.stringify(slug)}).`,
      );
      continue;
    }

    if (seenSlugs.has(slug)) {
      errors.push(`${label}: duplicate slug "${slug}".`);
    }
    seenSlugs.add(slug);

    const entryLabel = `games["${slug}"]`;

    if (typeof game.title !== 'string' || game.title.trim().length === 0) {
      errors.push(`${entryLabel}: "title" must be a non-empty string.`);
    }

    if (typeof game.description !== 'string') {
      errors.push(`${entryLabel}: "description" must be a string.`);
    }

    if (!Array.isArray(game.tags)) {
      errors.push(`${entryLabel}: "tags" must be an array of strings.`);
    } else {
      const seenTags = new Set();
      for (const tag of game.tags) {
        if (typeof tag !== 'string' || tag.trim().length === 0) {
          errors.push(`${entryLabel}: every tag must be a non-empty string.`);
        } else if (tag !== tag.toLowerCase()) {
          errors.push(`${entryLabel}: tag "${tag}" must be lowercase.`);
        } else if (seenTags.has(tag)) {
          errors.push(`${entryLabel}: duplicate tag "${tag}".`);
        } else {
          seenTags.add(tag);
        }
      }
    }

    if (typeof game.controls !== 'string') {
      errors.push(`${entryLabel}: "controls" must be a string.`);
    }

    const expectedPlayPath = `games/${slug}/`;
    if (game.playPath !== expectedPlayPath) {
      errors.push(
        `${entryLabel}: "playPath" must be "${expectedPlayPath}" (got ${JSON.stringify(game.playPath)}).`,
      );
    }

    if (!isSafeRelativePosixPath(game.sourcePath)) {
      errors.push(
        `${entryLabel}: "sourcePath" must be a clean relative POSIX path (got ${JSON.stringify(game.sourcePath)}).`,
      );
    }

    if (game.cover !== null) {
      if (
        typeof game.cover !== 'string' ||
        !isSafeRelativePosixPath(game.cover) ||
        !game.cover.startsWith(`games/${slug}/`)
      ) {
        errors.push(
          `${entryLabel}: "cover" must be null or a relative path under "games/${slug}/" (got ${JSON.stringify(game.cover)}).`,
        );
      } else {
        const coverFsPath = path.join(siteDir, ...game.cover.split('/'));
        if (!existsSync(coverFsPath) || !statSync(coverFsPath).isFile()) {
          errors.push(
            `${entryLabel}: cover file does not exist at site/${game.cover}.`,
          );
        }
      }
    }

    if (typeof game.engineVersion !== 'string' || game.engineVersion.trim().length === 0) {
      errors.push(`${entryLabel}: "engineVersion" must be a non-empty string.`);
    }

    if (!Array.isArray(game.rendererPreference) || game.rendererPreference.length === 0) {
      errors.push(`${entryLabel}: "rendererPreference" must be a non-empty array.`);
    } else {
      for (const backend of game.rendererPreference) {
        if (typeof backend !== 'string' || !ALLOWED_RENDERERS.has(backend)) {
          errors.push(
            `${entryLabel}: invalid rendererPreference entry ${JSON.stringify(backend)} (allowed: "webgpu", "webgl").`,
          );
        }
      }
    }

    if (!isValidIsoTimestamp(game.addedAt)) {
      errors.push(`${entryLabel}: "addedAt" must be a valid ISO-8601 timestamp.`);
    }
    if (!isValidIsoTimestamp(game.updatedAt)) {
      errors.push(`${entryLabel}: "updatedAt" must be a valid ISO-8601 timestamp.`);
    }

    // Verify published index.html exists and uses relative paths.
    if (typeof game.playPath === 'string' && isSafeRelativePosixPath(game.playPath)) {
      const indexPath = path.join(siteDir, ...game.playPath.split('/').filter(Boolean), 'index.html');
      if (!existsSync(indexPath) || !statSync(indexPath).isFile()) {
        errors.push(`${entryLabel}: missing published bundle entrypoint site/${game.playPath}index.html.`);
      } else {
        const html = readFileSync(indexPath, 'utf8');
        errors.push(...checkRelativeAssetHtml(html, `site/${game.playPath}index.html`));
      }
    }
  }

  // Warn on orphaned / unlisted directories under site/games/.
  if (existsSync(siteGamesDir)) {
    for (const entry of readdirSync(siteGamesDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !seenSlugs.has(entry.name)) {
        warnings.push(
          `Orphaned directory site/games/${entry.name}/ is not listed in site/games.json.`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    gameCount: catalog.games.length,
  };
}

function isMainModule() {
  if (!process.argv[1]) {
    return false;
  }
  return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
}

if (isMainModule()) {
  const result = validateCatalog();
  for (const warning of result.warnings) {
    console.warn(`[validate] WARN: ${warning}`);
  }
  if (!result.ok) {
    for (const error of result.errors) {
      console.error(`[validate] ERROR: ${error}`);
    }
    console.error(
      `[validate] Failed with ${result.errors.length} error(s) and ${result.warnings.length} warning(s).`,
    );
    process.exit(1);
  }
  console.log(
    `[validate] OK — ${result.gameCount} game(s) verified in site/games.json (${result.warnings.length} warning(s)).`,
  );
}
