const fmt = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
const fmtDateTime = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const WATCHLIST_STORAGE_KEY = 'pnpl_watchlist_v1';
const VIEW_MODE_STORAGE_KEY = 'pnpl_view_mode_v1';
const SORT_MODE_STORAGE_KEY = 'pnpl_sort_mode_v1';
const IMAGE_TONE_CACHE = new Map();

const PAGE_DEFAULT_VIEW = {
  'archive.html': 'compact',
  'live.html': 'full',
  'upcoming.html': 'full',
  'preview.html': 'full',
  'watchlist.html': 'full',
};

function getViewMode(page) {
  const urlParams = new URLSearchParams(window.location.search);
  const urlView = urlParams.get('view');
  if (urlView === 'full' || urlView === 'compact') return urlView;
  try {
    const stored = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (stored === 'full' || stored === 'compact') return stored;
  } catch (_err) { /* noop */ }
  return PAGE_DEFAULT_VIEW[page] || 'full';
}

function setViewMode(mode) {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch (_err) { /* noop */ }
  const params = new URLSearchParams(window.location.search);
  params.set('view', mode);
  const newUrl = `${window.location.pathname}?${params.toString()}`;
  window.history.replaceState({}, '', newUrl);
}

function getSortMode(page) {
  const urlParams = new URLSearchParams(window.location.search);
  const urlSort = urlParams.get('sort');
  if (urlSort) return urlSort;
  try {
    const stored = localStorage.getItem(SORT_MODE_STORAGE_KEY);
    if (stored) return stored;
  } catch (_err) { /* noop */ }
  return 'endDesc';
}

function setSortMode(mode) {
  try {
    localStorage.setItem(SORT_MODE_STORAGE_KEY, mode);
  } catch (_err) { /* noop */ }
  const params = new URLSearchParams(window.location.search);
  params.set('sort', mode);
  const newUrl = `${window.location.pathname}?${params.toString()}`;
  window.history.replaceState({}, '', newUrl);
}
const basePath = (() => {
  if (window.location.hostname.endsWith('github.io')) {
    const first = window.location.pathname.split('/').filter(Boolean)[0];
    return first ? `/${first}` : '';
  }
  return '';
})();

function withBase(path = '') {
  if (/^https?:\/\//i.test(path)) return path;
  const clean = String(path).replace(/^\/+/, '');
  if (!clean) return `${basePath}/`;
  const encoded = clean.split('/').map(encodeURIComponent).join('/');
  return `${basePath}/${encoded}`;
}

function slugify(value = '') {
  return String(value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseDate(value) {
  if (typeof value === 'string') {
    const m = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      const y = Number(m[1]);
      const mo = Number(m[2]) - 1;
      const d = Number(m[3]);
      return new Date(y, mo, d, 12, 0, 0, 0);
    }
  }
  return new Date(value);
}

function parseTimeParts(value) {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return { hours, minutes };
}

function parseProjectDateTime(dateValue, timeValue, fallback = 'midday') {
  if (!hasIsoDate(dateValue)) return new Date(dateValue);
  const m = String(dateValue).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const parts = parseTimeParts(timeValue);
  let hours = 12;
  let minutes = 0;
  if (parts) {
    hours = parts.hours;
    minutes = parts.minutes;
  } else if (fallback === 'start') {
    hours = 0;
    minutes = 0;
  } else if (fallback === 'end') {
    hours = 23;
    minutes = 59;
  }
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hours, minutes, 0, 0);
}

function hasIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function dayDiff(from, to) {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.ceil((to.getTime() - from.getTime()) / msPerDay);
}

function atDayStart(value) {
  const d = new Date(value);
  d.setHours(0, 0, 0, 0);
  return d;
}

function atDayEnd(value) {
  const d = new Date(value);
  d.setHours(23, 59, 59, 999);
  return d;
}

function addHours(value, hours) {
  return new Date(value.getTime() + (hours * 60 * 60 * 1000));
}

function isSameLocalDay(a, b) {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}

// Canonical family list per Martin (2027-01-01): gonzhome, pnpfinder, launchpad,
// pnpdaily, ai-sniffer, pnptools, formatter, extractor, prototyper, tokenmaker,
// dicemaker, boardsplitter — minus this site (launchpad) itself.
const TOOLS_LINKS = [
  ['https://gonzhome.us', 'Gonzhome'],
  ['https://pnpfinder.com', 'PnPFinder'],
  ['https://pnpdaily.gonzhome.us', 'PnP Daily'],
  ['https://ai-sniffer.gonzhome.us', 'AI Game Sniffer'],
  ['https://pnptools.gonzhome.us', 'PnPTools'],
  ['https://formatter.gonzhome.us', 'Card Formatter'],
  ['https://extractor.gonzhome.us', 'Card Extractor'],
  ['https://prototyper.gonzhome.us', 'Card Prototyper'],
  ['https://tokenmaker.gonzhome.us', 'TokenMaker'],
  ['https://dicemaker.gonzhome.us', 'DiceMaker'],
  ['https://boardsplitter.gonzhome.us', 'BoardSplitter']
];

function toolsLinksHtml() {
  return TOOLS_LINKS
    .map(([href, label]) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`)
    .join('');
}

function watchlistNavButton() {
  return `
    <a class="watchlist-nav" href="${withBase('watchlist.html')}" data-watchlist-nav aria-label="Watchlist" title="Watchlist">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>
      <span class="watchlist-count" data-watchlist-count hidden>0</span>
    </a>
  `;
}

function refreshWatchlistNav() {
  const count = readWatchlist().length;
  const label = count === 1 ? 'Watchlist (1 saved)' : `Watchlist (${count} saved)`;
  document.querySelectorAll('a[data-watchlist-nav]').forEach((btn) => {
    const badge = btn.querySelector('[data-watchlist-count]');
    if (badge) {
      // Guarded writes: the header is inside a MutationObserver, and an
      // unconditional textContent/attribute write would queue itself again
      // and spin the main thread forever.
      if (badge.textContent !== String(count)) badge.textContent = String(count);
      if (badge.hidden === (count === 0)) {
        // already correct
      } else {
        badge.hidden = count === 0;
      }
    }
    if (btn.getAttribute('aria-label') !== label) {
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  });
}

function header(active = '') {
  const links = [
    ['', 'Home'],
    ['live.html', 'Live Now'],
    ['upcoming.html', 'Upcoming'],
    ['preview.html', 'Preview'],
    ['blog/', 'Blog'],
    ['archive.html', 'Archive']
  ];

  return `
    <!-- Cloudflare Web Analytics -->
    <script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"15b3fbb1839542c9a2d8c7e4bf6df634"}'></script>
    <!-- End Cloudflare Web Analytics -->
    <a class="skip-link" href="#main">Skip to content</a>
    <header class="site-header">
      <div class="inner">
        <h1 class="brand">
          <a class="brand-link" href="${withBase('')}">
            <img class="brand-logo" src="${withBase('assets/logo.svg')}" alt="PnP Launchpad logo" />
            <span>PnP Launchpad</span>
          </a>
        </h1>
        <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav-panel" aria-label="Open navigation menu">
          <span></span>
          <span></span>
          <span></span>
        </button>
        <div class="nav-panel" id="site-nav-panel">
          <nav class="nav" aria-label="Primary">
            ${links.map(([href, label]) => `<a href="${withBase(href)}"${label === active ? ' aria-current="page"' : ''}>${label}</a>`).join('')}
            <details class="tools-menu">
              <summary>Related Sites</summary>
              <div class="tools-list">
                ${toolsLinksHtml()}
              </div>
            </details>
          </nav>
          ${watchlistNavButton()}
          <button class="theme-toggle" type="button" data-theme-toggle aria-label="Switch color theme" title="Switch color theme">
            <svg class="sun-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>
            <svg class="moon-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>
          </button>
        </div>
        <div class="header-actions">
          <a class="nav-cta" href="${withBase('submit.html')}"${active === 'Submit a Project' ? ' aria-current="page"' : ''}>Submit a Project</a>
        </div>
      </div>
    </header>
  `;
}

function footer() {
  return `
    <footer class="footer">
      <nav class="footer-tools" aria-label="Tools">
        ${toolsLinksHtml()}
      </nav>
      <hr />
      <div class="footer-pnpseeker-credit">
        <img class="footer-pnpseeker-logo" src="${withBase('uploads/pnpseeker_logo.jpg')}" alt="PnPSeeker" />
        <p class="footer-thanks">Thanks to Silvestre Castro and <a href="https://t.me/PnPSeeker" target="_blank" rel="noreferrer noopener">PnPSeeker</a> for additional PnP crowdfunding data.</p>
      </div>
      <p>Copyright 2026 by <a href="mailto:help@pnpfinder.com">Martin Gonzalvez</a>.<br />If you find this site helpful, <a href="https://ko-fi.com/marting" target="_blank" rel="noreferrer noopener">why not buy me a coffee?</a></p>
    </footer>
  `;
}

function personLink(type, name, customSlug) {
  if (!name) return '';
  const slug = customSlug || slugify(name);
  const href = withBase(`${type}.html?slug=${encodeURIComponent(slug)}`);
  return `<a class="person-link" href="${href}" target="_blank" rel="noreferrer noopener">${escapeHtml(name)}</a>`;
}

function projectStatus(p, now = new Date()) {
  const isPreview = Boolean(p.isPreview) || (!hasIsoDate(p.launchDate) && !hasIsoDate(p.endDate));
  if (isPreview) return 'preview';

  // Manual override for campaigns whose funding closed before the 24h grace window would archive them.
  if (p.isArchived) return 'archived';

  const launch = parseProjectDateTime(p.launchDate, p.launchTime, 'start');
  // Keep projects active for an extra 24h after stated end date to avoid timezone cutoffs.
  const end = addHours(parseProjectDateTime(p.endDate, p.endTime, 'end'), 24);
  const hasLatePledge = Boolean(p.isLatePledge || p.hasLatePledge || p.latePledgeUrl);
  const hasPreOrder = Boolean(p.isPreOrder || p.hasPreOrder || p.preOrderUrl);
  if (launch > now) return 'upcoming';
  if (end < now) {
    if (hasLatePledge) return 'late-pledge';
    if (hasPreOrder) return 'pre-order';
    return 'archived';
  }
  if (p.isPromo) return 'promo';
  return 'live';
}

function projectIsJustLaunched(p, now = new Date()) {
  const status = projectStatus(p, now);
  if (!['live', 'promo'].includes(status)) return false;
  if (!hasIsoDate(p.launchDate)) return false;
  return isSameLocalDay(parseProjectDateTime(p.launchDate, p.launchTime, 'start'), now);
}

function projectIsEndingSoon(p, now = new Date()) {
  const status = projectStatus(p, now);
  if (!['live', 'promo'].includes(status)) return false;
  if (!hasIsoDate(p.endDate)) return false;
  const end = parseProjectDateTime(p.endDate, p.endTime, 'end');
  const msLeft = end.getTime() - now.getTime();
  return msLeft >= 0 && msLeft <= (24 * 60 * 60 * 1000);
}

function formatProjectDateLabel(dateValue, timeValue) {
  if (!hasIsoDate(dateValue)) return 'TBA';
  if (parseTimeParts(timeValue)) {
    return fmtDateTime.format(parseProjectDateTime(dateValue, timeValue));
  }
  return fmt.format(parseDate(dateValue));
}

function statusBadge(status, p = null, now = new Date()) {
  const launchBadge = (p && projectIsJustLaunched(p, now))
    ? '<span class="badge just-launched">JUST LAUNCHED</span>'
    : '';
  const endingSoonBadge = (p && projectIsEndingSoon(p, now))
    ? '<span class="badge ending-soon">ENDING SOON</span>'
    : '';
  if (status === 'live') {
    return `${launchBadge}<a class="badge-link" href="${withBase('live.html')}"><span class="badge live-now">LIVE NOW</span></a>${endingSoonBadge}`;
  }
  if (status === 'upcoming') {
    return `<a class="badge-link" href="${withBase('upcoming.html')}"><span class="badge upcoming">Upcoming</span></a>`;
  }
  if (status === 'promo') {
    return `${launchBadge}<span class="badge promo">PROMO</span>`;
  }
  if (status === 'preview') {
    return `<span class="badge preview">PREVIEW</span>`;
  }
  if (status === 'late-pledge') {
    const lpUrl = p?.latePledgeUrl ? String(p.latePledgeUrl) : withBase('archive.html');
    return `<a class="badge-link" href="${escapeHtml(lpUrl)}" target="_blank" rel="noreferrer noopener"><span class="badge late-pledge">LATE PLEDGE</span></a>`;
  }
  if (status === 'pre-order') {
    const poUrl = p?.preOrderUrl ? String(p.preOrderUrl) : withBase('archive.html');
    return `<a class="badge-link" href="${escapeHtml(poUrl)}" target="_blank" rel="noreferrer noopener"><span class="badge pre-order">PRE-ORDER</span></a>`;
  }
  return `<span class="badge archived">Ended</span>`;
}

function countdownChip(status, p, now = new Date()) {
  if (status === 'preview') return '<span class="countdown-chip preview">Dates TBA</span>';
  if (status === 'upcoming' && hasIsoDate(p.launchDate)) {
    const days = dayDiff(now, parseDate(p.launchDate));
    if (days <= 0) return '<span class="countdown-chip upcoming">Launching soon</span>';
    return `<span class="countdown-chip upcoming">Launches in ${days}d</span>`;
  }
  if (['live', 'promo'].includes(status) && hasIsoDate(p.endDate)) {
    const days = dayDiff(now, parseDate(p.endDate));
    if (days < 0) return '<span class="countdown-chip live">Final day</span>';
    if (days === 0) return '<span class="countdown-chip live">Ends today</span>';
    return `<span class="countdown-chip live">Ends in ${days}d</span>`;
  }
  if (status === 'pre-order') return '<span class="countdown-chip ended">Pre-order open</span>';
  return '';
}

function readWatchlist() {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique = [];
    const seen = new Set();
    parsed.forEach((item) => {
      const slug = String(item || '').trim();
      if (!slug || seen.has(slug)) return;
      seen.add(slug);
      unique.push(slug);
    });
    return unique;
  } catch (_err) {
    return [];
  }
}

function writeWatchlist(slugs) {
  try {
    window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(slugs));
  } catch (_err) {
    // no-op when storage is unavailable
  }
}

function getWatchlistSlugs() {
  return readWatchlist();
}

function isWatchlisted(slug) {
  if (!slug) return false;
  return readWatchlist().includes(String(slug));
}

function clearWatchlist() {
  writeWatchlist([]);
}

function toggleWatchlist(slug) {
  const normalized = String(slug || '').trim();
  if (!normalized) return false;
  const slugs = readWatchlist();
  const idx = slugs.indexOf(normalized);
  if (idx >= 0) {
    slugs.splice(idx, 1);
    writeWatchlist(slugs);
    return false;
  }
  slugs.push(normalized);
  writeWatchlist(slugs);
  return true;
}

function watchButton(project, compact = false) {
  const slug = String(project?.slug || '').trim();
  if (!slug) return '';
  const active = isWatchlisted(slug);
  const label = active ? 'Remove from watchlist' : 'Save to watchlist';
  return `
    <button
      type="button"
      class="watch-btn${compact ? ' compact' : ''}${active ? ' active' : ''}"
      data-watch-slug="${slug}"
      data-watch-title="${String(project?.title || '').replace(/"/g, '&quot;')}"
      aria-pressed="${active ? 'true' : 'false'}"
      aria-label="${label}"
      title="${label}"
    >
      <span aria-hidden="true">${active ? '♥' : '♡'}</span>
      <span>${active ? 'Saved' : 'Save'}</span>
    </button>
  `;
}

function applyWatchState(button, active) {
  button.classList.toggle('active', Boolean(active));
  button.setAttribute('aria-pressed', active ? 'true' : 'false');
  const label = active ? 'Remove from watchlist' : 'Save to watchlist';
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
  const symbol = button.querySelector('span[aria-hidden="true"]');
  const text = button.querySelector('span:not([aria-hidden])');
  if (symbol) symbol.textContent = active ? '♥' : '♡';
  if (text) text.textContent = active ? 'Saved' : 'Save';
}

function refreshWatchButtons(slug = '') {
  const slugs = new Set(readWatchlist());
  const selector = slug ? `button[data-watch-slug="${slug}"]` : 'button[data-watch-slug]';
  document.querySelectorAll(selector).forEach((button) => {
    const buttonSlug = String(button.getAttribute('data-watch-slug') || '');
    applyWatchState(button, slugs.has(buttonSlug));
  });
  refreshWatchlistNav();
}

function projectCard(p, options = {}) {
  const compact = Boolean(options.compact);
  const compactView = Boolean(options.compactView);
  const now = new Date();
  const status = projectStatus(p, now);
  const cardUrl = status === 'late-pledge' && p.latePledgeUrl
    ? p.latePledgeUrl
    : (status === 'pre-order' && p.preOrderUrl ? p.preOrderUrl : p.primaryUrl);
  const designerLinks = Array.isArray(p.designerItems) && p.designerItems.length
    ? p.designerItems.map((d) => personLink('designer', d.name, d.slug)).join(', ')
    : (p.designer ? personLink('designer', p.designer, p.designerSlug) : '');
  const dateMeta = status === 'preview'
    ? 'Launch: TBA | End: TBA'
    : `Launch: ${formatProjectDateLabel(p.launchDate, p.launchTime)} | End: ${formatProjectDateLabel(p.endDate, p.endTime)}`;
  return `
    <article class="card card-click${compact ? ' compact' : ''}${compactView ? ' compact-view' : ''}" data-url="${cardUrl}">
      <a class="smart-image-frame" href="${cardUrl}" target="_blank" rel="noreferrer noopener">
        <img src="${escapeHtml(withBase(p.image))}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async" data-smart-fit${p.imagePosition ? ` data-img-pos="${String(p.imagePosition).replace(/"/g, '&quot;')}"` : ''} />
      </a>
      <div class="card-body">
        <div class="card-top-row">
          <div class="card-badges">
            ${statusBadge(status, p, now)}
            ${p.platform ? `<span class="badge platform">${escapeHtml(String(p.platform))}</span>` : ''}
            ${countdownChip(status, p, now)}
          </div>
          ${watchButton(p, compactView)}
        </div>
        <h3><a href="${cardUrl}" target="_blank" rel="noreferrer noopener">${escapeHtml(p.title)}</a></h3>
        ${compactView || !p.summary ? '' : `<p>${escapeHtml(p.summary)}</p>`}
        <p class="meta">${dateMeta}</p>
        ${compactView ? '' : `${status === 'late-pledge' ? '<p class="meta"><strong>Late pledge is available.</strong></p>' : ''}`}
        ${compactView ? '' : `${status === 'pre-order' ? '<p class="meta"><strong>Pre-order is available.</strong></p>' : ''}`}
        ${compactView ? '' : `${status === 'preview' ? '<p class="meta"><strong>Preview listing: dates not announced yet.</strong></p>' : ''}`}
        ${compactView ? '' : `${designerLinks ? `<p class="meta">Designer: ${designerLinks}</p>` : ''}`}
        ${compactView ? '' : `${p.publisher ? `<p class="meta">Publisher: ${personLink('publisher', p.publisher, p.publisherSlug)}</p>` : ''}`}
        <a class="card-link" href="${cardUrl}" target="_blank" rel="noreferrer noopener">${status === 'late-pledge' ? 'Open late pledge' : (status === 'pre-order' ? 'Open pre-order' : 'View project')}</a>
      </div>
    </article>
  `;
}

function emptyState(title, detail) {
  return `
    <div class="empty-state">
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(detail)}</p>
    </div>
  `;
}

function projectTile(p) {
  const now = new Date();
  const status = projectStatus(p, now);
  const tileUrl = status === 'late-pledge' && p.latePledgeUrl
    ? p.latePledgeUrl
    : (status === 'pre-order' && p.preOrderUrl ? p.preOrderUrl : p.primaryUrl);
  return `
    <article class="tile tile-click" data-url="${tileUrl}">
      <a class="tile-image-link smart-image-frame" href="${tileUrl}" target="_blank" rel="noreferrer noopener">
        <img src="${escapeHtml(withBase(p.image))}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async" data-smart-fit${p.imagePosition ? ` data-img-pos="${String(p.imagePosition).replace(/"/g, '&quot;')}"` : ''} />
      </a>
      <div class="tile-body">
        <div class="tile-top-row">
          ${statusBadge(status, p, now)}
          ${watchButton(p, true)}
        </div>
        ${countdownChip(status, p, now)}
        <h4><a href="${tileUrl}" target="_blank" rel="noreferrer noopener">${escapeHtml(p.title)}</a></h4>
      </div>
    </article>
  `;
}

async function loadContent() {
  const res = await fetch(withBase('data/content.json'), { cache: 'no-store' });
  if (!res.ok) throw new Error('Could not load content.json');
  return res.json();
}

function byWeekDesc(a, b) {
  return parseDate(b.weekStart).getTime() - parseDate(a.weekStart).getTime();
}

function byEndAsc(a, b) {
  if (!hasIsoDate(a.endDate) && !hasIsoDate(b.endDate)) return 0;
  if (!hasIsoDate(a.endDate)) return 1;
  if (!hasIsoDate(b.endDate)) return -1;
  return parseDate(a.endDate).getTime() - parseDate(b.endDate).getTime();
}

function byEndDesc(a, b) {
  if (!hasIsoDate(a.endDate) && !hasIsoDate(b.endDate)) return 0;
  if (!hasIsoDate(a.endDate)) return 1;
  if (!hasIsoDate(b.endDate)) return -1;
  return parseDate(b.endDate).getTime() - parseDate(a.endDate).getTime();
}

function byLaunchAsc(a, b) {
  if (!hasIsoDate(a.launchDate) && !hasIsoDate(b.launchDate)) return 0;
  if (!hasIsoDate(a.launchDate)) return 1;
  if (!hasIsoDate(b.launchDate)) return -1;
  return parseDate(a.launchDate).getTime() - parseDate(b.launchDate).getTime();
}

function byTitleAsc(a, b) {
  return String(a.title || '').localeCompare(String(b.title || ''));
}

function byTitleDesc(a, b) {
  return String(b.title || '').localeCompare(String(a.title || ''));
}

function byPlatform(a, b) {
  return String(a.platform || '').localeCompare(String(b.platform || ''));
}

function byStatusCategory(a, b) {
  const statusA = projectStatus(a, new Date());
  const statusB = projectStatus(b, new Date());
  const order = { 'late-pledge': 0, 'pre-order': 1, 'archived': 2, 'promo': 3 };
  const diff = (order[statusA] ?? 99) - (order[statusB] ?? 99);
  if (diff !== 0) return diff;
  return parseDate(b.endDate).getTime() - parseDate(a.endDate).getTime();
}

function byLaunchDesc(a, b) {
  if (!hasIsoDate(a.launchDate) && !hasIsoDate(b.launchDate)) return 0;
  if (!hasIsoDate(a.launchDate)) return 1;
  if (!hasIsoDate(b.launchDate)) return -1;
  return parseDate(b.launchDate).getTime() - parseDate(a.launchDate).getTime();
}

function byArchivePriority(a, b) {
  const rank = (p) => {
    const status = projectStatus(p, new Date());
    if (status === 'late-pledge') return 0;
    if (status === 'pre-order') return 1;
    return 2;
  };
  const rankDiff = rank(a) - rank(b);
  if (rankDiff !== 0) return rankDiff;
  return parseDate(b.endDate).getTime() - parseDate(a.endDate).getTime();
}

// ── Determinism helpers ─────────────────────────────────────────
// The featured carousel used to pick slides with Math.random(), so the home
// page looked different on every load and screenshots/tests were
// unreproducible. A day-keyed seed keeps the selection stable for the day
// while still rotating daily.

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = (t ^ (t >>> 15)) >>> 0;
    t = Math.imul(t, 2654435761);
    t = (t ^ (t >>> 13)) >>> 0;
    t = Math.imul(t, 2246822519);
    return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
  };
}

function seedFromString(value) {
  let h = 2166136261;
  for (const ch of String(value)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function daySeed(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return seedFromString(`pnpl-featured-${y}-${m}-${d}`);
}

function seededShuffle(items, seed) {
  const rand = mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function enrichProjects(data) {
  const designers = data.designers || [];
  const publishers = data.publishers || [];

  const designerByName = new Map(designers.map((d) => [String(d.name || '').toLowerCase(), d]));
  const publisherByName = new Map(publishers.map((p) => [String(p.name || '').toLowerCase(), p]));

  return data.projects.map((project) => {
    const designerNames = Array.isArray(project.designers)
      ? project.designers.map((n) => String(n || '').trim()).filter(Boolean)
      : String(project.designer || '')
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);
    const designerItems = designerNames.map((name) => {
      const match = designerByName.get(String(name).toLowerCase());
      return { name, slug: match?.slug || slugify(name) };
    });
    const d = project.designer ? designerByName.get(String(project.designer).toLowerCase()) : null;
    const p = project.publisher ? publisherByName.get(String(project.publisher).toLowerCase()) : null;
    return {
      ...project,
      designer: project.designer || designerNames.join(', '),
      designerItems,
      designerSlugs: designerItems.map((item) => item.slug),
      designerSlug: designerItems[0]?.slug || d?.slug || (project.designer ? slugify(project.designer) : ''),
      publisherSlug: p?.slug || (project.publisher ? slugify(project.publisher) : '')
    };
  });
}

function initContentLinkBehavior() {
  if (window.__pnplContentBehaviorInitialized) return;
  window.__pnplContentBehaviorInitialized = true;

  document.addEventListener('click', (event) => {
    const watchBtn = event.target.closest('button[data-watch-slug]');
    if (watchBtn) {
      event.preventDefault();
      const slug = String(watchBtn.getAttribute('data-watch-slug') || '');
      toggleWatchlist(slug);
      refreshWatchButtons(slug);
      return;
    }

    const card = event.target.closest('.card.card-click, .tile.tile-click');
    if (!card) return;
    if (event.target.closest('a,button,input,textarea,select,label')) return;
    const url = card.getAttribute('data-url');
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  });

  window.addEventListener('storage', (event) => {
    if (event.key !== WATCHLIST_STORAGE_KEY) return;
    refreshWatchButtons();
  });
}

function initSiteHeader(root = document) {
  const headers = root.querySelectorAll('.site-header');
  headers.forEach((siteHeader) => {
    if (siteHeader.dataset.navReady === '1') return;
    siteHeader.dataset.navReady = '1';

    const toggle = siteHeader.querySelector('.nav-toggle');
    const panel = siteHeader.querySelector('.nav-panel');
    const toolsMenu = siteHeader.querySelector('.tools-menu');
    if (!toggle || !panel) return;

    const closeMenu = () => {
      siteHeader.classList.remove('nav-open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open navigation menu');
      if (toolsMenu) toolsMenu.removeAttribute('open');
    };

    const openMenu = () => {
      siteHeader.classList.add('nav-open');
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', 'Close navigation menu');
    };

    toggle.addEventListener('click', () => {
      if (siteHeader.classList.contains('nav-open')) {
        closeMenu();
      } else {
        openMenu();
      }
    });

    panel.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => closeMenu());
    });

    document.addEventListener('click', (event) => {
      if (!siteHeader.contains(event.target)) closeMenu();
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 980) closeMenu();
    });

    // Header (and its theme toggle) is injected client-side — sync labels.
    updateThemeToggleLabels();
  });
}

function initSiteHeaderObserver() {
  if (window.__pnplHeaderObserverInitialized) return;
  window.__pnplHeaderObserverInitialized = true;

  const rerun = () => {
    initSiteHeader(document);
    refreshWatchlistNav();
  };
  rerun();

  const observer = new MutationObserver(() => rerun());
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
}

function setMainLinksNewTab(root = document) {
  const anchors = root.querySelectorAll('main a');
  anchors.forEach((a) => {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noreferrer noopener');
  });
}

function estimateImageTone(img) {
  const src = img.currentSrc || img.src || '';
  if (src && IMAGE_TONE_CACHE.has(src)) return IMAGE_TONE_CACHE.get(src);
  // Skip cross-origin images — they taint the canvas
  if (img.crossOrigin !== 'anonymous') return '';
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';
    const w = 8;
    const h = 8;
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    let r = 0;
    let g = 0;
    let b = 0;
    const px = w * h;
    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    const tone = `rgb(${Math.round(r / px)}, ${Math.round(g / px)}, ${Math.round(b / px)})`;
    if (src) IMAGE_TONE_CACHE.set(src, tone);
    return tone;
  } catch (_err) {
    return '';
  }
}

function applySmartImageFit(root = document) {
  const images = root.querySelectorAll('img[data-smart-fit]');
  images.forEach((img) => {
    const updateFit = () => {
      if (!img.naturalWidth || !img.naturalHeight) return;
      const frame = img.getBoundingClientRect();
      if (!frame.width || !frame.height) return;

      const frameRatio = frame.width / frame.height;
      const imageRatio = img.naturalWidth / img.naturalHeight;
      // Prefer full-bleed coverage; only fall back to contain for extreme aspect mismatches.
      const ratioDelta = Math.abs(imageRatio - frameRatio) / frameRatio;
      const isCarouselImage = Boolean(img.closest('.carousel-slide'));
      const shouldContain = isCarouselImage ? true : (ratioDelta > 0.72);
      const frameEl = img.closest('.smart-image-frame');
      const preferredPos = String(img.getAttribute('data-img-pos') || '').trim();

      img.style.setProperty('--img-fit', shouldContain ? 'contain' : 'cover');
      img.style.setProperty('--img-pos', shouldContain ? 'center center' : (preferredPos || 'center top'));
      img.classList.toggle('smart-contain', shouldContain);

      if (frameEl) {
        let backdrop = frameEl.querySelector('.smart-image-backdrop');
        if (!backdrop) {
          backdrop = document.createElement('span');
          backdrop.className = 'smart-image-backdrop';
          frameEl.prepend(backdrop);
        }
        if (shouldContain) {
          const url = img.currentSrc || img.src;
          backdrop.style.backgroundImage = `url("${url}")`;
          frameEl.classList.add('has-backdrop');
        } else {
          frameEl.classList.remove('has-backdrop');
        }

        if (isCarouselImage) {
          const tone = estimateImageTone(img);
          frameEl.style.backgroundColor = tone || '#2a2a2a';
        }
      }
    };

    if (img.complete) {
      updateFit();
    } else if (!img.dataset.smartFitBound) {
      img.dataset.smartFitBound = '1';
      img.addEventListener('load', updateFit, { once: true });
      img.addEventListener('error', () => {}, { once: true });
    }
  });
}

function initSmartImageFitObserver() {
  if (window.__pnplSmartFitInitialized) return;
  window.__pnplSmartFitInitialized = true;

  const rerun = () => applySmartImageFit(document);
  rerun();

  const observer = new MutationObserver(() => rerun());
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(rerun, 120);
  });
}

initContentLinkBehavior();
initSmartImageFitObserver();
initSiteHeaderObserver();

const THEME_STORAGE_KEY = 'pnpl_theme_v1';

function storedTheme() {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch (_err) { /* noop */ }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
}

function updateThemeToggleLabels() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  document.querySelectorAll('button[data-theme-toggle]').forEach((btn) => {
    btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  });
}

function initThemeToggle() {
  if (window.__pnplThemeToggleInitialized) return;
  window.__pnplThemeToggleInitialized = true;

  // Safety net — each page's inline head script sets the theme before paint.
  applyTheme(storedTheme());
  updateThemeToggleLabels();

  document.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-theme-toggle]');
    if (!btn) return;
    event.preventDefault();
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch (_err) { /* noop */ }
    updateThemeToggleLabels();
  });
}

initThemeToggle();

window.PNPL = {
  header,
  footer,
  projectStatus,
  projectIsJustLaunched,
  projectIsEndingSoon,
  projectCard,
  projectTile,
  loadContent,
  byWeekDesc,
  byEndAsc,
  byEndDesc,
  byLaunchAsc,
  byLaunchDesc,
  byTitleAsc,
  byTitleDesc,
  byPlatform,
  byStatusCategory,
  byArchivePriority,
  mulberry32,
  seedFromString,
  daySeed,
  seededShuffle,
  parseDate,
  parseProjectDateTime,
  hasIsoDate,
  escapeHtml,
  withBase,
  slugify,
  enrichProjects,
  setMainLinksNewTab,
  applySmartImageFit,
  initSiteHeader,
  initSiteHeaderObserver,
  getWatchlistSlugs,
  clearWatchlist,
  refreshWatchButtons,
  refreshWatchlistNav,
  getViewMode,
  setViewMode,
  getSortMode,
  setSortMode,
  emptyState,

  // ── DOM Utilities ──────────────────────────────────────────────

  /**
   * Wait for an element matching selector to appear in the DOM,
   * then call the callback with the element. Uses MutationObserver.
   * Returns a cleanup function.
   */
  waitFor(selector, callback, options) {
    options = options || {};
    var maxWait = options.timeout || 10000;
    var intervalMs = options.pollInterval || 100;

    var el = document.querySelector(selector);
    if (el) {
      callback(el);
      return function () {};
    }

    var observer = new MutationObserver(function () {
      var found = document.querySelector(selector);
      if (found) {
        observer.disconnect();
        clearTimeout(timer);
        callback(found);
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    var timer = setTimeout(function () {
      observer.disconnect();
      var fallback = document.querySelector(selector);
      if (fallback) {
        callback(fallback);
      } else {
        console.warn('[PNPL waitFor] Timed out waiting for "' + selector + '"');
      }
    }, maxWait);

    return function () {
      observer.disconnect();
      clearTimeout(timer);
    };
  },

  /**
   * Wrap a canvas pixel operation in try/catch, silently handling
   * SecurityError (tainted canvas from cross-origin images).
   */
  safeCanvasOperation(fn, defaultValue) {
    try {
      return fn();
    } catch (err) {
      if (err.name === 'SecurityError' || err.code === 18) {
        return defaultValue;
      }
      throw err;
    }
  }
};
