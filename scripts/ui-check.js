#!/usr/bin/env node
/**
 * ui-check.js — Static checks for the shared design system + dark mode
 * (UI improvement plan stages 1–2, docs/ui-improvement-plan.md).
 *
 * Usage: node scripts/ui-check.js
 * Exit 0 = all checks pass, 1 = failures.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const reads = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
};

// ── CSS helpers ──────────────────────────────────────────────────

// Extract the body of every block whose selector matches `selectorRe`.
function extractAllBlocks(css, selectorRe) {
  const blocks = [];
  let from = 0;
  while (from < css.length) {
    const start = css.slice(from).search(selectorRe);
    if (start === -1) break;
    const open = css.indexOf('{', from + start);
    if (open === -1) break;
    let depth = 0;
    let i = open;
    for (; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
    blocks.push(css.slice(open + 1, i));
    from = i + 1;
  }
  return blocks;
}

// Extract the body of the first top-level block whose selector line matches `selectorRe`.
function extractBlock(css, selectorRe) {
  const start = css.search(selectorRe);
  if (start === -1) return null;
  const open = css.indexOf('{', start);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  return null;
}

// ── 1. styles.css: theme blocks ─────────────────────────────────

const css = reads('assets/styles.css');

const lightBlock = extractBlock(css, /^:root,\s*html\[data-theme="light"\]\s*\{/m) || extractBlock(css, /^:root\s*\{/m);
const darkBlock = extractBlock(css, /html\[data-theme="dark"\]\s*\{/);

check('CSS: light theme token block present', Boolean(lightBlock));
check('CSS: dark theme token block present', Boolean(darkBlock));
check('CSS: color-scheme declared for light', /color-scheme:\s*light/.test(css));
check('CSS: color-scheme declared for dark', /color-scheme:\s*dark/.test(css));

const coreTokens = [
  '--bg', '--bg-deep', '--surface', '--surface-solid', '--surface-strong', '--surface-muted',
  '--control-bg', '--ink', '--text-secondary', '--muted', '--panel-border', '--border-strong',
  '--accent', '--accent-solid', '--accent-solid-hover', '--accent-soft', '--header-bg',
  '--shadow-card', '--shadow-control', '--focus',
];
const sharedTokens = ['--radius-xl', '--radius-lg', '--radius-md', '--radius-sm', '--font', '--mono'];
for (const token of sharedTokens) {
  const re = new RegExp(`${token}\\s*:`);
  check(`CSS: shared token ${token} defined in light block`, lightBlock ? re.test(lightBlock) : false);
}
const statusTokens = [
  '--upcoming-bg', '--promo-bg', '--preview-bg', '--late-bg', '--preorder-bg',
  '--archived-bg', '--launched-bg', '--soon-bg', '--livechip-bg', '--upchip-bg',
  '--prevchip-bg', '--endchip-bg', '--success-bg', '--error-bg', '--watch-bg',
  '--alert-bg',
];
for (const token of [...coreTokens, ...statusTokens]) {
  const re = new RegExp(`${token}\\s*:`);
  const inLight = lightBlock ? re.test(lightBlock) : false;
  const inDark = darkBlock ? re.test(darkBlock) : false;
  check(`CSS: ${token} defined in light + dark themes`, inLight && inDark);
}

const darkBg = darkBlock ? (darkBlock.match(/--bg:\s*([^;]+);/) || [])[1] : '';
const lightBg = lightBlock ? (lightBlock.match(/--bg:\s*([^;]+);/) || [])[1] : '';
check('CSS: dark --bg differs from light --bg', darkBg && lightBg && darkBg.trim() !== lightBg.trim());

// ── 2. styles.css: family values in, old cardstock values out ───

const familyValues = ['#f4f7fb', '#2456b8', '#090b10', '#8fb0ef', '0 10px 28px rgba(15, 23, 42'];
for (const value of familyValues) {
  check(`CSS: family value present (${value})`, css.includes(value));
}

const legacyValues = [
  ['#dfd2b2', 'hard offset shadow color'],
  ['#f0ecd9', 'cardstock bg'],
  ['#fff8e8', 'cardstock panel'],
  ['#ccb98f', 'cardstock line'],
  ['#c1440e', 'orange accent'],
  ['#f5efdd', 'cardstock gradient'],
  ['#1f5b72', 'old accent-2'],
  ['#8f3209', 'old hover orange'],
  ['#f0e7ce', 'old hover cream'],
  ['193, 68, 14', 'orange rgba hover'],
  ['#7357ff', 'pre-standard violet accent-2'],
  ['#9886ff', 'pre-standard dark violet accent-2'],
  ['#1769ff', 'pre-standard accent blue'],
  ['#6592ff', 'pre-standard dark accent blue'],
  ['Baloo 2', 'Baloo font'],
  ['Source Sans 3', 'Source Sans font'],
  ['Trebuchet MS', 'Trebuchet fallback'],
];
for (const [value, label] of legacyValues) {
  check(`CSS: no legacy ${label}`, !css.includes(value));
}

check('CSS: no render-blocking Google Fonts @import', !/@import\s+url\(['"]https:\/\/fonts\.googleapis\.com/.test(css));
check('CSS: system font stack on body (--font token)', /body\s*{[^}]*font-family:\s*(var\(--font\)|system-ui)/.test(css));

// ── Design standard §4: typography pass ─────────────────────────────
check('CSS: --font + --mono tokens defined', /--font:\s*-apple-system/.test(css) && /--mono:\s*ui-monospace/.test(css));
check('CSS: headings use text-wrap: balance', /h1,\s*h2,\s*h3,\s*h4[^{]*{[^}]*text-wrap:\s*balance/.test(css));
check('CSS: status badges use mono + tabular numerals', /\.badge\s*{[^}]*font-family:\s*var\(--mono\)[^}]*font-variant-numeric:\s*tabular-nums/.test(css));
check('CSS: countdown chips use mono + tabular numerals', /\.countdown-chip\s*{[^}]*font-family:\s*var\(--mono\)[^}]*font-variant-numeric:\s*tabular-nums/.test(css));
check('CSS: no banned sub-1.1 line-heights', !/line-height:\s*(0?\.\d+|1|1\.0)\s*;/.test(css.replace(/line-height:\s*1\.1/g, '')));
check('JS: search placeholder uses … not ...', reads('assets/search.js').includes('publishers…') && !/publishers\.\.\"/.test(reads('assets/search.js')));

const openBraces = (css.match(/{/g) || []).length;
const closeBraces = (css.match(/}/g) || []).length;
check('CSS: braces balanced', openBraces === closeBraces, `${openBraces} open / ${closeBraces} close`);

check('CSS: theme toggle styles present', /\.theme-toggle\s*\{/.test(css));
check('CSS: sun/moon icon swap for dark theme', /html\[data-theme="dark"\]\s*\.theme-toggle\s*\.sun-icon\s*{[^}]*display:\s*none/.test(css) && /html\[data-theme="dark"\]\s*\.theme-toggle\s*\.moon-icon\s*{[^}]*display:\s*block/.test(css));

// ── 3. HTML pages: no-FOUC bootstrap before stylesheet ─────────

const pages = [
  'index.html', 'live.html', 'upcoming.html', 'preview.html', 'archive.html',
  'watchlist.html', 'submit.html', 'designer.html', 'publisher.html', 'blog/index.html',
];

for (const page of pages) {
  const html = reads(page);
  const scriptIdx = html.indexOf('pnpl_theme_v1');
  const cssIdx = html.search(/<link rel="stylesheet" href="[^"]*styles\.css[^"]*"/);
  check(`HTML ${page}: theme bootstrap present`, scriptIdx !== -1);
  check(`HTML ${page}: bootstrap before stylesheet`, scriptIdx !== -1 && cssIdx !== -1 && scriptIdx < cssIdx);
  check(`HTML ${page}: loads app.js + search.js`, html.includes('app.js') && html.includes('search.js'));
}

// ── 4. app.js: toggle wiring ────────────────────────────────────

const appJs = reads('assets/app.js');

check('JS: header renders theme toggle button', /class="theme-toggle"[^>]*data-theme-toggle/.test(appJs));
check('JS: toggle has sun + moon icons', /class="sun-icon"/.test(appJs) && /class="moon-icon"/.test(appJs));
check('JS: theme storage key pnpl_theme_v1', appJs.includes("'pnpl_theme_v1'"));
check('JS: prefers-color-scheme fallback', appJs.includes('prefers-color-scheme: dark'));
check('JS: click delegation on data-theme-toggle', /closest\('button\[data-theme-toggle\]'\)/.test(appJs));
check('JS: persists choice to localStorage', /localStorage\.setItem\(THEME_STORAGE_KEY/.test(appJs));
check('JS: updates aria-label on toggle', /Switch to light theme/.test(appJs) && /Switch to dark theme/.test(appJs));

// ── 5. Stage 3: header/nav streamlining ───────────────────────

check('JS: no "Submit a Project" nav pill', !appJs.includes("['submit.html', 'Submit a Project']"));
check('JS: no "Watchlist" nav pill', !appJs.includes("['watchlist.html', 'Watchlist']"));
check('JS: Archive nav label', appJs.includes("['archive.html', 'Archive']"));
check('JS: no legacy "Ended" nav label', !appJs.includes("['archive.html', 'Ended']"));
check('JS: header renders primary CTA button', appJs.includes('class="nav-cta"') && appJs.includes("withBase('submit.html')"));
check('JS: watchlist icon button with count badge', appJs.includes('data-watchlist-nav') && appJs.includes('data-watchlist-count'));
check('JS: refreshWatchlistNav keeps badge in sync', appJs.includes('function refreshWatchlistNav') && /refreshWatchlistNav\(\);\n\}/.test(appJs));
check('JS: tools list includes BoardSplitter', appJs.includes('https://boardsplitter.gonzhome.us'));
check('JS: tools list includes TokenMaker', appJs.includes('https://tokenmaker.gonzhome.us'));
check('JS: tools list includes DiceMaker', appJs.includes('https://dicemaker.gonzhome.us'));
check('JS: footer reuses shared tools list', /function footer\(\)[\s\S]{0,200}toolsLinksHtml\(\)/.test(appJs));

check('CSS: nav CTA button styles present', /\.nav-cta\s*{/.test(css) && /\.nav-cta\[aria-current="page"\]/.test(css));
check('CSS: watchlist icon button styles present', /\.watchlist-nav\s*{/.test(css));
check('CSS: watchlist count badge styles present', /\.watchlist-count\s*{/.test(css));

const archiveHtml = reads('archive.html');
check('HTML archive.html: title renamed to Archive', archiveHtml.includes('<title>Archive | PnP Launchpad</title>'));
check('HTML archive.html: header active label is Archive', archiveHtml.includes("PNPL.header('Archive')"));
check('HTML archive.html: no legacy "Ended" header label', !archiveHtml.includes("PNPL.header('Ended')"));

const submitHtml = reads('submit.html');
check('HTML submit.html: CTA button with aria-current', /class="nav-cta"[^>]*aria-current="page"/.test(submitHtml));
check('HTML submit.html: watchlist icon button present', submitHtml.includes('data-watchlist-nav'));
check('HTML submit.html: theme toggle present', submitHtml.includes('data-theme-toggle'));
check('HTML submit.html: renamed Archive link', submitHtml.includes('<a href="archive.html">Archive</a>'));
check('HTML submit.html: no legacy "Ended" nav link', !submitHtml.includes('<a href="archive.html">Ended</a>'));
check('HTML submit.html: tools list includes new tools', submitHtml.includes('boardsplitter.gonzhome.us') && submitHtml.includes('tokenmaker.gonzhome.us') && submitHtml.includes('dicemaker.gonzhome.us'));

// ── 6. Stage 4: home page tightening ──────────────────────────

check('CSS: badge pulses gated behind prefers-reduced-motion: no-preference',
  /@media \(prefers-reduced-motion: no-preference\)/.test(css) &&
  /\.badge\.live-now \{ animation: pulse-live/.test(css) &&
  /\.badge\.preview \{ animation: shimmer-preview/.test(css) &&
  /\.badge\.just-launched \{ animation: pulse-launch/.test(css));
check('CSS: reduced-motion block present', /@media \(prefers-reduced-motion: reduce\)/.test(css));
const gates = extractAllBlocks(css, /@media \(prefers-reduced-motion: no-preference\)/);
const gatedCount = gates.reduce((n, block) => n + (block.match(/animation:/g) || []).length, 0);
const totalAnimations = (css.match(/animation:/g) || []).length;
check('CSS: every animation is gated behind prefers-reduced-motion', gatedCount === totalAnimations, `${gatedCount} gated / ${totalAnimations} total`);
check('CSS: reduced-motion gate covers badge pulses + search overlay', gatedCount >= 7);

const carouselDotBlock = extractBlock(css, /^\.carousel-dots button\s*\{/m);
check('CSS: carousel dots are 44px touch targets',
  carouselDotBlock && /width:\s*44px/.test(carouselDotBlock) && /height:\s*44px/.test(carouselDotBlock));
check('CSS: dot visual drawn by ::after pseudo-element', /\.carousel-dots button::after\s*\{/.test(css));
const carouselControlBlock = extractBlock(css, /^\.carousel-controls button\s*\{/m);
check('CSS: carousel arrows are 44px touch targets',
  carouselControlBlock && /width:\s*44px/.test(carouselControlBlock) && /height:\s*44px/.test(carouselControlBlock));
const tileHandleBlock = extractBlock(css, /^\.tile-handle\s*\{/m);
check('CSS: live-strip handles are 44px touch targets',
  tileHandleBlock && /width:\s*44px/.test(tileHandleBlock) && /height:\s*44px/.test(tileHandleBlock));

const homeRowBlock = extractBlock(css, /^\.home-compact-row\s*\{/m);
check('CSS: home compact rows wrap instead of hidden scrolling',
  homeRowBlock && !/overflow-x:\s*auto/.test(homeRowBlock) && /grid-template-columns:\s*repeat\(auto-fit/.test(homeRowBlock));
check('CSS: no hidden-scrollbar rule for home compact rows', !/\.home-compact-row::-webkit-scrollbar/.test(css));

const indexHtml = reads('index.html');
check('HTML index.html: hero trimmed to a single sentence',
  !indexHtml.includes('Welcome to PnP Launchpad, your connection to') &&
  /<p>Hand-picked print-and-play crowdfunding/.test(indexHtml));

// ── Design standard §5–6: intro band, not a marketing hero ───────────
check('CSS: hero intro band has no shadow (border-only elevation)',
  /^\.hero\s*{[^}]*}/m.test(css) && !/\.hero\s*{[^}]*box-shadow/.test(css));
check('CSS: hero heading capped at 2.5rem',
  /\.hero h1\s*{[^}]*clamp\(([^)]*)\)/.test(css) &&
  (() => { const m = css.match(/\.hero h1\s*{[^}]*clamp\(([^)]*)\)/); return m && !/3\.\d|4\.\d|5rem/.test(m[1]); })());
check('HTML index.html: intro band carries a domain diagram',
  /class="hero-diagram"/.test(indexHtml) &&
  /role="img"/.test(indexHtml.match(/class="hero-diagram"[^>]*/)[0]) &&
  /aria-label="/.test(indexHtml.match(/class="hero-diagram"[^>]*/)[0]));
check('HTML index.html: diagram shapes carry fill/stroke fallbacks',
  (indexHtml.match(/class="dm-(pad|slot|rocket)"[^>]*fill="#/g) || []).length >= 3);
check('CSS: profile-hero accent bar uses --accent, not violet alias',
  /\.profile-hero\s*{[^}]*border-left:\s*8px solid var\(--accent\)/.test(css));

// ── Design standard §9 + §11: accessibility baseline & anti-patterns ──
check('CSS: no outline:none anywhere (global focus ring must survive)',
  !/outline:\s*none/.test(css));
check('CSS: skip-link target clears the sticky header (scroll-margin-top)',
  /#main\s*{[^}]*scroll-margin-top/.test(css));
check('CSS: no width/height transitions (animate transform/opacity only)',
  !/transition:[^;}]*\b(width|height)\b/.test(css));
check('HTML submit.html: every control sits in a wrapping label', (() => {
  const s = reads('submit.html');
  const controls = (s.match(/<(input|select|textarea)\b/g) || []).length;
  const labels = (s.match(/<label\b/g) || []).length;
  return labels >= controls && controls > 0;
})());
check('JS: async readouts are polite live regions',
  reads('assets/search.js').includes('aria-live="polite"'));
check('HTML: no user-scalable=no viewport',
  !/user-scalable\s*=\s*no|maximum-scale\s*=\s*1/.test(pages.map(reads).join('\n')));
check('HTML index.html: carousel has aria-roledescription + label',
  /aria-roledescription="carousel"/.test(indexHtml) && /aria-label="Featured live projects"/.test(indexHtml));
check('HTML index.html: polite carousel live region',
  /class="carousel-live"[^>]*aria-live="polite"/.test(indexHtml) && /id="carousel-live"/.test(indexHtml));
check('JS index.html: carousel pauses on hover', /addEventListener\('mouseenter', stop\)/.test(indexHtml));
check('JS index.html: carousel pauses on focus', /addEventListener\('focusin', stop\)/.test(indexHtml));
check('JS index.html: reduced-motion respected', /prefers-reduced-motion: reduce/.test(indexHtml) && /if \(reducedMotion\) return;/.test(indexHtml) && /scrollBehavior/.test(indexHtml));
check('JS index.html: inactive slides made inert', /s\.inert = i !== current/.test(indexHtml));

// ── 7. Stage 6: search accessibility + touch targets ──────────

const searchJs = reads('assets/search.js');
check('JS search: focus trap while the panel is open', /if \(e\.key !== 'Tab' \|\| !searchState\.open\) return;/.test(searchJs));
check('JS search: focus returns to the trigger on close', /searchBtn\.focus\(\);/.test(searchJs));
check('JS search: trigger aria-expanded kept in sync',
  searchJs.includes("setAttribute('aria-expanded', 'true')") && searchJs.includes("setAttribute('aria-expanded', 'false')"));
check('JS search: search trigger has aria-haspopup dialog', searchJs.includes("setAttribute('aria-haspopup', 'dialog')"));
check('JS search: panel marked as a labelled dialog', searchJs.includes("setAttribute('role', 'dialog')") && searchJs.includes("setAttribute('aria-label', 'Site search')"));
check('JS search: result rows are real links (keyboard reachable)',
  /<a class="search-result-item search-result-project" href=/.test(searchJs) &&
  /<a class="search-result-item search-result-person" href=/.test(searchJs));
check('JS search: polite status region announces result counts',
  /aria-live="polite"/.test(searchJs) && /function updateSearchStatus\(\)/.test(searchJs));
const searchCloseBlock = extractBlock(css, /^\.search-close\s*\{/m);
check('CSS: search close button is a 44px touch target',
  searchCloseBlock && /width:\s*44px/.test(searchCloseBlock) && /height:\s*44px/.test(searchCloseBlock));
const searchCountBlock = extractBlock(css, /^\.search-count\s*\{/m);
check('CSS: search result count is not drawn with a border color',
  searchCountBlock && !/color:\s*var\(--line\)/.test(searchCountBlock));

// ── 8. Stage 7: SEO / meta coverage ───────────────────────────

const blogPosts = fs.readdirSync(path.join(ROOT, 'blog')).filter((f) => f.endsWith('.html')).map((f) => `blog/${f}`);
for (const page of new Set([...pages, ...blogPosts])) {
  const html = reads(page);
  check(`HTML ${page}: meta description`, /<meta name="description" content="[^"]{20,}"/.test(html));
  check(`HTML ${page}: Open Graph title + description`, html.includes('og:title') && html.includes('og:description') && html.includes('og:image'));
  check(`HTML ${page}: canonical URL`, /<link rel="canonical" href="https:\/\/launchpad\.gonzhome\.us\//.test(html));
  check(`HTML ${page}: theme-color for both themes`,
    /theme-color" content="#f4f7fb"/.test(html) && /theme-color" content="#090b10"/.test(html));
}

// ── 9. Stage 8: determinism + archive pagination ──────────────

check('JS: seeded PRNG helpers present',
  /function mulberry32\(seed\)/.test(appJs) &&
  /function seededShuffle\(items, seed\)/.test(appJs) &&
  /function daySeed\(now = new Date\(\)\)/.test(appJs));
check('JS: determinism helpers exported', appJs.includes('  daySeed,') && appJs.includes('  seededShuffle,') && appJs.includes('  mulberry32,'));
check('JS index.html: carousel uses the day seed, not Math.random',
  /PNPL\.seededShuffle\(pool, featuredSeed\)/.test(indexHtml) &&
  !/\.map\(\(p\) => \[Math\.random\(\), p\]\)/.test(indexHtml));
check('HTML index.html: carousel carries its seed for debugging', indexHtml.includes('data-seed="${featuredSeed}"'));

const archivePage = reads('archive.html');
check('HTML archive.html: polite "showing n of m" status', /class="archive-status"[^>]*aria-live="polite"/.test(archivePage));
check('HTML archive.html: back-to-top control', /id="back-to-top" class="back-to-top"/.test(archivePage));
check('HTML archive.html: sort/view re-render without a page reload',
  !/window\.location\.reload\(\)/.test(archivePage) && /function renderArchive\(\)/.test(archivePage));
check('HTML archive.html: back-to-top respects reduced motion', /reducedMotion \? 'auto' : 'smooth'/.test(archiveHtml));
check('CSS: archive status + back-to-top styles present', /\.archive-status\s*\{/.test(css) && /\.back-to-top\s*\{/.test(css));

// ── 10. Stage 9: uploads size discipline ────────────────

check('script: optimize-images.js exists', fs.existsSync(path.join(ROOT, 'scripts', 'optimize-images.js')));
const dataJson = JSON.parse(reads('data/content.json'));
let biggest = 0;
let biggestName = '';
let missing = 0;
for (const p of dataJson.projects) {
  if (!p.image || !p.image.startsWith('/uploads/')) continue;
  const file = path.join(ROOT, 'uploads', p.image.split('?')[0].replace('/uploads/', ''));
  if (!fs.existsSync(file)) { missing++; continue; }
  const size = fs.statSync(file).size;
  if (size > biggest) { biggest = size; biggestName = p.image; }
}
check('data: every local project image exists', missing === 0, `${missing} missing`);
check('data: every local project image is under 900 KB', biggest <= 900 * 1024, `${biggestName} is ${(biggest / 1024).toFixed(0)} KB`);

// ── 10. Stage 10: polish pass ──────────────────────────────

check('CSS: no hover-lift transforms (standard §7)',
  !/:hover[^{]*{[^}]*translateY/.test(css) && !/transform:\s*translateY/.test((css.match(/\.card:hover[\s\S]*?}/) || [''])[0]));
check('CSS: card hover feedback is border/background, not shadow',
  /\.card:hover[\s\S]*?{[^}]*border-color:\s*var\(--line-strong\)[^}]*}/.test(css));
check('CSS: CTA has an :active press state instead of hover lift',
  /\.cta:active\s*{[^}]*transform:\s*scale\(0\.98\)/.test(css));
check('CSS: forced-colors focus fallback present',
  /@media \(forced-colors:\s*active\)\s*{[\s\S]{0,240}?:focus-visible/.test(css));
check('CSS: controls set touch-action: manipulation', /touch-action:\s*manipulation/.test(css));
check('CSS: prefers-reduced-motion disable is global',
  /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]{0,500}?animation-duration/.test(css));
check('CSS: accent-filled controls darken on hover via --accent-strong',
  /\.cta:hover\s*\{[^}]*var\(--accent-strong\)/.test(css) &&
  /button:hover\s*\{[^}]*var\(--accent-strong\)/.test(css) &&
  /\.nav-cta:hover\s*\{[^}]*var\(--accent-strong\)/.test(css));
check('CSS: live-now badge shadow comes from a token, not a hard offset',
  /\.badge\.live-now\s*\{[^}]*box-shadow:\s*var\(--live-badge-shadow\)/.test(css) &&
  !/\.badge\.live-now\s*\{[^}]*#c32020/.test(css));
check('CSS: focus-visible shows a real outline as well as a ring',
  /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(css));
check('CSS: nav pills tighten before the header wraps', /@media \(max-width: 1240px\)/.test(css));
check('CSS: header nav drops to its own row rather than orphaning Tools',
  /@media \(max-width: 1120px\) and \(min-width: 981px\)/.test(css) &&
  /\.nav-panel \{ order: 3; width: 100%; \}/.test(css));
check('CSS: header actions group present', /\.header-actions\s*\{/.test(css));
check('JS header and submit page use the actions group', appJs.includes('class="header-actions"') && reads('submit.html').includes('class="header-actions"'));
check('CSS: card badges share one wrapping row', /\.card-badges\s*\{[^}]*flex-wrap:\s*wrap/.test(css));
check('CSS: platform badge is quieter than status badges', /\.badge\.platform\s*\{/.test(css));
check('CSS: card CTA pill styles present', /\.card-link\s*\{/.test(css) && /\.card-link:hover\s*\{/.test(css));
check('CSS: empty-state panel styles present', /\.empty-state\s*\{/.test(css));
check('CSS: save button has a hover state', /\.watch-btn:hover\s*\{/.test(css));
check('CSS: main padding adapts on small screens', /@media \(max-width: 600px\)[\s\S]{0,120}?main\s*\{\s*padding: 16px/.test(css));
check('CSS: overlay + panel shadows are tokenised',
  !/box-shadow: 0 8px 18px rgba\(0, 0, 0, 0\.14\)/.test(css) &&
  !/box-shadow: 0 10px 22px rgba\(0, 0, 0, 0\.12\)/.test(css) &&
  !/box-shadow: 0 8px 32px rgba\(0, 0, 0, 0\.12\)/.test(css));
check('CSS: carousel + collage backdrops are tokenised',
  /--carousel-bg:/.test(css) && /background: var\(--carousel-bg\)/.test(css) && /background: var\(--collage-bg\)/.test(css));
check('JS: header renders a skip-to-content link', appJs.includes('class="skip-link" href="#main"'));
check('CSS: skip-link styles + focus reveal present', /\.skip-link\s*\{/.test(css) && /\.skip-link:focus/.test(css));
for (const page of [...pages, ...blogPosts]) {
  check(`HTML ${page}: main landmark is a skip-link target`, reads(page).includes('<main id="main">'));
}
check('CSS: mobile badge chrome shrinks so rows stay tidy', /@media \(max-width: 600px\)[\s\S]{0,700}?\.badge\.live-now \{[^}]*font-size: 0\.8rem/.test(css));
check('CSS: archive sort label never wraps mid-phrase', /\.sort-select label\s*\{[^}]*white-space: nowrap/.test(css));


// Every uploads/ reference in every page must resolve to a real file. This
// catches the stage-9 failure mode: an image re-encoded under a new extension
// while the <img>/og:image reference still points at the old one.
const uploadRefs = new Set();
for (const page of [...pages, ...blogPosts]) {
  for (const m of reads(page).matchAll(/uploads\/([A-Za-z0-9._-]+\.(?:png|jpg|jpeg|webp|avif|gif))/g)) uploadRefs.add(m[1]);
}
for (const p of dataJson.projects) {
  if (p.image && p.image.startsWith('/uploads/')) uploadRefs.add(p.image.split('?')[0].replace('/uploads/', ''));
}
for (const og of dataJson.designers.concat(dataJson.publishers)) {
  if (og.image && og.image.startsWith('/uploads/')) uploadRefs.add(og.image.split('?')[0].replace('/uploads/', ''));
}
const missingRefs = [...uploadRefs].filter((name) => !fs.existsSync(path.join(ROOT, 'uploads', name)));
check('data/html: every uploads/ reference resolves to a file', missingRefs.length === 0, missingRefs.join(', '));
check('script: optimize-images.js reports dangling references', reads('scripts/optimize-images.js').includes('dangling reference'));
check('JS: emptyState helper defined', /function emptyState\(title, detail\)/.test(appJs));
check('JS: emptyState exported on PNPL', /setSortMode,\n  emptyState,/.test(appJs));
for (const page of ['index.html', 'live.html', 'upcoming.html', 'preview.html', 'watchlist.html', 'archive.html']) {
  check(`HTML ${page}: renders a styled empty state`, reads(page).includes('PNPL.emptyState('));
}
check('HTML index.html: launch alert copy is plural-aware', /campaigns went live today/.test(reads('index.html')));

// ── XSS: content.json fields must never be interpolated raw ───────
// Every value from content.json ends up inside innerHTML, so an interpolation
// that is not wrapped in escapeHtml() is an attribute-breakout / script-
// injection vector. Submissions feed these fields, so this matters.
//
// Only DIRECT interpolations are matched — ${p.image}, ${withBase(p.image)} —
// so passing a field as an argument to an escaping helper (personLink) is not
// flagged.
{
  const FIELDS = ['image', 'title', 'summary', 'primaryUrl', 'latePledgeUrl', 'preOrderUrl', 'designer', 'publisher'];
  const files = ['assets/app.js', 'assets/search.js',
    ...fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'))];

  const bare = (f) => new RegExp(`\\$\\{\\s*(?:PNPL\\.)?p\\.${f}\\s*\\}`);
  const bareWb = (f) => new RegExp(`\\$\\{\\s*(?:PNPL\\.)?withBase\\(\\s*p\\.${f}\\s*\\)\\s*\\}`);
  const safePlain = (f) => new RegExp(`escapeHtml\\(\\s*(?:PNPL\\.)?p\\.${f}\\s*\\)`);
  const safeWb = (f) => new RegExp(`escapeHtml\\(\\s*(?:PNPL\\.)?withBase\\(\\s*p\\.${f}\\s*\\)\\s*\\)`);

  const offenders = [];
  let scanned = 0;
  for (const rel of files) {
    let src;
    try { src = reads(rel); } catch { continue; }
    scanned++;
    src.split('\n').forEach((line, i) => {
      for (const f of FIELDS) {
        const direct = bare(f).test(line) || bareWb(f).test(line);
        if (!direct) continue;
        if (safePlain(f).test(line) || safeWb(f).test(line)) continue;
        offenders.push(`${rel}:${i + 1}  p.${f}`);
      }
    });
  }
  check('no unescaped content.json interpolation into HTML',
    offenders.length === 0, `${scanned} files scanned${offenders.length ? ' — ' + offenders.slice(0, 6).join(' | ') : ''}`);

  // Positive control: the guard must actually catch the pattern it protects against.
  const sample = '<img src="${withBase(p.image)}" />';
  const caught = bareWb('image').test(sample) && !safeWb('image').test(sample);
  const fixed = '<img src="${escapeHtml(withBase(p.image))}" />';
  check('XSS guard detects and accepts the right patterns', caught && safeWb('image').test(fixed));

  check('PNPL.escapeHtml is exported for inline page scripts',
    /\n\s{2}escapeHtml,/.test(reads('assets/app.js')));
}

// ── Report ──────────────────────────────────────────────────────

let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  const mark = r.ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  console.log(`${mark}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
}
console.log('');
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
