// Only fixture data. Block external requests and never open a terminal or model.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
import { comparisonFixture } from '../test/training-fixture.mjs';
import { normalizeControl, controlAction } from '../src/workspace/training.mjs';
const summary={days:[{date:'2026-06-12',sources:[{name:'Studio',count:8}],
  operations:[{name:'demo-cli help',source:'Studio',count:3,fields:[]},{name:'examplecli read',source:'Studio',count:5,fields:[]}],
  samples:[]}],results:[]};

async function check(lang) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [], writes = [];
  const control=comparisonFixture();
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
    if (path.endsWith('/models')) return ok({models:[{id:'selected',label:'Selected'}]});
    if (path === '/api/personal-model/control') {
      assert.equal(req.headers()['x-supera-local'],'1');
      if (req.method()==='POST') {
        const body=controlAction(req.postDataJSON(),normalizeControl(control));
        actions.push(body.action);
        control.revision+='a';
        if (body.action==='skill') control.integrations.agents[0].enabled=body.enabled;
        if (body.action==='shadow-settings') control.integrations.policy=body.settings;
        if (body.action==='shadow') control.runs.unshift({...control.runs[0],kind:'shadow',id:'local',cycle:false,
          phase:'evaluating',completed:8,total:80,decision:'none',evaluation:null,detail:'Local A',checkpoint:0});
        if (body.action==='stop') control.runs[0].phase='stopped';
      }
      return ok({control:normalizeControl(control)});
    }
    if (path==='/api/sessions' && req.method()==='POST') {
      created.push({...item,...req.postDataJSON(),id:'t2',createdAt:111});
      return ok({session:created[0]});
    }
    if (path === '/api/sessions') return ok({
      sessions: [item,...created], harnesses: [{ id: 'codex', label: 'Codex', available: true },{id:'claude',label:'Claude',available:true }],
      router: { configured: true, provider: 'magpie', model: 'demo', alternatives: [] },
      extensions: { subtasks: false, approvals: false, permissions: false, changes: false },
    });
    if (path.endsWith('/chat')) return ok({ threadId: 'fixture', messages: [], timeline: [], status: 'ready' });
    if (path === '/api/personal-model') {
      assert.equal(req.headers()['x-supera-local'],'1');
      return ok({summary});
    }
    return ok({});
  });
  const click = selector => page.locator(selector).click();
  const root = page.locator('#personal-model');
  const open = '#open-personal-model';
  try {
    await page.goto(server.url);
    await click('.session-row[data-session-id="t1"]');
    await click(open);
    await click('.pm-nav-overview');
    await root.locator('.pm-usage').waitFor();
    assert.deepEqual(await root.locator('.pm-usage strong').allTextContents(),['5','3']);
    await click('.pm-nav-skills');
    const enabled=root.locator('.pm-toggle').first();
    await enabled.waitFor();
    assert.equal(await root.locator('.pm-toggle').last().isDisabled(),true);
    await enabled.click();
    assert.deepEqual(actions,[]);
    await click('.pm-confirm');
    await root.locator('.pm-toggle:enabled[aria-checked=true]').waitFor();
    assert.equal(await root.locator('.pm-skills tbody tr').count(),2);
    await click('.pm-nav-shadow');
    const run=root.locator('.pm-run-shadow');
    await run.waitFor();
    assert.equal(await run.isEnabled(),true);
    assert.equal(await root.locator('.pm-table tbody tr').count(),3);
    const left=root.locator('[data-compare="left"]');
    await left.selectOption('test');
    assert.equal(await run.isDisabled(),true);
    assert.equal(await root.locator('.pm-save-shadow').isDisabled(),true);
    await left.selectOption('older');
    await root.locator('[data-compare="reference"]').selectOption('rules');
    await root.locator('.pm-check input').check();
    assert.equal(await run.isDisabled(),true);
    await click('.pm-save-shadow');
    assert.deepEqual(actions,['skill']);
    await click('.pm-confirm');
    await root.locator('.pm-run-shadow:enabled').waitFor();
    assert.deepEqual(control.integrations.policy,{left:'older',right:'latest',reference:'rules',enabled:true});
    await page.setViewportSize({width:410,height:800});
    assert.equal(await root.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await run.click();
    assert.deepEqual(actions,['skill','shadow-settings']);
    await click('.pm-confirm');
    await root.locator('[data-phase=evaluating]').waitFor();
    await click('[data-phase=evaluating] button');
    await click('.pm-confirm');
    await root.locator('[data-phase=stopped]').waitFor();
    assert.deepEqual(actions,['skill','shadow-settings','shadow','stop']);
    assert.equal(writes.filter(x=>x==='/api/personal-model/control').length,4);
    assert.deepEqual(created,[]);
    assert.deepEqual(errors,[]);
  } finally {
    if (errors.length) console.error(errors);
    await page.close();
  }
}
try {
  for (const lang of ['zh-CN', 'en']) await check(lang);
  console.log('Usage, skill toggle, offline replay and model choices passed');
} finally {
  await browser.close();
  await server.close();
}
