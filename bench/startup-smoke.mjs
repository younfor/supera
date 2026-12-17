// Real SuperA modules with a scripted Codex startup, no accounts or agent input.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const server = await serve();
const browser = await chromium.launch({ channel: 'chrome', headless: true });

// Check painted light outside the 3.2-unit dots, even when the page can't animate.
async function checkBeaconHalos(emblem) {
  const png = await emblem.screenshot();
  const contrasts = await emblem.evaluate(async (svg, data) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const { width, height } = svg.viewBox.baseVal;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);
    return [...svg.querySelectorAll('.hub-node')].map(node => {
      const x = node.x.baseVal.value, y = node.y.baseVal.value;
      const halo = ctx.getImageData(x + 6, y, 1, 1).data;
      const background = ctx.getImageData(x + 12, y, 1, 1).data;
      return Math.max(...halo.map((value, i) => Math.abs(value - background[i])));
    });
  }, png.toString('base64'));
  assert.equal(contrasts.length, 3);
  assert.ok(contrasts.every(value => value > 15), 'Expected three glowing nodes, got ' + contrasts);
}

async function checkWelcomeMotion(page) {
  const emblem = page.locator('#hub-welcome .hub-emblem');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Sample animation time, not wall time, so the first frame and the gaps
  // between branches are covered even on a slow CI machine.
  const coverage = await emblem.evaluate(svg => {
    if ([...svg.querySelectorAll('.hub-node')].some(node => node.getAnimations().length)) {
      throw new Error('Route beacons must stay fixed when the pulse arrives');
    }
    const paths = [...svg.querySelectorAll('.hub-pulse')];
    const layers = paths.map(p => [...p.querySelectorAll('use')]);
    for (const [index, pulse] of paths.entries()) {
      const branch = pulse.previousElementSibling.getAttribute('href');
      const glow = getComputedStyle(pulse.querySelector('.hub-glow'));
      const core = getComputedStyle(pulse.querySelector('.hub-core'));
      if (glow.filter === 'none' || glow.stroke === core.stroke ||
          !(parseFloat(core.strokeDasharray) <= 1) || !pulse.querySelector('.hub-tail') ||
          layers[index].some(layer => layer.getAttribute('href') !== branch)) return { brokenLight: index };
    }
    const motions = paths.map(p => p.getAnimations()[0]);
    const duration = motions[0].effect.getTiming().duration;
    const positions = paths.map(() => new Set());
    for (const motion of motions) motion.pause();
    for (let i = 0; i <= 60; i++) {
      for (const motion of motions) motion.currentTime = duration * i / 60;
      const visible = paths.map((p, index) => {
        const style = getComputedStyle(p);
        if (Number(style.opacity) < .5) return false;
        if (layers[index].some(layer => getComputedStyle(layer).strokeDashoffset !== style.strokeDashoffset)) {
          throw new Error('The glow and its trail separated on branch ' + index);
        }
        positions[index].add(style.strokeDashoffset);
        return true;
      });
      if (!visible.some(Boolean)) return { darkFrame: i };
    }
    return positions.map(offsets => offsets.size > 1);
  });
  assert.deepEqual(coverage, [true, true, true]);
  await checkBeaconHalos(emblem);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await emblem.evaluate(svg => svg.getAnimations({ subtree: true }).length), 0);
  await checkBeaconHalos(emblem);
  assert.ok(await emblem.evaluate(svg => [...svg.querySelectorAll('.hub-pulse')].some(pulse => {
    const style = getComputedStyle(pulse);
    return Number(style.opacity) > .5 && style.strokeDasharray !== 'none' && parseFloat(style.strokeDashoffset) < 0;
  })));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
}

async function start(scenario) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  page.setDefaultTimeout(6500);
  let ready = scenario === 'warm', prepared = false, claimed = false, attachments = 0;
  const session = { id: 't1', title: 'Codex', cwd: '/demo', harness: 'codex', chat: true,
    createdAt: Date.now(), updatedAt: Date.now(), state: 'live' };
  const router = { configured: false };
  const harnesses = [{ id: 'codex', label: 'Codex', available: true }];
  const plans = [], attempts = [], errors = [], terminalInput = [];
  const question = '今天怎么样';
  const threadId = '01901234-1234-789a-8cde-123456789abc';
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket('**/*', socket => {
    ++attachments;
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
      case '/api/codex/models': return ok({ models: [{ id: 'demo', label: 'Test model' }] });
      case '/api/startup/codex':
        if (prepared || req.headers()['x-supera-local'] !== '1' || req.postData() !== '{}') errors.push('bad warmup');
        prepared = true;
        return ok({ session });
      case '/api/sessions/t1/chat': return ok({
        status: ready ? 'ready' : 'starting', messages: [], ...(ready && { threadId }),
        timeline: ready && ['native', 'external'].includes(scenario) ? [{ id: 'turn-1', status: 'completed' }] : [],
      });
      case '/api/route/plan': {
        const body = req.postDataJSON();
        plans.push(body);
        return ok({ mode:'model', action:body.currentOnly ? 'continue' : 'create', sessionId:body.currentOnly ? 't1' : undefined,
          title:question, routeId:'r' + plans.length, harness:'codex' });
      }
      case '/api/route/dispatch':
        claimed = true;
        if (scenario === 'approval' && !ready) session.state = 'blocked';
        attempts.push(req.postDataJSON());
        return ok({ session, ...(ready ? { delivery:'sent' } : {
          delivery:'draft', starting:scenario !== 'approval', waitingFor:'codex-startup',
        }) });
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
    const chat = page.locator('#chat-tab[aria-selected=true]');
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
    } else {
      if (['create', 'terminal', 'reopen'].includes(scenario)) await page.locator('#new-session').click();
      await editor.fill(question);
      if (scenario === 'create') {
        await page.locator('#active-model-toggle').click();
        await page.locator('#quick-options').getByText('Test model').click();
        assert.equal(await editor.inputValue(), question);
      }
    }
    await page.locator('#route-send').click();
    if (!ready) {
      await page.locator('#route-draft-hint').filter({ hasText: /自动发送/ }).waitFor();
      assert.equal(await editor.inputValue(), question);
      assert.ok(await chat.isVisible(), 'first send must open Chat without switching tabs');
      if (scenario === 'approval') {
        await page.locator('.awaiting-confirmation #terminal-panel').waitFor();
        assert.equal(await page.locator('#route-draft-state').textContent(), '等待终端确认');
      } else {
        assert.ok(await terminal.isHidden());
        assert.equal(attachments, 0);
        assert.equal(await page.locator('#route-draft-state').textContent(), '正在启动 Codex…');
      }
      if (scenario === 'create' && process.env.SUPERA_CAPTURE) await page.screenshot({ path: 'codex-starting.png' });
      if (scenario === 'cancel') await page.locator('#route-dismiss').click();
      if (scenario === 'terminal' || scenario === 'chat') {
        await page.locator('#route-takeover').click();
        await terminal.waitFor();
      }
      if (scenario === 'chat') await page.locator('#chat-tab').click();
      if (scenario === 'reopen') {
        await page.locator('#new-session').click();
        await page.locator('.session-row[data-session-id=t1]').click();
        await chat.waitFor();
      }
      if (scenario === 'edit') await editor.fill('另一条草稿');
      if (scenario === 'revert') {
        await editor.fill('已编辑');
        await editor.fill(question);
      }
      ready = true;
      if (scenario === 'approval') {
        await page.waitForResponse(r => r.url().endsWith('/chat?view=inbox'));
        await page.waitForTimeout(120);
        assert.equal(attempts.length, 1);
        session.state = 'idle';
      }
      if (['cancel', 'edit', 'revert', 'external', 'reopen'].includes(scenario)) {
        await page.waitForTimeout(1100);
        assert.equal(await editor.inputValue(),scenario === 'edit' ? '另一条草稿' : question);
        if (scenario === 'cancel') assert.equal(await page.locator('#route-resume').isVisible(), false);
      } else {
        await page.locator('#route-handoff').waitFor({state:'hidden'});
        assert.equal(await editor.inputValue(), '');
        if (scenario === 'terminal') assert.ok(await terminal.isVisible());
        else {
          assert.ok(await chat.isVisible());
          assert.ok(await terminal.isHidden());
        }
        if (['create', 'prompt'].includes(scenario)) assert.equal(attachments, 0);
      }
    }
    await page.locator('#active-workspace').waitFor();
    const expected = [{ routeId: 'r1' }];
    if (['prompt', 'create', 'approval', 'chat', 'terminal'].includes(scenario)) expected.push({ routeId: 'r1', startupThreadId: threadId });
    assert.deepEqual(attempts, expected);
    assert.equal(plans.length, 1);
    assert.equal(Boolean(plans[0].createOnly), ['create', 'terminal', 'reopen'].includes(scenario));
    assert.equal(plans[0].initialModel, scenario === 'create' ? 'demo' : undefined);
    assert.equal(plans[0].text, question);
    assert.deepEqual(terminalInput,[]);
    assert.deepEqual(errors,[]);
    console.log('Codex first run · '+scenario+' passed');
  } catch (error) {
    console.error({ scenario, errors, prepared, claimed, attempts, plans });
    throw error;
  } finally { await page.close(); }
}
try {
  for (const scenario of ['create','warm','login','manual','native','prompt','approval','terminal','chat','cancel','edit','revert','external','reopen']) await start(scenario);
} finally { await browser.close(); await server.close(); }
