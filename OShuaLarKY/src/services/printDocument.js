function escaped(value = '') {
  return String(value).replace(/[&<>\'\"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
}

function questionParts(question) {
  return question?.question_type === 'group' ? (question.subquestions || []) : question ? [question] : [];
}

function printableContent(part, number, options) {
  const content = part.content_html || `<p>${escaped(part.content_text || '')}</p>`;
  const document = new DOMParser().parseFromString(`<body>${content}</body>`, 'text/html');
  const body = document.body;

  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let textNode;
  while ((textNode = walker.nextNode())) {
    if (!textNode.textContent.trim()) continue;
    textNode.textContent = textNode.textContent.replace(/^\s*\d+(?:\s*\(\s*\d+\s*\))?\s*[.、．)]\s*/, '');
    break;
  }

  if (options?.length) body.querySelectorAll('ul.options, ol.options').forEach(node => node.remove());

  const isBlank = node => !node.textContent.replace(/[\s\u00a0\u200b]/g, '')
    && !node.querySelector('img, audio, video, table, iframe, svg, input');
  body.querySelectorAll('div').forEach(node => {
    if (isBlank(node)) node.remove();
  });

  body.querySelectorAll('br').forEach(br => {
    let sibling = br.nextSibling;
    while (sibling && ((sibling.nodeType === Node.ELEMENT_NODE && sibling.tagName === 'BR')
      || (sibling.nodeType === Node.TEXT_NODE && !sibling.textContent.trim()))) {
      const next = sibling.nextSibling;
      sibling.remove();
      sibling = next;
    }
  });

  const fakeOptions = options?.length && options.every(option => {
    const key = String(option.key || '').trim().toUpperCase();
    const text = String(option.text || '').trim().toUpperCase();
    return key && key === text;
  });
  if (options?.length && !fakeOptions) {
    const generatedOptions = `<span class="print-options">${options.map(option => `<span><b>${escaped(option.key)}</b> ${escaped(option.text)}</span>`).join('')}</span>`;
    const contentBlocks = [...body.querySelectorAll('p, div')].filter(node => !isBlank(node));
    const lastBlock = contentBlocks.at(-1);
    if (lastBlock) lastBlock.insertAdjacentHTML('beforeend', generatedOptions);
    else body.insertAdjacentHTML('beforeend', generatedOptions);
  }
  return body.innerHTML;
}

function normalizedText(value = '') {
  const parsed = new DOMParser().parseFromString(`<body>${value}</body>`, 'text/html');
  return parsed.body.textContent.replace(/[\s\u00a0\u200b]+/g, '');
}

function printQuestion(question, index) {
  const parts = questionParts(question);
  const item = (part, number, showOptions = true) => {
    const options = showOptions ? part.options_json : null;
    return `<div class="print-question-line"><b>${escaped(number)}</b><div>${printableContent(part, number, options)}</div></div>`;
  };
  const n = index + 1;
  return `<article class="print-question">${question.question_type === 'group' ? item(question, n, false) : ''}${question.question_type === 'group' ? parts.map((part, i) => item(part, `${n}(${i + 1})`)).join('') : item(question, n)}</article>`;
}

function printAnswers(paper, startIndex = 0) {
  return paper.questions.map((question, i) => questionParts(question).map((part, j) => {
    const number = question.question_type === 'group' ? `${startIndex + i + 1}(${j + 1})` : startIndex + i + 1;
    const answer = part.answer_key || 'No key available';
    const explanation = part.explanation_html || '';
    const normalizedAnswer = normalizedText(answer);
    const duplicateAnswer = explanation && normalizedAnswer && normalizedAnswer === normalizedText(explanation);
    return `<div class="print-answer"><b>${escaped(number)}.</b>${duplicateAnswer ? '' : ` ${escaped(answer)}`}${explanation ? `<div class="print-explanation">${explanation}</div>` : ''}</div>`;
  }).join('')).join('');
}

export async function generatePrintDocument({ basket, answerMode, loadPaper, setError }) {
  const popup = window.open('', '_blank');
  if (!popup) {
    setError('Allow pop-ups to open the generated HTML document.');
    return;
  }
  // 这里document.write不好, 但不影响
  popup.document.write('<!doctype html><title>Preparing test papers…</title><p>Preparing your test papers…</p>');
  try {
    const papers = await Promise.all(basket.map(item => loadPaper(item.id)));
    const section = (title, body, cls = '') => `<section class="${cls}"><h1>${escaped(title)}</h1>${body}</section>`;
    let body;
    if (answerMode === 'questions') body = papers.map(p => section(p.exam?.title || 'Test paper', p.questions.map(printQuestion).join(''), 'questions-paper')).join('');
    else if (answerMode === 'answers') body = papers.map(p => section(p.exam?.title || 'Test paper', printAnswers(p), 'answers-paper')).join('');
    else if (answerMode === 'after') body = papers.map(p => section(p.exam?.title || 'Test paper', p.questions.map((q, i) => printQuestion(q, i) + printAnswers({ questions: [q] }, i)).join(''), 'questions-paper')).join('');
    else body = papers.map(p => section(p.exam?.title || 'Test paper', p.questions.map(printQuestion).join(''), 'questions-paper')).join('') + section('Keys', papers.map(p => `<h2>${escaped(p.exam?.title || 'Test paper')}</h2>${printAnswers(p)}`).join(''), 'answers-paper');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Test papers</title><style>body{max-width:900px;margin:32px auto;padding:0 24px;color:#222;font:16px/1.65 Arial,sans-serif}.questions-paper{margin-bottom:42px}.answers-paper{break-before:page}.print-question{margin:24px 0;break-inside:avoid}.print-question-line{display:flex;gap:8px}.print-question-line>div{min-width:0;flex:1}.print-question-line p{margin:0}.print-options{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:2px}.print-options span{white-space:nowrap}.print-answer{margin:12px 0}.print-explanation{margin-top:6px;padding:8px 12px;color:#555;background:#f2f3f5;border:1px solid #d9dce1;border-radius:4px}img{max-width:100% !important;width:auto !important;height:auto !important;max-height:none !important;object-fit:contain}@media print{body{margin:0;padding:0 4mm}.questions-paper+.questions-paper{break-before:page}.print-explanation{print-color-adjust:exact;-webkit-print-color-adjust:exact}}</style></head><body>${body}</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    popup.location.replace(url);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    popup.document.body.textContent = error.message;
    setError(error.message);
  }
}
