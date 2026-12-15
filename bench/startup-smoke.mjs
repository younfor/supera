// Real SuperA modules with a scripted Codex startup, no accounts or agent input.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function checkWelcomeMotion(page) {
  const emblem = page.locator('#hub-welcome .hub-emblem');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Sample animation time, not wall time, so the first frame and the gaps
  // between branches are covered even on a slow CI machine.
  const coverage = await emblem.evaluate(svg => {
    const paths = [...svg.querySelectorAll('.hub-pulse')];
    const motions = paths.map(p => p.getAnimations()[0]);
    const duration = motions[0].effect.getTiming().duration;
    const positions = paths.map(() => new Set());
    for (const motion of motions) motion.pause();
    for (let i = 0; i <= 60; i++) {
      for (const motion of motions) motion.currentTime = duration * i / 60;
      const visible = paths.map((p, index) => {
        const style = getComputedStyle(p);
        if (Number(style.opacity) < .5) return false;
        positions[index].add(style.strokeDashoffset);
        return true;
      });
      if (!visible.some(Boolean)) return { darkFrame: i };
    }
    return positions.map(offsets => offsets.size > 1);
  });
  assert.deepEqual(coverage, [true, true, true]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await emblem.evaluate(svg => svg.getAnimations({ subtree: true }).length), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

async function start(scenario) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  page.setDefaultTimeout(6500);
  let ready = scenario === 'warm', prepared = false, claimed = false;
  const session = { id: 't1', title: 'Codex', cwd: '/demo', harness: 'codex', chat: true,
    createdAt: Date.now(), updatedAt: Date.now(), state: 'live' };
  const router = { configured: false };
  const harnesses = [{ id: 'codex', label: 'Codex', available: true }];
  const plans = [], attempts = [], errors = [], terminalInput = [];
  const question = '今天怎么样';
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => {
    if (new URL(socket.url()).searchParams.get('sessionId') !== 't1') errors.push('wrong session');
    socket.onMessage(m => { if (typeof m !== 'string') terminalInput.push(m); });
    socket.send(JSON.stringify({ type:'status', status:'attached' }));
    socket.send(Buffer.from('Sign in with ChatGPT'));
  });
  await page.route('**/*', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/') return route.fulfill({ contentType:'text/html', body:html });
    if (!path.startsWith('/api/')) return route.continue();
    const ok = json => route.fulfill({ json });
    switch (path) {
      case '/api/sessions': return ok({ harnesses, router, defaultCwd:'/demo', canPrepareCodex:!claimed,
        sessions:prepared ? [session] : [], startupCodex:prepared && !claimed ? session : null });
      case '/api/startup/codex':
        if (prepared || req.headers()['x-supera-local'] !== '1' || req.postData() !== '{}') errors.push('bad warmup');
        prepared = true;
        return ok({ session });
      case '/api/sessions/t1/chat': return ok({
        status: ready ? 'ready' : 'starting', messages: [],
        timeline: ready && scenario === 'native' ? [{ id: 'turn-1', status: 'completed' }] : [],
      });
      case '/api/route/plan': {
        const body = req.postDataJSON();
        plans.push(body);
        return ok({ mode:'model', action:body.currentOnly ? 'continue' : 'create', sessionId:body.currentOnly ? 't1' : undefined,
          title:question, routeId:'r' + plans.length, harness:'codex' });
      }
      case '/api/route/dispatch':
        claimed = true;
        attempts.push(req.postDataJSON().routeId);
        return ok({ session, ...(ready ? { delivery:'sent' } : { delivery:'draft', starting:true }) });
      default: return ok({});
    }
  });
  try {
    const preflight = page.waitForResponse(r => r.url().endsWith('/api/startup/codex'));
    await page.goto(server.url);
    await page.locator('#hub-welcome').waitFor();
    await preflight;
    assert.ok(prepared);
    if (scenario === 'warm') await checkWelcomeMotion(page);
    const terminal = page.locator('#terminal-panel');
    const editor = page.locator('#route-draft');
    if (scenario === 'native') {
      await terminal.waitFor();
      // The CLI was already used while setting up. Its history is visible
      // through timeline rather than messages on the inbox endpoint.
      const response = page.waitForResponse(r => r.url().endsWith('/chat?view=inbox'));
      ready = true;
      await response;
      await page.waitForTimeout(200);
      assert.ok(await terminal.isVisible());
      assert.deepEqual(attempts, []);
      assert.deepEqual(terminalInput, []);
      assert.deepEqual(errors, []);
      console.log('Codex first run · native history preserved');
      return;
    }
    if (scenario === 'login') {
      await terminal.waitFor();
      assert.deepEqual(attempts, []);
      ready = true;
      await page.locator('#hub-welcome').waitFor();
    }
    if (scenario === 'manual') {
      await editor.fill(question);
      const setup = page.locator('#startupCheck button');
      await setup.waitFor();
      assert.ok(await terminal.isHidden());
      await setup.click();
      await terminal.waitFor();
      assert.equal(await editor.inputValue(), question);
      assert.deepEqual(attempts, []);
      ready = true;
      await page.locator('#hub-welcome').waitFor();
      assert.equal(await editor.inputValue(), question);
    } else await editor.fill(question);
    await page.locator('#route-send').click();
    if (!ready) {
      await terminal.waitFor();
      assert.equal(await editor.inputValue(),question);
      if (scenario === 'cancel') await page.locator('#route-dismiss').click();
      ready = true;
      if (scenario === 'cancel') {
        await page.waitForTimeout(700);
        assert.equal(await editor.inputValue(),question);
        assert.equal(await page.locator('#route-resume').isVisible(),false);
      } else {
        await page.locator('#route-resume').waitFor();
        assert.deepEqual(attempts,['r1']);
        await Promise.all([
          page.waitForResponse(r => r.url().endsWith('/api/route/dispatch')),
          page.locator('#route-resume').click(),
        ]);
        await page.locator('#route-resume').waitFor({state:'hidden'});
        assert.equal(plans[1].currentSessionId, session.id);
        assert.equal(plans[1].currentCreatedAt, session.createdAt);
        assert.equal(plans[1].currentOnly,true);
      }
    }
    if (scenario !== 'cancel') await page.locator('#active-workspace').waitFor();
    assert.deepEqual(attempts,scenario === 'prompt' ? ['r1','r2'] : ['r1']);
    assert.ok(!plans[0].createOnly && plans.every(plan=>plan.text===question));
    assert.deepEqual(terminalInput,[]);
    assert.deepEqual(errors,[]);
    console.log('Codex first run · '+scenario+' passed');
  } catch (error) {
    console.error({ scenario, errors, prepared, claimed, attempts, plans });
    throw error;
  } finally { await page.close(); }
}
try {
  for (const scenario of ['warm','login','manual','native','prompt','cancel']) await start(scenario);
} finally { await browser.close(); await server.close(); }
