import { safeReferenceText } from '../../public/extensions/context-excerpt.mjs';

export function excerpt(text, max) {
  if (typeof text !== 'string') return '';
  const clean = text.slice(0, 16000)
    .replace(/(?:^|\n)[ \t]*(\x60{3,}|~{3,})[\s\S]*?(?:\n[ \t]*\1|$)/g, '\n')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)|\[(?:图片|Image)\s*[×#]?\d+\]/gi, '')
    .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1')
    .replace(/@?(?:\/private)?\/tmp\/supera-\d+-[^\s，。！？；、]*/gu, '')
    .replace(/https?:\/\/[^\s，。！？]+/gi, '')
    .replace(/\*\*|__|\x60/g, '')
    .split('\n').filter(line => !/^\s*(?:\||\$ )/.test(line) && safeReferenceText(line))
    .join(' ').trim().replace(/\s+/g, ' ');
  const chars = Array.from(clean);
  return chars.length <= max ? clean : chars.slice(0, max - 1).join('') + '…';
}

// Pair visible messages only. A new question without a reply still counts.
// Callers keep source IDs local and select the turns needed for their task.
export function exchanges(messages) {
  const turns = [];
  let turn;
  for (const message of messages) {
    if (message.role === 'user') {
      turn = { id: message.id, question: excerpt(message.text, 240), reply: '' };
      turns.push(turn);
    } else if (turn && message.role === 'assistant') {
      const text = excerpt(message.text, 400);
      if (text) turn.reply = text;
    }
  }
  return turns.filter(t => t.question || t.reply);
}
