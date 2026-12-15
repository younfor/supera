import { ui, translateLabel } from './i18n.mjs';
import { icon } from './controls.mjs';
import { durationLabel } from './workspace.mjs';

const activityNames = {
  command: '执行命令', edit: '修改文件', tool: '调用工具', agent: '协作任务',
  search: '搜索网页', image: '查看图片', generate: '生成图片', open: '打开网页', find: '页内查找',
  grep: '搜索文件', read: '读取文件', list: '查看目录',
};
const activityStates = {
  completed: '已完成', inProgress: '进行中', interrupted: '已中断', failed: '失败', declined: '已拒绝',
};
const stepNames = {
  command: '运行', read: '读取', edit: '修改', search: '搜索', open: '打开', find: '查找',
  grep: '检索', list: '目录', tool: '调用', agent: '协作', image: '查看',
};
const stepIcons = { search: 'search', grep: 'search', find: 'search', open: 'open', command: 'command',
  read: 'file', edit: 'file', image: 'file', list: 'file' };

export function stepCountLabel(steps) {
  return steps?.length ? ' · ' + steps.reduce((n, step) => n + step.count, 0) + ' 步' : '';
}

export function turnSummary(turn) {
  const time = durationLabel(turn.durationMs);
  if (turn.progress?.length) {
    const state = ['failed', 'interrupted', 'declined'].includes(turn.status) && activityStates[turn.status];
    return ['处理过程', state, time].filter(Boolean).join(' · ');
  }
  return [activityStates[turn.status], time && '用时 ' + time].filter(Boolean).join('，') + stepCountLabel(turn.steps);
}

export function processLabel(steps, replying) {
  const step = steps?.at(-1);
  return step?.status === 'inProgress' && activityNames[step.kind] ? '正在' + activityNames[step.kind]
    : replying ? '正在回复' : '正在处理';
}

export function sameSteps(a, b) {
  return a === b || (a?.length === b?.length && (a || []).every((s, i) =>
    s.kind === b[i].kind && s.detail === b[i].detail && s.status === b[i].status && s.count === b[i].count));
}

function sameProgress(a, b) {
  return a === b || (a?.length === b?.length && (a || []).every((p, i) =>
    p.id === b[i].id && p.after === b[i].after && p.text === b[i].text));
}

// Offsets count visible rows, not tool calls. Keep unannounced work and
// consecutive updates, including a final update with no subsequent tools.
export function processGroups(steps = [], updates = []) {
  const groups = [];
  let start = 0;
  let update;
  for (const next of updates) {
    if (update || next.after > start) groups.push({ update, steps: steps.slice(start, next.after) });
    update = next;
    start = next.after;
  }
  if (update || start < steps.length) groups.push({ update, steps: steps.slice(start) });
  return groups;
}

export function sameTrace(a, b) {
  return a === b || (a != null && b != null && a.startedAt === b.startedAt && a.completedAt === b.completedAt && a.durationMs === b.durationMs &&
    a.answerId === b.answerId && a.status === b.status && a.summary === b.summary && sameProgress(a.progress, b.progress) && sameSteps(a.steps, b.steps));
}

function stepState(list) {
  if (!list) return;
  return {
    all: list.classList.contains('all-steps'),
    expanded: new Map([...list.querySelectorAll('.step-detail[aria-expanded=true]')].map(b => [b.dataset.index, b.textContent])),
  };
}

export function createActivityView({ element, markdown }) {
  function stepList(steps, state) {
    const list = element('ul', 'steps');
    function row(step, index) {
      const item = element('li', 'step');
      item.dataset.kind = step.kind;
      if (step.status) item.dataset.state = step.status;
      const label = (step.detail && stepNames[step.kind]) || activityNames[step.kind];
      item.append(icon(stepIcons[step.kind] || 'tool'), ui(element('span', 'step-name'), label));
      if (step.detail) {
        const text = element('button', 'step-detail', step.detail);
        text.type = 'button';
        text.dataset.index = String(index);
        text.title = step.detail;
        text.setAttribute('aria-expanded', String(state?.expanded.get(String(index)) === step.detail));
        text.addEventListener('click', () => text.setAttribute('aria-expanded', String(text.getAttribute('aria-expanded') !== 'true')));
        item.append(text);
      }
      if (step.count > 1) item.append(element('span', 'step-count', '×' + step.count));
      if (step.status && step.status !== 'completed') item.append(ui(element('span', 'step-status'), activityStates[step.status]));
      return item;
    }

    const earlier = Math.max(0, steps.length - 6);
    if (earlier) {
      const more = element('li', 'step-more');
      const toggle = element('button', '');
      toggle.type = 'button';
      let count = 0;
      for (let i = 0; i < earlier; i++) count += steps[i].count;
      let loaded = false;
      function expand(show) {
        if (show && !loaded) {
          const fragment = document.createDocumentFragment();
          for (let i = 0; i < earlier; i++) fragment.append(row(steps[i], i));
          more.after(fragment);
          loaded = true;
        }
        list.classList.toggle('all-steps', show);
        toggle.setAttribute('aria-expanded', String(show));
        ui(toggle, show ? '收起较早的步骤' : '显示前 ' + count + ' 步');
      }
      toggle.addEventListener('click', () => expand(!list.classList.contains('all-steps')));
      more.append(toggle);
      list.append(more);
      expand(state?.all || false);
    }
    for (let i = earlier; i < steps.length; i++) list.append(row(steps[i], i));
    return list;
  }

  function disclosure(type, label, expanded, build) {
    const details = element('details', type);
    details.append(ui(element('summary', ''), label));
    function populate() {
      if (!details.open) return;
      details.removeEventListener('toggle', populate);
      details.append(build());
    }
    if (expanded) {
      details.open = true;
      populate();
    } else details.addEventListener('toggle', populate);
    return details;
  }

  function summary(text, expanded) {
    return disclosure('thinking-summary', '思考摘要', expanded, () => {
      const body = element('div', 'chat-message-body');
      markdown(body, text);
      return body;
    });
  }
  function capture(root) {
    if (!root) return;
    const groups = new Map();
    for (const group of root.querySelectorAll('.progress-stage')) {
      groups.set(group.dataset.update, { open: group.querySelector('details')?.open, list: stepState(group.querySelector('.steps')) });
    }
    return { groups, list: groups.size ? null : stepState(root.matches('.steps') ? root : root.querySelector('.steps')) };
  }

  function timeline(steps, updates, state) {
    if (!updates?.length) return stepList(steps, state?.list);
    const stages = element('div', 'progress-stages');
    for (const { update, steps: actions } of processGroups(steps, updates)) {
      const stage = element('div', 'progress-stage');
      stage.dataset.update = update?.id || '';
      const saved = state?.groups.get(stage.dataset.update);
      if (update) {
        const body = element('div', 'chat-message-body');
        markdown(body, update.text);
        stage.append(body);
      }
      if (actions.length > 2) {
        const last = actions.at(-1);
        const count = actions.reduce((n, s) => n + s.count, 0);
        const toggle = disclosure('stage-actions', count + ' 项操作', saved?.open, () => stepList(actions, saved?.list));
        const preview = [activityNames[last.kind], last.detail].filter(Boolean).join(' ');
        toggle.firstChild.append(ui(element('span', 'stage-last'), preview, '', [translateLabel(activityNames[last.kind]), last.detail].filter(Boolean).join(' ')));
        stage.append(toggle);
      } else if (actions.length) stage.append(stepList(actions, saved?.list));
      stages.append(stage);
    }
    return stages;
  }

  function history(steps, label, expanded, previous, updates) {
    const state = capture(previous);
    return disclosure('turn-details', label, expanded, () => timeline(steps, updates, state));
  }

  // Polls and stream fragments arrive independently. While the disclosure
  // is closed, keep only the latest values. Growing text never rebuilds steps.
  const live = new WeakMap();
  function paint(details) {
    const data = live.get(details);
    if (!data) return;
    const { content, steps, text, updates, latest } = data;
    const preview = latest?.text || updates?.at(-1)?.text || '';
    if (preview !== data.previewText) {
      if (preview) {
        if (!data.preview) {
          data.preview = element('div', 'progress-preview');
          details.before(data.preview);
        }
        markdown(data.preview, preview);
      } else {
        data.preview?.remove();
        data.preview = null;
      }
      data.previewText = preview;
    }
    if (!details.open) return;
    if (text !== data.paintedText) {
      if (text) {
        if (!data.body) {
          data.body = element('div', 'chat-message-body');
          content.prepend(data.body);
        }
        markdown(data.body, text);
      } else {
        data.body?.remove();
        data.body = null;
      }
      data.paintedText = text;
    }
    if (!sameSteps(data.paintedSteps, steps) || !sameProgress(data.paintedUpdates, updates)) {
      const state = capture(data.list) || data.state;
      data.list?.remove();
      data.list = steps?.length || updates?.length ? timeline(steps, updates, state) : null;
      if (data.list) content.append(data.list);
      data.paintedUpdates = updates;
      data.paintedSteps = steps;
    }
    if (latest?.text && !updates?.some(update => update.id === latest.id)) {
      if (!data.tail) data.tail = element('div', 'chat-message-body progress-tail');
      if (data.tailText !== latest.text) markdown(data.tail, latest.text);
      data.tailText = latest.text;
      if (content.lastChild !== data.tail) content.append(data.tail);
    } else data.tail?.remove();
    if (text || steps?.length || updates?.length || latest?.text) {
      data.placeholder?.remove();
      data.placeholder = null;
    } else if (!data.placeholder) {
      data.placeholder = ui(element('span', 'awaiting-steps'), '任务已开始，等待下一条进展。');
      content.append(data.placeholder);
    }
  }
  function onToggle(event) { paint(event.currentTarget); }
  function progress(details, steps, text, previous, updates, latest) {
    let data = live.get(details);
    if (!data) {
      data = { content: details.querySelector('.live-content'), state: capture(previous) };
      live.set(details, data);
      details.addEventListener('toggle', onToggle);
    }
    data.updates = updates;
    data.latest = latest;
    data.steps = steps;
    data.text = text;
    paint(details);
  }
  function reset(details) {
    details.removeEventListener('toggle', onToggle);
    live.get(details)?.preview?.remove();
    live.delete(details);
    details.querySelector('.live-content').replaceChildren();
  }
  return { summary, history, progress, reset };
}
