const GITHUB_REPO_URL = 'https://github.com/bratyxd/brought-games';
const CATALOG_URL = './games.json';

const elements = {
  gpuBadge: document.getElementById('gpu-badge'),
  statCount: document.getElementById('stat-count'),
  statRenderer: document.getElementById('stat-renderer'),
  statUpdated: document.getElementById('stat-updated'),
  searchInput: document.getElementById('search-input'),
  searchClear: document.getElementById('search-clear'),
  sortSelect: document.getElementById('sort-select'),
  resultsSummary: document.getElementById('results-summary'),
  tagBar: document.getElementById('tag-bar'),
  gamesGrid: document.getElementById('games-grid'),
  emptyState: document.getElementById('empty-state'),
  footerMeta: document.getElementById('footer-meta'),
};

const state = {
  catalog: null,
  games: [],
  query: '',
  activeTag: null,
  sort: 'updated',
  loadError: null,
};

function readInitialUrlState() {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('q');
  const tag = params.get('tag');
  const sort = params.get('sort');
  if (q) {
    state.query = q;
    elements.searchInput.value = q;
  }
  if (tag) {
    state.activeTag = tag.toLowerCase();
  }
  if (sort === 'updated' || sort === 'alpha' || sort === 'newest') {
    state.sort = sort;
    elements.sortSelect.value = sort;
  }
  elements.searchClear.hidden = state.query.length === 0;
}

function syncUrlState() {
  const params = new URLSearchParams();
  if (state.query.trim()) {
    params.set('q', state.query.trim());
  }
  if (state.activeTag) {
    params.set('tag', state.activeTag);
  }
  if (state.sort !== 'updated') {
    params.set('sort', state.sort);
  }
  const qs = params.toString();
  const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  window.history.replaceState(null, '', nextUrl);
}

function formatShortDate(iso) {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return '—';
  }
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(parsed));
}

function formatMonogram(title) {
  const words = String(title)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) {
    return 'BG';
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function formatBackendLabel(backend) {
  if (backend === 'webgpu') {
    return 'WebGPU';
  }
  if (backend === 'webgl') {
    return 'WebGL2';
  }
  return String(backend);
}

async function probeBrowserGpu() {
  const badge = elements.gpuBadge;
  const label = badge.querySelector('.gpu-badge__label');

  const setBadge = (variant, text, title, statText) => {
    badge.className = `gpu-badge gpu-badge--${variant}`;
    label.textContent = text;
    badge.title = title;
    if (elements.statRenderer && statText) {
      elements.statRenderer.textContent = statText;
    }
  };

  if (typeof navigator !== 'undefined' && 'gpu' in navigator && navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        let adapterHint = '';
        try {
          const info = adapter.info;
          const parts = [info?.vendor, info?.architecture].filter(
            (v) => typeof v === 'string' && v.trim().length > 0,
          );
          if (parts.length > 0) {
            adapterHint = ` (${parts.join(' · ')})`;
          }
        } catch {
          // Adapter info is optional across browsers.
        }
        setBadge(
          'webgpu',
          'WebGPU Ready',
          `Live browser probe succeeded: WebGPU adapter available${adapterHint}.`,
          'WebGPU Active',
        );
        return;
      }
    } catch {
      // Fall through to WebGL2 check.
    }
  }

  let hasWebGl2 = false;
  try {
    const canvas = document.createElement('canvas');
    hasWebGl2 = Boolean(canvas.getContext('webgl2'));
  } catch {
    hasWebGl2 = false;
  }

  if (hasWebGl2) {
    setBadge(
      'webgl',
      'WebGL2 Fallback',
      'No WebGPU adapter exposed by this browser. Brought games automatically fall back to WebGL2.',
      'WebGL2 Ready',
    );
  } else {
    setBadge(
      'unavailable',
      'No GPU Context',
      'Neither WebGPU nor WebGL2 is available in this browser environment.',
      'Unavailable',
    );
  }
}

function getFilteredGames() {
  const q = state.query.trim().toLowerCase();
  const activeTag = state.activeTag;

  const filtered = state.games.filter((game) => {
    if (activeTag && !(Array.isArray(game.tags) && game.tags.includes(activeTag))) {
      return false;
    }
    if (!q) {
      return true;
    }
    const haystack = [
      game.title,
      game.slug,
      game.description,
      game.controls,
      ...(Array.isArray(game.tags) ? game.tags : []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  return filtered.sort((a, b) => {
    if (state.sort === 'alpha') {
      return String(a.title).localeCompare(String(b.title), 'en', { sensitivity: 'base' });
    }
    if (state.sort === 'newest') {
      const diff = Date.parse(b.addedAt) - Date.parse(a.addedAt);
      return Number.isFinite(diff) && diff !== 0
        ? diff
        : String(a.title).localeCompare(String(b.title), 'en', { sensitivity: 'base' });
    }
    const diff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    return Number.isFinite(diff) && diff !== 0
      ? diff
      : String(a.title).localeCompare(String(b.title), 'en', { sensitivity: 'base' });
  });
}

function renderTagBar() {
  const tagCounts = new Map();
  for (const game of state.games) {
    if (!Array.isArray(game.tags)) {
      continue;
    }
    for (const tag of game.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  elements.tagBar.replaceChildren();
  if (tagCounts.size === 0) {
    return;
  }

  const createTagButton = (label, value, count) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tag-pill';
    btn.setAttribute('aria-pressed', String(state.activeTag === value));

    const textSpan = document.createElement('span');
    textSpan.textContent = label;
    btn.appendChild(textSpan);

    const countSpan = document.createElement('span');
    countSpan.className = 'tag-pill__count';
    countSpan.textContent = String(count);
    btn.appendChild(countSpan);

    btn.addEventListener('click', () => {
      state.activeTag = state.activeTag === value ? null : value;
      syncUrlState();
      render();
    });
    return btn;
  };

  elements.tagBar.appendChild(createTagButton('All', null, state.games.length));

  const sortedTags = Array.from(tagCounts.entries()).sort((a, b) => {
    if (b[1] !== a[1]) {
      return b[1] - a[1];
    }
    return a[0].localeCompare(b[0], 'en');
  });

  for (const [tag, count] of sortedTags) {
    elements.tagBar.appendChild(createTagButton(`#${tag}`, tag, count));
  }
}

function buildCoverPlaceholder(game) {
  const placeholder = document.createElement('div');
  placeholder.className = 'game-card__placeholder';

  const monogram = document.createElement('div');
  monogram.className = 'game-card__placeholder-monogram';
  monogram.textContent = formatMonogram(game.title);

  const caption = document.createElement('span');
  caption.className = 'game-card__placeholder-caption';
  caption.textContent = game.slug;

  placeholder.append(monogram, caption);
  return placeholder;
}

function createPlayIconSvg() {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', 'M3.5 2.4a.8.8 0 0 1 1.2-.68l8.6 5.2a.8.8 0 0 1 0 1.36l-8.6 5.2A.8.8 0 0 1 3.5 12.8V2.4Z');
  svg.appendChild(path);
  return svg;
}

function buildGameCard(game, isFeatured) {
  const card = document.createElement('article');
  card.className = isFeatured ? 'game-card game-card--featured' : 'game-card';

  const playHref = `./${game.playPath}`;
  const sourceHref = `${GITHUB_REPO_URL}/tree/main/${game.sourcePath}`;

  // Media header
  const mediaLink = document.createElement('a');
  mediaLink.className = 'game-card__media';
  mediaLink.href = playHref;
  mediaLink.setAttribute('aria-label', `Play ${game.title}`);

  if (game.cover) {
    const img = document.createElement('img');
    img.className = 'game-card__img';
    img.src = `./${game.cover}`;
    img.alt = `${game.title} gameplay preview`;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => {
      img.replaceWith(buildCoverPlaceholder(game));
    });
    mediaLink.appendChild(img);
  } else {
    mediaLink.appendChild(buildCoverPlaceholder(game));
  }

  // Body
  const body = document.createElement('div');
  body.className = 'game-card__body';

  const metaRow = document.createElement('div');
  metaRow.className = 'game-card__meta-row';

  const backendGroup = document.createElement('div');
  backendGroup.className = 'badge-group';
  const backends = Array.isArray(game.rendererPreference) ? game.rendererPreference : ['webgpu', 'webgl'];
  for (const backend of backends) {
    const chip = document.createElement('span');
    chip.className = `chip chip--${backend === 'webgpu' ? 'webgpu' : 'webgl'}`;
    chip.textContent = formatBackendLabel(backend);
    backendGroup.appendChild(chip);
  }

  const engineChip = document.createElement('span');
  engineChip.className = 'chip chip--engine';
  engineChip.textContent = `Brought v${game.engineVersion}`;

  metaRow.append(backendGroup, engineChip);
  body.appendChild(metaRow);

  const header = document.createElement('div');
  header.className = 'game-card__header';

  const title = document.createElement('h2');
  title.className = 'game-card__title';
  title.textContent = game.title;

  const slugEl = document.createElement('span');
  slugEl.className = 'game-card__slug';
  slugEl.textContent = game.slug;

  header.append(title, slugEl);
  body.appendChild(header);

  if (game.description) {
    const desc = document.createElement('p');
    desc.className = 'game-card__desc';
    desc.textContent = game.description;
    body.appendChild(desc);
  }

  if (game.controls) {
    const controlsBox = document.createElement('div');
    controlsBox.className = 'controls-box';

    const controlsLabel = document.createElement('span');
    controlsLabel.className = 'controls-box__label';
    controlsLabel.textContent = 'Controls';

    const controlsList = document.createElement('div');
    controlsList.className = 'controls-box__list';

    const segments = game.controls
      .split(/\s*[·|]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const seg of segments) {
      const item = document.createElement('span');
      item.className = 'control-item';
      item.textContent = seg;
      controlsList.appendChild(item);
    }

    controlsBox.append(controlsLabel, controlsList);
    body.appendChild(controlsBox);
  }

  if (Array.isArray(game.tags) && game.tags.length > 0) {
    const tagsWrap = document.createElement('div');
    tagsWrap.className = 'card-tags';
    for (const tag of game.tags) {
      const tagBtn = document.createElement('button');
      tagBtn.type = 'button';
      tagBtn.className = 'card-tag';
      tagBtn.textContent = `#${tag}`;
      tagBtn.addEventListener('click', () => {
        state.activeTag = state.activeTag === tag ? null : tag;
        syncUrlState();
        render();
      });
      tagsWrap.appendChild(tagBtn);
    }
    body.appendChild(tagsWrap);
  }

  const footer = document.createElement('div');
  footer.className = 'game-card__footer';

  const actions = document.createElement('div');
  actions.className = 'game-card__actions';

  const playBtn = document.createElement('a');
  playBtn.className = 'btn btn--primary';
  playBtn.href = playHref;
  playBtn.append(createPlayIconSvg(), document.createTextNode('Play'));

  const sourceBtn = document.createElement('a');
  sourceBtn.className = 'btn btn--secondary';
  sourceBtn.href = sourceHref;
  sourceBtn.target = '_blank';
  sourceBtn.rel = 'noopener noreferrer';
  sourceBtn.textContent = 'Source';

  actions.append(playBtn, sourceBtn);

  const dateEl = document.createElement('span');
  dateEl.className = 'game-card__date';
  dateEl.textContent = `Updated ${formatShortDate(game.updatedAt)}`;

  footer.append(actions, dateEl);
  body.appendChild(footer);

  card.append(mediaLink, body);
  return card;
}

function renderEmptyState(kind) {
  elements.gamesGrid.hidden = true;
  elements.emptyState.hidden = false;
  elements.emptyState.replaceChildren();

  const title = document.createElement('h2');
  title.className = 'empty-state__title';

  const text = document.createElement('p');
  text.className = 'empty-state__text';

  if (kind === 'error') {
    title.textContent = 'Could not load games catalog';
    text.textContent = state.loadError || 'Failed to fetch ./games.json.';
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn--primary';
    retryBtn.textContent = 'Retry';
    retryBtn.addEventListener('click', () => {
      void loadCatalog();
    });
    elements.emptyState.append(title, text, retryBtn);
    return;
  }

  if (kind === 'no-matches') {
    title.textContent = 'No games match your filter';
    text.textContent =
      'Try clearing the search query or selecting a different tag to browse the full catalog.';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn--primary';
    resetBtn.textContent = 'Clear Filters';
    resetBtn.addEventListener('click', () => {
      state.query = '';
      state.activeTag = null;
      elements.searchInput.value = '';
      elements.searchClear.hidden = true;
      syncUrlState();
      render();
    });
    elements.emptyState.append(title, text, resetBtn);
    return;
  }

  title.textContent = 'No games published yet';
  text.textContent =
    'Publish your first Brought Engine game into site/games/<slug>/ and update site/games.json with:';
  const code = document.createElement('pre');
  code.className = 'empty-state__code';
  code.textContent = 'pnpm run publish-game -- games/<slug> --build';
  elements.emptyState.append(title, text, code);
}

function render() {
  elements.gamesGrid.setAttribute('aria-busy', 'false');

  if (state.loadError) {
    elements.resultsSummary.textContent = 'Catalog unavailable';
    renderEmptyState('error');
    return;
  }

  renderTagBar();

  const total = state.games.length;
  const filtered = getFilteredGames();

  elements.statCount.textContent = String(total);
  if (state.catalog?.updatedAt) {
    elements.statUpdated.textContent = formatShortDate(state.catalog.updatedAt);
    elements.footerMeta.textContent = `${total} playable game${total === 1 ? '' : 's'} · Catalog updated ${formatShortDate(state.catalog.updatedAt)}`;
  }

  if (total === 0) {
    elements.resultsSummary.textContent = '0 games published';
    renderEmptyState('empty-catalog');
    return;
  }

  const filterNote = state.activeTag ? ` in #${state.activeTag}` : '';
  elements.resultsSummary.textContent =
    filtered.length === total
      ? `${total} game${total === 1 ? '' : 's'} available`
      : `Showing ${filtered.length} of ${total} game${total === 1 ? '' : 's'}${filterNote}`;

  if (filtered.length === 0) {
    renderEmptyState('no-matches');
    return;
  }

  elements.emptyState.hidden = true;
  elements.gamesGrid.hidden = false;

  const isSingleFeatured = filtered.length === 1;
  elements.gamesGrid.classList.toggle('games-grid--single', isSingleFeatured);

  const fragment = document.createDocumentFragment();
  for (const game of filtered) {
    fragment.appendChild(buildGameCard(game, isSingleFeatured));
  }
  elements.gamesGrid.replaceChildren(fragment);
}

async function loadCatalog() {
  state.loadError = null;
  elements.gamesGrid.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch(CATALOG_URL, { cache: 'no-cache' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while loading ${CATALOG_URL}`);
    }
    const data = await response.json();
    if (!data || !Array.isArray(data.games)) {
      throw new Error('Malformed games.json catalog (missing games array).');
    }
    state.catalog = data;
    state.games = data.games;
  } catch (err) {
    state.loadError = err instanceof Error ? err.message : String(err);
    state.games = [];
  }
  render();
}

function wireEvents() {
  elements.searchInput.addEventListener('input', () => {
    state.query = elements.searchInput.value;
    elements.searchClear.hidden = state.query.length === 0;
    syncUrlState();
    render();
  });

  elements.searchClear.addEventListener('click', () => {
    state.query = '';
    elements.searchInput.value = '';
    elements.searchClear.hidden = true;
    syncUrlState();
    render();
    elements.searchInput.focus();
  });

  elements.sortSelect.addEventListener('change', () => {
    state.sort = elements.sortSelect.value;
    syncUrlState();
    render();
  });

  window.addEventListener('keydown', (event) => {
    if (
      event.key === '/' &&
      document.activeElement !== elements.searchInput &&
      !(document.activeElement instanceof HTMLInputElement) &&
      !(document.activeElement instanceof HTMLTextAreaElement) &&
      !(document.activeElement instanceof HTMLSelectElement)
    ) {
      event.preventDefault();
      elements.searchInput.focus();
    } else if (event.key === 'Escape' && document.activeElement === elements.searchInput) {
      if (state.query) {
        state.query = '';
        elements.searchInput.value = '';
        elements.searchClear.hidden = true;
        syncUrlState();
        render();
      } else {
        elements.searchInput.blur();
      }
    }
  });
}

readInitialUrlState();
wireEvents();
void probeBrowserGpu();
void loadCatalog();
