// Only fixture data. Block external requests and never open a terminal or model.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
import { fixture } from '../test/training-fixture.mjs';
import { normalizeControl, controlAction } from '../src/workspace/training.mjs';
const summary = {days:[],results:[]};

async function check(lang) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [], writes = [], requests = [];
  const control=fixture();
  const created=[];
  const actions=[];
  const item = { id: 't1', title: 'Demo', state: 'done', chat: true, harness: 'codex', cwd: '/demo', createdAt: 7, updatedAt: Date.now() };
  await page.addInitScript(locale => localStorage.setItem('supera.language', locale), lang);
  // The RSI entry stays hidden until its switch is on.
  await page.addInitScript(() => { if (localStorage.getItem('supera.showRSI') === null) localStorage.setItem('supera.showRSI', 'true'); });
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (!req.url().startsWith(server.url)) return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    if (!path.startsWith('/api/')) return route.continue();
    if (req.method() !== 'GET') writes.push(path);
    const ok = json => route.fulfill({ json });
    if (path === '/api/personal-model/control') {
      assert.equal(req.headers()['x-supera-local'],'1');
      if (req.method()==='POST') {
        const body=controlAction(req.postDataJSON(),normalizeControl(control));
        actions.push(body.action);
        control.revision+='a';
        if (body.action==='save') control.policy=body.policy;
        if (body.action==='adopt') {
          control.previous=control.base;
          control.base=132;
          control.runs[0].decision='adopted';
        }
        if (body.action==='train') control.runs.unshift({...control.runs[0],id:'test123',phase:'training',
          decision:'none',base:132,total:control.policy.steps,completed:1,evaluation:null,checkpoint:0});
        if (body.action==='stop') control.runs[0].phase='stopped';
      }
      return ok({control:normalizeControl(control)});
    }
    if (path==='/api/sessions' && req.method()==='POST') {
      created.push({...item,...req.postDataJSON(),id:'t2',createdAt:111});
      return ok({session:created[0]});
    }
    if (path === '/api/sessions') return ok({
      sessions: [item,...created], harnesses: [{ id: 'codex', label: 'Codex', available: true }],
      router: { configured: true, provider: 'magpie', model: 'demo', alternatives: [] },
      extensions: { subtasks: false, approvals: false, permissions: false, changes: false },
    });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', messages: [], timeline: [], status: 'ready' });
    if (path === '/api/personal-model') {
      requests.push(req.headers()['x-supera-local']);
      return ok({summary});
    }
    return ok({});
  });
  const click = selector => page.locator(selector).click();
  const root = page.locator('#personal-model');
  const open = '#open-personal-model';
  const draft = page.locator('#route-draft');
  try {
    await page.goto(server.url);
    await click('.session-row[data-session-id="t1"]');
    await draft.fill('keep this');
    await click('#terminal-tab');
    assert.equal(requests.length, 0);
    const before = writes.length;
    await click(open);
    await click('.pm-nav-training');
    await root.locator('.pm-adopt').waitFor();
    assert.deepEqual(writes.slice(before),[]);
    if (process.env.SUPERA_CAPTURE) await page.screenshot({path:'training-'+lang+'.png'});
    await click('.pm-adopt');
    await click('.pm-confirm');
    await root.locator('[data-phase=completed] .pm-chip').last().waitFor();
    await page.waitForFunction(()=>document.querySelector('.pm-training .pm-chip')?.textContent.includes('132'));
    await root.locator('[data-pm=steps]').selectOption('48');
    assert.equal(await root.locator('.pm-start').isDisabled(),true);
    await root.locator('[data-pm=timing]').selectOption('weekly');
    await root.locator('[data-pm=weekday]').selectOption('4');
    const scheduled=root.locator('[data-pm=scheduledChat]');
    assert.equal(await scheduled.isChecked(),false);
    await scheduled.check();
    await click('.pm-training button.pm-primary:not(.pm-start)');
    await click('.pm-confirm');
    await click('.pm-start');
    assert.deepEqual(actions,['adopt','save']);
    await click('.pm-confirm');
    await root.locator('.pm-stop').waitFor();
    assert.equal(created.length,1);
    assert.equal(await draft.inputValue(),'keep this');
    await click('.pm-stop');
    await click('.pm-confirm');
    await root.locator('[data-phase=stopped]').waitFor();
    await click('.pm-nav-collection');
    await root.locator('[data-pm=source1]').uncheck();
    await click('.pm-training button.pm-primary:not(.pm-collect)');
    await click('.pm-collect');
    await click('.pm-confirm');
    await page.waitForFunction(()=>!document.querySelector('.pm-training > [inert]'));
    assert.deepEqual(actions,['adopt','save','train','stop','save','collect']);
    assert.equal(control.policy.weekday,4);
    assert.equal(control.policy.scheduledChat,'codex');
    assert.deepEqual(control.policy.sources,['Codex']);
    assert.equal(created.length,1);
    if (process.env.SUPERA_CAPTURE) await page.screenshot({path:'collection-'+lang+'.png'});
    await page.setViewportSize({width:412,height:790});
    await click('.pm-nav-training');
    await root.locator('.pm-start').waitFor();
    assert.ok(await root.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await page.setViewportSize({width:1280,height:800});
    await click('.pm-close');
    assert.equal(await draft.inputValue(),'keep this');
    assert.equal(await page.locator('#terminal-tab').getAttribute('aria-selected'),'true');
    await draft.fill('');
    await click(open);
    await click('[data-phase=stopped] .pm-follow');
    await page.waitForFunction(()=>document.getElementById('route-draft').value.includes('Demo · 4 bit'));
    assert.deepEqual(writes.slice(before).filter(path=>path!=='/api/personal-model/control'),['/api/sessions']);
    assert.deepEqual(errors,[]);
  } finally {
    if (errors.length) console.error(errors);
    await page.close();
  }
}
try {
  for (const lang of ['zh-CN', 'en']) await check(lang);
  console.log('Training controls, manual adoption, collection, session and draft checks passed');
} finally {
  await browser.close();
  await server.close();
}
