#!/usr/bin/env node
/**
 * submit-smoke.js — drives submit.html in headless chromium via raw CDP and
 * verifies the submission flow without ever contacting Google.
 *
 * The Apps Script endpoint is neutralised two ways: window.fetch is patched on
 * document start, and the network layer is told to fail any stray request to
 * script.google.com. So the suite is safe to run against production.
 *
 * Usage: node scripts/submit-smoke.js
 * Exit 0 = all checks passed. Skips gracefully if chromium is absent.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
].filter(Boolean);
const browser = BROWSER_CANDIDATES.find((c) => fs.existsSync(c))
  || ['chromium', 'chromium-browser', 'google-chrome'].find((c) => {
       try { require('child_process').execSync(`command -v ${c}`, { stdio: 'ignore' }); return true; }
       catch { return false; }
     });
if (!browser) {
  console.log('SKIP  chromium not found — install chromium to run the submit smoke test');
  process.exit(0);
}

const port = 8417 + Math.floor(Math.random() * 40);
const cdpPort = 9417 + Math.floor(Math.random() * 40);
const origin = `http://127.0.0.1:${port}`;
const pageUrl = `${origin}/submit.html`;

const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
};
const server = http.createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); res.end(); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJSON = async (u) => (await fetch(u)).json();
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

// Installed before any page script runs. Records every fetch to the submit
// endpoint and replies according to window.__mode, so each branch of the
// response handling can be exercised without touching the real sheet.
const STUB = `
  window.__sent = [];
  window.__mode = 'ok';
  const realFetch = window.fetch.bind(window);
  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json' }
  });
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('script.google.com') !== -1) {
      const headers = (init && init.headers) || {};
      window.__sent.push({
        url,
        contentType: headers['Content-Type'] || null,
        mode: (init && init.mode) || null,
        body: (init && init.body) || null
      });
      switch (window.__mode) {
        case 'reject':   throw new TypeError('Failed to fetch');
        case 'abort':    { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
        case 'dup':      return json({ ok: true, duplicate: true, row: 42 });
        case 'rejected': return json({ ok: false, error: 'busy' });
        case 'http500':  return new Response('server blew up', { status: 500 });
        case 'nonjson':  return new Response('<html>not json</html>', { status: 200 });
        default:         return json({ ok: true, row: 42 });
      }
    }
    return realFetch(input, init);
  };
`;

(async () => {
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnpl-submit-'));
  const chromium = spawn(
    browser,
    ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
     `--user-data-dir=${profileDir}`, `--remote-debugging-port=${cdpPort}`,
     '--window-size=1280,900', pageUrl],
    { stdio: 'ignore' }
  );
  const watchdog = setTimeout(() => {
    console.error('\x1b[31msubmit smoke global timeout (120s)\x1b[0m');
    process.exit(1);
  }, 120000);

  const cleanup = () => {
    try { chromium.kill('SIGKILL'); } catch (_e) {}
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_e) {}
    server.close();
  };

  try {
    let target = null;
    for (let i = 0; i < 50 && !target; i++) {
      await sleep(200);
      try {
        const targets = await getJSON(`http://127.0.0.1:${cdpPort}/json`);
        target = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      } catch (_e) { /* not up yet */ }
    }
    if (!target) { check('CDP endpoint reachable', false); cleanup(); process.exit(1); }

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let msgId = 0;
    const pending = new Map();
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++msgId;
      const timer = setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); reject(new Error(`CDP ${method} timed out`)); }
      }, 15000);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
    ws.onmessage = (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      }
    };
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('websocket failed'));
    });

    await send('Runtime.enable');
    await send('Page.enable');
    // Hard-block anything reaching Google, even if the stub is bypassed.
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['*://script.google.com/*'] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });
    await send('Page.navigate', { url: pageUrl });
    await sleep(1500);

    const js = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };

    // ── 1. Static guarantees ────────────────────────────────────────
    check('page has no formsubmit.co reference',
      await js(`!document.documentElement.innerHTML.includes('formsubmit')`));
    check('page does not expose a raw gmail address',
      await js(`!document.documentElement.innerHTML.includes('mgonzalvez@gmail')`));
    check('form tag has no action/method (JS-driven)',
      await js(`(()=>{const f=document.querySelector('#project-submit-form');
                return !f.getAttribute('action') && !f.getAttribute('method');})()`));
    check('theme bootstrap still present',
      await js(`!!document.documentElement.getAttribute('data-theme')`));

    // ── 2. Fill helper ──────────────────────────────────────────────
    const fill = (over = {}) => js(`(()=>{
      const f=document.querySelector('#project-submit-form');
      const vals=Object.assign({
        submitter_email:'tester@example.com',
        project_title:'Zzzz Nonexistent Test Game',
        project_url:'https://www.kickstarter.com/projects/zzzz/zzzz-nonexistent-test-game',
        submission_type:'Crowdfunding project',
        is_preview:'No', start_date:'2026-12-20', end_date:'2027-01-20',
        designer:'Test Designer', publisher:'',
        late_pledge_available:'', late_pledge_url:'',
        project_summary:'A test submission generated by submit-smoke.js.',
        image_url:'https://example.com/test.png'
      }, ${JSON.stringify(over)});
      for (const [k,v] of Object.entries(vals)) {
        const el=f.querySelector('[name="'+k+'"]');
        if (el) el.value=v;
      }
      return true;
    })()`);

    const state = () => js(`(()=>{
      const err=document.querySelector('#form-error');
      const conf=document.querySelector('#submit-confirmation');
      const panel=document.querySelector('#form-panel');
      const btn=document.querySelector('#submit-btn');
      return { error: err.hidden ? '' : err.textContent,
               errorShown: !err.hidden,
               confirmed: !conf.hidden,
               panelHidden: !!panel.hidden,
               btnDisabled: btn.disabled,
               btnText: btn.textContent,
               sent: window.__sent.length };
    })()`);

    const submit = async () => {
      await js(`document.querySelector('#submit-btn').click()`);
      await sleep(700);
      return state();
    };

    // ── 3. Validation paths ─────────────────────────────────────────
    await js(`document.querySelector('#form-error').hidden=false;
              document.querySelector('#form-error').textContent='';`);
    await fill({ image_url: 'https://drive.google.com/file/d/1/view' });
    let s = await submit();
    check('blocks non-direct / blocked-host image URL',
      s.errorShown && /direct public/i.test(s.error) && s.sent === 0, s.error);

    await fill({ image_url: 'https://example.com/test.png', is_preview: 'No', start_date: '' });
    s = await submit();
    check('requires dates unless Preview',
      s.errorShown && /required unless Preview/i.test(s.error) && s.sent === 0, s.error);

    // ── 4. Duplicate guard (real data from content.json) ────────────
    const existing = await (async () => {
      const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/content.json'), 'utf8'));
      const p = data.projects[0];
      return { title: p.title, url: p.primaryUrl };
    })();
    await fill({
      project_title: existing.title,
      // same campaign, different tracking params + trailing slash
      project_url: existing.url.replace(/^https?:\/\//, 'https://www.') + '?utm_source=fb&ref=abc/',
    });
    s = await submit();
    check('blocks an existing campaign (canonicalised URL match)',
      s.errorShown && /already on the Launchpad/i.test(s.error) && s.sent === 0, s.error);

    // ── 5. Happy path ───────────────────────────────────────────────
    await js(`window.__mode='ok'; window.__sent=[];`);
    await fill({});
    s = await submit();
    const meta = await js(`window.__sent[0]||null`);
    check('sends exactly one request to the endpoint', s.sent === 1, `sent=${s.sent}`);
    check('uses CORS-safelisted text/plain (no preflight)',
      !!meta && /^text\/plain/.test(meta.contentType || ''), meta && meta.contentType);
    check('reads the response (mode: cors, not no-cors)',
      !!meta && meta.mode === 'cors', meta && meta.mode);
    check('payload is valid JSON with client_id',
      !!meta && (() => { try { const b = JSON.parse(meta.body); return !!b.client_id && !!b.project_title; } catch { return false; } })());
    check('shows confirmation and hides the form', s.confirmed && s.panelHidden);

    // ── 6. Failure paths must NOT fake success ──────────────────────
    await send('Page.navigate', { url: pageUrl });
    await sleep(1200);
    await js(`window.__mode='reject'; window.__sent=[];`);
    await fill({});
    s = await submit();
    check('network failure shows an error, not a false confirmation',
      s.errorShown && !s.confirmed, s.error);
    check('network failure re-enables the button for retry',
      !s.btnDisabled && /Submit Project/.test(s.btnText), s.btnText);
    check('network failure wording says nothing was sent',
      /press Submit to try again/i.test(s.error), s.error);

    await send('Page.navigate', { url: pageUrl });
    await sleep(1200);
    await js(`window.__mode='abort'; window.__sent=[];`);
    await fill({});
    s = await submit();
    check('timeout shows the "may or may not have gone through" copy',
      s.errorShown && !s.confirmed && /may or may not/i.test(s.error), s.error);

    // ── 7. Server answered: definite outcomes must be reported plainly ──
    const reload = async (mode) => {
      await send('Page.navigate', { url: pageUrl });
      await sleep(1200);
      await js(`window.__mode='${mode}'; window.__sent=[];`);
      await fill({});
      return submit();
    };

    let d = await reload('rejected');
    check('ok:false reports a definite failure, not a hedge',
      d.errorShown && !d.confirmed && /Nothing was saved/.test(d.error) && !/may or may not/i.test(d.error), d.error);
    check('  and surfaces the server error', /busy/.test(d.error), d.error);

    d = await reload('http500');
    check('HTTP 500 is a definite failure',
      d.errorShown && !d.confirmed && /HTTP 500/.test(d.error) && /Nothing was saved/.test(d.error), d.error);

    d = await reload('nonjson');
    check('a 200 with a non-JSON body falls back to the honest hedge',
      d.errorShown && !d.confirmed && /may or may not/i.test(d.error), d.error);

    d = await reload('dup');
    check('a server-side duplicate is reported as already queued',
      d.errorShown && !d.confirmed && /already in the review queue/i.test(d.error), d.error);

    d = await reload('ok');
    check('ok:true shows the confirmation', d.confirmed && !d.errorShown, d.error);

    console.log(failures ? `\n\x1b[31m${failures} submit-smoke check(s) failed\x1b[0m` : '\n\x1b[32mall submit-smoke checks passed\x1b[0m');
    cleanup();
    process.exit(failures ? 1 : 0);
  } catch (err) {
    console.error('\x1b[31msubmit-smoke error:\x1b[0m', err.message);
    cleanup();
    process.exit(1);
  }
})();