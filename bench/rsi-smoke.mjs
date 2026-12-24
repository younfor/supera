// Only fixture data. Block external requests and never open a terminal or model.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
import { cycleFixture } from '../test/training-fixture.mjs';
import { normalizeControl, controlAction } from '../src/workspace/training.mjs';
const summary = {days:[],results:[]};

async function check(lang) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [], writes = [], requests = [];
  const control=cycleFixture();
  const example=control.runs[0];
  Object.assign(example.evaluation,{correct:35,regressions:1,improved:0});
  example.regressionGroups=[{name:'Review state',count:1}];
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
        if(body.action==='retry') control.runs.unshift({...control.runs[0],id:'run123',phase:'training',
          assistant:{harness:body.harness,model:body.model},policy:{strategy:body.strategy},total:24,
          decision:'none',completed:1,evaluation:null,dailyScore:null,checkpoint:0});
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
      requests.push(req.headers()['x-supera-local']);
      return ok({summary});
    }
    return ok({});
  });
  const click = selector => page.locator(selector).click();
  const root = page.locator('#personal-model');
  const open = '#open-personal-model';
  const draft = page.locator('#route-draft');
  async function checkPlacement() {
    const home = await page.locator('#hub-home').boundingBox();
    const link = page.locator('.hub-navigation + ' + open + ' + #rsi-last-chat + .rail-heading');
    const rsi = await page.locator(open).boundingBox();
    const heading = await link.boundingBox();
    assert.ok(rsi.y >= home.y + home.height && rsi.y + rsi.height <= heading.y);
    assert.ok(Math.abs(home.x - rsi.x) < 1);
    assert.equal((await page.locator(open).innerText()).trim(), lang === 'en' ? 'RSI training' : 'RSI 训练');
    assert.equal(await page.locator('.rail-footer #open-settings').count(),1);
  }
  try {
    await page.goto(server.url);
    await click('.session-row[data-session-id="t1"]');
    await checkPlacement();
    await page.locator('.workspace').evaluate(node => node.style.setProperty('--task-width','196px'));
    await checkPlacement();
    await page.locator('.workspace').evaluate(node => node.style.removeProperty('--task-width'));
    await page.setViewportSize({width:410,height:800});
    await click('#drawer-open');
    await checkPlacement();
    if (process.env.SUPERA_CAPTURE) await page.screenshot({path:'rsi-mobile-'+lang+'.png'});
    await click(open);
    await root.locator('.rsi-start').waitFor();
    await page.setViewportSize({width:1280,height:800});
    assert.equal(await root.locator('.rsi-scores').count(),1);
    assert.equal(await root.locator('select').count(),0);
    if(process.env.SUPERA_CAPTURE) await page.screenshot({path:'rsi-'+lang+'.png'});
    assert.match(await root.locator('[data-trend=down] .rsi-advice').innerText(),/Review state/);
    assert.match(await root.locator('.rsi-delta.loss').first().innerText(),/2\.5/);
    await root.locator('.rsi-queue .rsi-group summary').first().click();
    await root.locator('.rsi-queue .rsi-sub summary').first().click();
    await root.locator('.rsi-queue').getByText('codebase mr get').first().waitFor();
    await click('.pm-close');
    await click('#open-settings');
    await click('#general-tab');
    assert.ok(await page.locator('#rsi-enabled').isChecked());
    await page.locator('#rsi-enabled').uncheck();
    await click('#settings-close');
    await page.reload();
    await page.locator('.session-row[data-session-id="t1"]').waitFor();
    assert.ok(await page.locator(open).isHidden());
    await click('#open-settings');
    await click('#general-tab');
    await page.locator('#rsi-enabled').check();
    await click('#settings-close');
    await click('.session-row[data-session-id="t1"]');
    await click(open);
    await page.setViewportSize({width:410,height:800});
    await root.locator('.rsi-retry').waitFor();
    assert.ok(await root.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await page.setViewportSize({width:1280,height:800});
    await click('.rsi-retry');
    await root.locator('[data-rsi=harness]').selectOption('claude');
    await root.locator('[data-rsi=model]').selectOption('selected');
    const before=writes.length;
    await click('.rsi-confirm');
    await page.locator('.rsi-stream strong').waitFor({state:'attached'});
    assert.equal(created[0].harness,'claude');
    assert.equal(created[0].initialModel,'selected');
    assert.deepEqual(actions,['retry']);
    if(await page.locator('#chat-tab').isVisible()) await click('#chat-tab');
    await page.locator('.rsi-stream button').waitFor();
    Object.assign(control.runs[0],{phase:'completed',checkpoint:144,completed:24,decision:'pending',
      evaluation:example.evaluation,dailyScore:example.dailyScore});
    await page.locator('.rsi-stream[data-trend=down] .rsi-report').waitFor();
    await click('.session-row[data-session-id="t1"]');
    await click('#rsi-last-chat');
    await page.locator('.rsi-stream .rsi-report').waitFor();
    assert.match(await page.locator('.rsi-stream').innerText(),/Review state/);
    await page.locator('.rsi-intent').selectOption({index:1});
    if(process.env.SUPERA_CAPTURE) await page.screenshot({path:'stream-'+lang+'.png'});
    assert.equal(await draft.inputValue(),'');
    await click('.rsi-stream button');
    await page.waitForFunction(()=>document.getElementById('route-draft').value.includes('Demo · 4 bit'));
    assert.match(await draft.inputValue(),/Review state/);
    assert.match(await draft.inputValue(),/学习率|learning rate/);
    assert.match(await draft.inputValue(),/35\/40/);
    const edited='Unsaved changes';
    await draft.fill(edited);
    await click('.rsi-stream button');
    assert.equal(await draft.inputValue(),edited);
    assert.deepEqual(writes.slice(before),['/api/personal-model/control','/api/sessions']);
    assert.deepEqual(errors,[]);
  } finally {
    if (errors.length) console.error(errors);
    await page.close();
  }
}
try {
  for (const lang of ['zh-CN', 'en']) await check(lang);
  console.log('RSI history, visibility, model selection, stream and drafts passed');
} finally {
  await browser.close();
  await server.close();
}
