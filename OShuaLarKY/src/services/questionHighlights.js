export const HIGHLIGHT_COLORS = ['yellow', 'green', 'pink', 'blue'];

export function textFingerprint(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export function applyQuestionHighlights(root, highlights = []) {
  if (!root) return;
  root.querySelectorAll('[data-question-highlight]').forEach(mark => {
    mark.replaceWith(document.createTextNode(mark.textContent || ''));
  });
  root.normalize();

  const text = root.textContent || '';
  const fingerprint = textFingerprint(text);
  const valid = highlights.filter(item => HIGHLIGHT_COLORS.includes(item.color)
    && item.fingerprint === fingerprint
    && Number.isInteger(item.start) && Number.isInteger(item.end)
    && item.start >= 0 && item.end > item.start && item.end <= text.length);
  if (!valid.length) return;

  const boundaries = [...new Set(valid.flatMap(item => [item.start, item.end]))].sort((a, b) => a - b);
  const segments = [];
  for (let index = 0; index < boundaries.length - 1; index++) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    const winner = [...valid].reverse().find(item => item.start <= start && item.end >= end);
    if (winner) segments.push({ start, end, color: winner.color });
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    nodes.push({ node, start: offset, end: offset + node.textContent.length });
    offset += node.textContent.length;
  }

  for (const entry of nodes.reverse()) {
    const chunks = segments.filter(segment => segment.start < entry.end && segment.end > entry.start)
      .map(segment => ({ ...segment, from: Math.max(segment.start, entry.start) - entry.start, to: Math.min(segment.end, entry.end) - entry.start }))
      .reverse();
    for (const chunk of chunks) {
      const after = entry.node.splitText(chunk.to);
      const selected = entry.node.splitText(chunk.from);
      const mark = document.createElement('mark');
      mark.dataset.questionHighlight = chunk.color;
      mark.className = `question-highlight highlight-${chunk.color}`;
      selected.parentNode.insertBefore(mark, selected);
      mark.append(selected);
      void after;
    }
  }
}