/**
 * status.js — load the real project-status logic out of assets/app.js so Node
 * scripts and tests can use it instead of keeping their own copy.
 *
 * assets/app.js is a classic browser script, so we evaluate it in a vm with a
 * minimal DOM stub. That keeps ONE implementation (the site's own) as the
 * source of truth: no duplicated status maths to drift out of sync, and no
 * HTML changes to wire up a second copy.
 *
 * Usage:
 *   const { projectStatus, projectIsJustLaunched, projectIsEndingSoon } = require('./lib/status');
 *   projectStatus(project, new Date('2026-12-08T12:00:00'));
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..', '..', 'assets', 'app.js');

// Minimal DOM so app.js's top-level init calls (initContentLinkBehavior and
// friends) can run without throwing. None of them affect the status maths.
function makeSandbox() {
  const noop = () => {};
  // Observers app.js instantiates at load time. None affect the status maths.
  class Observer {
    observe() {} unobserve() {} disconnect() {} takeRecords() { return []; }
  }
  const el = () => ({
    style: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    setAttribute: noop, getAttribute: () => null, removeAttribute: noop,
    addEventListener: noop, removeEventListener: noop,
    append: noop, appendChild: noop, remove: noop, focus: noop,
    querySelector: () => null, querySelectorAll: () => [],
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }),
    dataset: {}, innerHTML: '', textContent: '', hidden: false, children: [],
  });
  const document = {
    documentElement: el(),
    body: el(),
    head: el(),
    createElement: el,
    createTextNode: () => ({}),
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener: noop,
    removeEventListener: noop,
    readyState: 'complete',
  };
  const storage = {
    getItem: () => null, setItem: noop, removeItem: noop, clear: noop,
  };
  const sandbox = {
    document,
    location: {
      href: 'https://launchpad.gonzhome.us/index.html',
      search: '', hash: '', pathname: '/index.html',
      origin: 'https://launchpad.gonzhome.us',
      hostname: 'launchpad.gonzhome.us', host: 'launchpad.gonzhome.us',
      protocol: 'https:', port: '',
    },
    localStorage: storage,
    sessionStorage: storage,
    navigator: { userAgent: 'node' },
    fetch: async () => { throw new Error('fetch is not available in the status sandbox'); },
    matchMedia: () => ({ matches: false, addEventListener: noop, addListener: noop }),
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: clearTimeout,
    requestIdleCallback: (fn) => setTimeout(() => fn({ didTimeout: false, timeRemaining: () => 0 }), 0),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    MutationObserver: Observer,
    IntersectionObserver: Observer,
    ResizeObserver: Observer,
    PerformanceObserver: Observer,
    Image: class { constructor() { this.style = {}; this.classList = { add: noop, remove: noop }; } },
    HTMLElement: class {},
    Event: class { constructor(type) { this.type = type; } },
    setTimeout, clearTimeout, setInterval, clearInterval,
    console: { log: noop, warn: noop, error: noop, info: noop },
    Intl, Date, Math, JSON, Map, Set, Array, Object, String, Number, Boolean, Error, RegExp, Promise, encodeURIComponent, decodeURIComponent, isNaN, parseInt, parseFloat,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  // window itself needs the listener API — app.js wires 'storage' at load time
  sandbox.addEventListener = noop;
  sandbox.removeEventListener = noop;
  sandbox.dispatchEvent = () => true;
  return sandbox;
}

let cached = null;

function load() {
  if (cached) return cached;
  const src = fs.readFileSync(APP, 'utf8');
  const sandbox = makeSandbox();
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'assets/app.js' });
  const PNPL = sandbox.window.PNPL;
  if (!PNPL || typeof PNPL.projectStatus !== 'function') {
    throw new Error('assets/app.js did not expose PNPL.projectStatus — did the export list change?');
  }
  cached = PNPL;
  return cached;
}

module.exports = {
  load,
  projectStatus: (...a) => load().projectStatus(...a),
  projectIsJustLaunched: (...a) => load().projectIsJustLaunched(...a),
  projectIsEndingSoon: (...a) => load().projectIsEndingSoon(...a),
  formatProjectDateLabel: (...a) => load().formatProjectDateLabel(...a),
  parseProjectDateTime: (...a) => load().parseProjectDateTime(...a),
  hasIsoDate: (...a) => load().hasIsoDate(...a),
};