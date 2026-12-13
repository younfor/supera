export const apiVersion = 1;

// A native "done" status means the current turn is over. Only the lifecycle
// flag says the PTY itself has ended and can no longer receive input.
export function phase(task) {
  if (task.finished === true) return task.state === 'exited' ? 'exited' : 'completed';
  if (task.state === 'blocked' || task.state === 'waiting') return 'blocked';
  if (['done', 'ready', 'idle'].includes(task.state)) return 'idle';
  return 'working';
}

export function organizeSubtasks(tasks) {
  const waiting = [], running = [], idle = [], ended = [], archived = [];
  for (const task of tasks) {
    if (task.archived) { archived.push(task); continue; }
    switch (phase(task)) {
      case 'blocked': waiting.push(task); break;
      case 'working': running.push(task); break;
      case 'idle': idle.push(task); break;
      default: ended.push(task);
    }
  }
  ended.sort((a, b) => (b.ended || b.created) - (a.ended || a.created));
  const shown = Math.max(0, 3 - waiting.length);
  const sections = [
    ['更多运行中的任务', 'More running', running.slice(shown)],
    ['空闲', 'Idle', idle],
    ['已结束', 'Finished', ended],
    ['已归档', 'Archived', archived],
  ].filter(([, , items]) => items.length);
  const summary = [
    ['等待输入', 'Needs input', waiting], ['运行中', 'Running', running],
    ['空闲', 'Idle', idle], ['已结束', 'Finished', ended], ['已归档', 'Archived', archived],
  ].filter(([, , items]) => items.length);
  return {
    phase, sections,
    primary: waiting.concat(running.slice(0, shown)),
    ordered: waiting.concat(running, idle, ended, archived),
    tone: waiting.length ? 'blocked' : running.length ? 'running' : 'history',
    label: [0, 1].map(i => summary.map(group => group[i] + ' ' + group[2].length).join(' · ')),
  };
}

export function activate({ signal, register }) {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/extensions/subtask-lifecycle.css';
  document.head.append(css);
  signal.addEventListener('abort', () => css.remove(), { once: true });
  register(organizeSubtasks);
}
