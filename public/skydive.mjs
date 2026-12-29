import { bindPopover } from './controls.mjs';
import { t } from './i18n.mjs';

function latestAssistantReply() {
  const history = document.getElementById('chat-history');
  if (!history) return '';
  const candidates = history.querySelectorAll(
    'article[data-role="assistant"] .msg-body, .message.assistant .message-body, .chat-assistant, [data-role="assistant"]',
  );
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const text = (candidates[i].innerText || candidates[i].textContent || '').trim();
    if (text) return text.slice(0, 2000);
  }
  return '';
}

function activeSessionTitle() {
  const heading = document.querySelector('#session-bar h1, #session-title, .session-title');
  const title = (heading?.textContent || '').trim();
  return title ? `SuperA · ${title.slice(0, 48)}` : 'SuperA';
}

export function installSkyDive(request) {
  const trigger = document.getElementById('skydive-toggle');
  const panel = document.getElementById('skydive-panel');
  if (!trigger || !panel) return null;

  const dot = trigger.querySelector('.skydive-dot');
  const badge = document.getElementById('skydive-mode-badge');
  const meta = document.getElementById('skydive-meta');
  const feedback = document.getElementById('skydive-feedback');
  const refreshBtn = document.getElementById('skydive-refresh');
  const startBtn = document.getElementById('skydive-start');
  const restartBtn = document.getElementById('skydive-restart');
  const stopBtn = document.getElementById('skydive-stop');
  const pinBtn = document.getElementById('skydive-pin-reply');
  const previewBtn = document.getElementById('skydive-preview');
  const noteBtn = document.getElementById('skydive-note');
  const clearBtn = document.getElementById('skydive-clear');

  let busy = false;
  let lastStatus = null;

  const setFeedback = text => {
    if (!text) {
      feedback.hidden = true;
      feedback.textContent = '';
      return;
    }
    feedback.hidden = false;
    feedback.textContent = text;
  };

  const applyStatus = st => {
    lastStatus = st;
    if (!st || !st.installed) {
      trigger.hidden = true;
      return;
    }
    trigger.hidden = false;
    const state = st.activeMode || 'idle';
    if (dot) dot.dataset.state = state;
    badge.dataset.state = state;
    badge.textContent = state === 'skydive'
      ? t('运行中')
      : (state === 'standalone' ? 'Lightfield' : t('未启动'));

    if (st.running) {
      const parts = [`SkyDive ${t('运行中')} · PID ${st.pid}`];
      if (st.toolMode) parts.push(t('工具模式'));
      parts.push(t(st.speakEnabled ? '语音开' : '语音关'));
      meta.textContent = parts.join(' · ');
    } else if (st.standaloneRunning) {
      meta.textContent = `Lightfield · PID ${st.pid}`;
    } else if (st.launcherAvailable) {
      meta.textContent = t('本机已安装 SkyDive，点击即可通过终端拉起（保留录屏权限）。');
    } else {
      meta.textContent = t('独立 Lightfield CLI 已就绪，无需启动 SkyDive 即可弹卡。');
    }

    startBtn.hidden = Boolean(st.running || !st.launcherAvailable);
    restartBtn.hidden = Boolean(!st.running || !st.launcherAvailable);
    stopBtn.hidden = Boolean(!st.running && !st.standaloneRunning);
    previewBtn.disabled = busy || !st.cliAvailable;
    noteBtn.disabled = busy || (!st.running && !st.standaloneRunning && !st.cliAvailable);
    pinBtn.disabled = busy || (!st.running && !st.standaloneRunning && !st.cliAvailable);
    clearBtn.disabled = busy || (!st.running && !st.standaloneRunning);
  };

  const refresh = async () => {
    refreshBtn.setAttribute('aria-busy', 'true');
    try {
      const st = await request('/api/skydive/status', { headers: { 'X-SuperA-Local': '1' } });
      applyStatus(st);
    } catch {
      trigger.hidden = true;
    } finally {
      refreshBtn.removeAttribute('aria-busy');
    }
  };

  const runAction = async (action, extra = {}, label = '') => {
    if (busy) return;
    busy = true;
    if (lastStatus) applyStatus(lastStatus);
    setFeedback(label ? t(label) : t('执行中…'));
    try {
      const res = await request('/api/skydive/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-SuperA-Local': '1' },
        body: JSON.stringify({ action, ...extra }),
      });
      if (res?.status) applyStatus(res.status);
      else await refresh();
      setFeedback(res?.ok ? t('已完成。') : `${t('失败')}：${res?.error || 'unknown'}`);
    } catch (err) {
      setFeedback(err?.message || t('请求失败'));
    } finally {
      busy = false;
      if (lastStatus) applyStatus(lastStatus);
    }
  };

  bindPopover(trigger, panel, 'rail', () => {
    setFeedback('');
    void refresh();
  });

  refreshBtn.addEventListener('click', () => {
    setFeedback('');
    void refresh();
  });
  startBtn.addEventListener('click', () => void runAction('start', {}, '正在通过 Terminal.app 启动 SkyDive…'));
  restartBtn.addEventListener('click', () => void runAction('restart', {}, '正在重启 SkyDive…'));
  stopBtn.addEventListener('click', () => void runAction('stop', {}, '正在停止 SkyDive…'));
  previewBtn.addEventListener('click', () => void runAction('preview', {}, '正在播放 Lightfield 试映…'));
  noteBtn.addEventListener('click', () => void runAction('note', {}, '切换桌面便签…'));
  clearBtn.addEventListener('click', () => void runAction('clear', {}, '正在清空桌面浮层…'));
  pinBtn.addEventListener('click', () => {
    const text = latestAssistantReply();
    if (!text) {
      setFeedback(t('当前会话还没有可上屏的助理回复。'));
      return;
    }
    void runAction('card', { title: activeSessionTitle(), text }, '正在渲染到桌面卡片…');
  });

  void refresh();
  return { refresh };
}
