import './style.css';

const FAV_DB_NAME = 'OShuaLarKY_FAV';
const CACHE_DB_NAME = 'OShuaLarKY_T';
const STORE = 'items';
const SUBJECTS = [
  { key: '408', name: '408' },
  { key: 'math1', name: 'Math I' },
  { key: '13', name: 'English I' }
];
const AUTH_TOKEN_KEY = 'ON_MyKPs_Token';
const PRINT_BASKET_KEY = 'OShuaLarKY_PRINT_BASKET';

function readPrintBasket() {
  try {
    const stored = JSON.parse(localStorage.getItem(PRINT_BASKET_KEY) || '[]');
    return Array.isArray(stored) ? stored.filter(item => item && item.id != null) : [];
  } catch { return []; }
}
function savePrintBasket() {
  try { localStorage.setItem(PRINT_BASKET_KEY, JSON.stringify(state.printBasket)); } catch { /* Storage may be unavailable or full. */ }
}

let state = {
  view: 'home', subject: '408', exams: [], paper: null, index: 0,
  answers: {}, submitted: {}, records: {}, startedAt: null, error: '', groupSplit: 42,
  answerSheetOpen: false, favoriteFilter: '', favoriteCategory: '', studyToolsOpen: false, randomCount: 10,
  printMode: false, printMenuOpen: false, printBasket: readPrintBasket(), printAnswerMode: 'bottom', paperSearch: ''
};

let saveTimer;
const imagePreloadCache = new Map();
const pendingRecordChanges = new Map();
let paperSelectionTimer;
let paperSelectionDrag = null;
let suppressPaperClickUntil = 0;

const root = document.querySelector('#root');
const isLocalhost =
  location.hostname === 'localhost' ||
  location.hostname === '127.0.0.1' ||
  location.hostname === '[::1]' ||
  location.hostname.endsWith('.localhost');

if ('serviceWorker' in navigator && !isLocalhost) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {});
  });
}
const api = async (action, params = {}) => {
  const query = new URLSearchParams({ action, ...params });
  const headers = {};
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (token) headers.Authorization = `KaoYanBiSheng ${token}`;
  const response = await fetch(`./api/index.php?${query}`, { headers });
  const payload = await response.json();
  if (response.status === 401) {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    state.view = 'login';
    render();
  }
  if (!response.ok || payload.error) throw new Error(payload.error || 'Request failed');
  return payload;
};

async function login(username, password) {
  const response = await fetch('./api/index.php?action=login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error || 'Login failed');
  localStorage.setItem(AUTH_TOKEN_KEY, payload.token);
}

function openDB(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function readFav(key) {
  const db = await openDB(FAV_DB_NAME);
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result?.value);
    request.onerror = () => reject(request.error);
  });
}
async function writeFav(key, value) {
  const db = await openDB(FAV_DB_NAME);
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put({ key, value });
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}
async function readCache(key) {
  const db = await openDB(CACHE_DB_NAME);
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result?.value);
    request.onerror = () => reject(request.error);
  });
}
async function writeCache(key, value) {
  const db = await openDB(CACHE_DB_NAME);
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put({ key, value });
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}
async function readQuestionRecords() {
  const db = await openDB(FAV_DB_NAME);
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result
      .filter(row => row.key.startsWith('question:'))
      .filter(row => ['favorite', 'answer', 'note', 'category', 'submitted', 'excluded', 'title'].some(key => row.value?.[key] !== undefined))
      .map(row => [row.key.slice('question:'.length), row.value]));
    request.onerror = () => reject(request.error);
  });
}
async function cachePaper(payload, examId) {
  const questionIds = [];
  const writeQuestion = async question => {
    const stored = { ...question };
    if (Array.isArray(stored.subquestions)) {
      stored.subquestionIds = stored.subquestions.map(part => String(part.id));
      delete stored.subquestions;
      await Promise.all(stored.subquestionIds.map(async id => {
        const part = question.subquestions.find(item => String(item.id) === id);
        return writeCache(`question:${id}`, part);
      }));
    }
    questionIds.push(String(question.id));
    await writeCache(`question:${question.id}`, stored);
  };
  for (const question of payload.questions || []) await writeQuestion(question);
  await writeCache(`paper-index:${examId}`, {
    exam: payload.exam,
    generated: Boolean(payload.generated),
    questionIds
  });
}
async function readCachedPaper(examId) {
  const index = await readCache(`paper-index:${examId}`);
  if (!index?.questionIds?.length) return null;
  const questions = await Promise.all(index.questionIds.map(id => readCache(`question:${id}`)));
  if (questions.some(question => !question)) return null;
  for (const question of questions) {
    if (!question.subquestionIds) continue;
    question.subquestions = await Promise.all(question.subquestionIds.map(id => readCache(`question:${id}`)));
  }
  return { exam: index.exam, generated: index.generated, questions };
}
async function loadLocal() {
  state.records = Object.fromEntries(await readQuestionRecords());
  await Promise.all(Object.entries(state.records).map(async ([id, record]) => {
    const cachedQuestion = await readCache(`question:${id}`);
    if (cachedQuestion) record.question = cachedQuestion;
  }));
}
function markRecordChange(id, changes) {
  const key = String(id);
  pendingRecordChanges.set(key, { ...(pendingRecordChanges.get(key) || {}), ...changes });
}
async function saveLocal(ids) {
  const recordIds = [...new Set((ids || []).map(id => String(id)))];
  await Promise.all(recordIds.map(async id => {
    const changes = pendingRecordChanges.get(id);
    if (!changes) return;
    const stored = await readFav(`question:${id}`) || {};
    const { question: ignoredQuestion, ...data } = { ...stored, ...changes };
    await writeFav(`question:${id}`, data);
    pendingRecordChanges.delete(id);
  }));
}
function scheduleSave(id) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveLocal([id]), 250);
}
function questionRecord(id) {
  state.records[id] ||= {};
  return state.records[id];
}
function favoriteRecords() {
  const query = state.favoriteFilter.trim().toLowerCase();
  return Object.entries(state.records).filter(([, record]) => {
    if (!record.favorite || (state.favoriteCategory && record.category !== state.favoriteCategory)) return false;
    if (!query) return true;
    const text = [record.title, record.note, record.category, record.question?.content_text].filter(Boolean).join(' ').toLowerCase();
    return text.includes(query);
  });
}
function escapeHTML(value = '') {
  return value.replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}
function paperSearchTerms() {
  return [...new Set(state.paperSearch.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean))];
}
function rankedExams() {
  const query = state.paperSearch.trim().toLocaleLowerCase();
  const terms = paperSearchTerms();
  return state.exams.map((exam, index) => {
    const title = String(exam.title || '');
    const normalizedTitle = title.toLocaleLowerCase();
    const matchedKeywords = terms.reduce((count, term) => count + Number(normalizedTitle.includes(term)), 0);
    return { exam, index, exact: Boolean(query) && normalizedTitle === query, matchedKeywords };
  }).filter(item => !terms.length || item.matchedKeywords > 0)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.matchedKeywords - a.matchedKeywords || a.index - b.index);
}
function highlightPaperTitle(title) {
  const text = String(title || '');
  const lower = text.toLocaleLowerCase();
  const ranges = [];
  paperSearchTerms().forEach(term => {
    let from = 0;
    while (from < lower.length) {
      const start = lower.indexOf(term, from);
      if (start < 0) break;
      ranges.push([start, start + term.length]);
      from = start + term.length;
    }
  });
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = ranges.reduce((result, range) => {
    const previous = result[result.length - 1];
    if (previous && range[0] <= previous[1]) previous[1] = Math.max(previous[1], range[1]);
    else result.push([...range]);
    return result;
  }, []);
  let cursor = 0;
  return merged.map(([start, end]) => {
    const html = `${escapeHTML(text.slice(cursor, start))}<mark class="paper-match">${escapeHTML(text.slice(start, end))}</mark>`;
    cursor = end;
    return html;
  }).join('') + escapeHTML(text.slice(cursor));
}
function imageUrlsFromHTML(html = '') {
  if (!html || typeof DOMParser === 'undefined') return [];
  const document = new DOMParser().parseFromString(html, 'text/html');
  const urls = new Set();
  document.querySelectorAll('img[src], img[data-src]').forEach(image => {
    const source = image.getAttribute('src') || image.getAttribute('data-src');
    if (!source || source.startsWith('data:')) return;
    try { urls.add(new URL(source, window.location.href).href); } catch { /* Ignore malformed image URLs. */ }
  });
  return [...urls];
}
function preloadImage(url) {
  if (imagePreloadCache.has(url)) return imagePreloadCache.get(url);
  const promise = new Promise(resolve => {
    const image = new Image();
    image.onload = image.onerror = () => resolve();
    image.src = url;
  });
  imagePreloadCache.set(url, promise);
  return promise;
}
function preloadQuestionImages(questions = []) {
  const urls = new Set();
  questions.flatMap(questionParts).forEach(question => {
    [question.content_html, question.explanation_html].forEach(html => imageUrlsFromHTML(html).forEach(url => urls.add(url)));
  });
  urls.forEach(url => preloadImage(url));
}
function preloadFavoriteImages() {
  favoriteRecords().forEach(([, record]) => {
    const question = record.question;
    if (!question) return;
    preloadQuestionImages([question]);
  });
}
function render() {
  const scrollPositions = ['.shell', '.practice-shell', '.basket-list']
    .map(selector => [selector, document.querySelector(selector)?.scrollTop])
    .filter(([, scrollTop]) => scrollTop !== undefined);
  const showPrintBasket = state.printMode && state.view !== 'login';
  root.classList.toggle('print-layout-active', showPrintBasket);
  root.innerHTML = (state.view === 'login' ? loginView() : state.view === 'home' ? homeView() : state.view === 'favorites' ? favoritesView() : practiceView()) + (showPrintBasket ? `<div id="printDivider" class="group-divider print-divider" role="separator" aria-label="Resize page and Test Paper Basket" tabindex="0"></div>${printBasketView()}` : '');
  scrollPositions.forEach(([selector, scrollTop]) => {
    const element = document.querySelector(selector);
    if (element) element.scrollTop = scrollTop;
  });
  preloadFavoriteImages();
  bindEvents();
  const progressBar = document.querySelector('#progressBar');
  const percent = state.view === 'practice' && state.paper?.questions?.length ? ((state.index + 1) / state.paper.questions.length) * 100 : 0;
  requestAnimationFrame(() => { progressBar.style.width = `${percent}%`; });
}
function loginView() {
  return `<main class="auth-shell"><form id="loginForm" class="auth-panel"><h1>Sign in</h1><label>Username<input name="username" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><p id="loginError" class="error" hidden></p><button class="primary" type="submit">Sign in</button></form></main>`;
}
function routeFromHash() {
  const parts = window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'favorites') return { view: 'favorites' };
  if (parts[0] === 'exercise' && parts[1]) return { view: 'practice', paperId: parts[1], index: Number(parts[2]) || 0, count: Number(parts[3]) || 10 };
  if (parts[0] === 'ques' && parts[1]) return { view: 'question', questionId: Number(parts[1]) };
  return { view: 'home' };
}
function writeRoute(route, replace = false) {
  const hash = route.view === 'favorites' ? '#/favorites' : route.view === 'practice' ? `#/exercise/${route.paperId}/${route.index}${route.count ? `/${route.count}` : ''}` : route.view === 'question' ? `#/ques/${route.questionId}` : '#/';
  const method = replace ? 'replaceState' : 'pushState';
  window.history[method]({ ...route }, '', `${window.location.pathname}${window.location.search}${hash}`);
}
function navigate(view) {
  state.view = view;
  writeRoute({ view });
  render();
}
function homeView() {
  const ranked = rankedExams();
  const examCards = ranked.map(({ exam }) => `<article class="paper-card ${state.printBasket.some(item => String(item.id) === String(exam.id)) ? 'in-basket' : ''}" data-paper-card="${escapeHTML(String(exam.id))}" data-paper-title="${escapeHTML(String(exam.title || ''))}">${state.printMode ? `<label class="paper-select"><input type="checkbox" data-add-paper="${escapeHTML(String(exam.id))}" ${state.printBasket.some(item => String(item.id) === String(exam.id)) ? 'checked' : ''} aria-label="Add ${escapeHTML(String(exam.title || ''))} to Test Paper Basket"></label>` : ''}<button class="paper-open" data-exam="${escapeHTML(String(exam.id))}"><span data-paper-title-text>${highlightPaperTitle(exam.title)}</span><small>${exam.time_minutes || 0} min, ${exam.total_score || 0} points</small></button></article>`).join('');
  const countText = state.paperSearch.trim() ? `${ranked.length} matching / ${state.exams.length} available` : `${state.exams.length} available`;
  return `<header class="topbar"><div class="brand"><b>OShuaLarKY</b></div><div class="topbar-actions"><div class="more-wrap"><button id="moreBtn" class="quiet" aria-expanded="${state.printMenuOpen}">More ▾</button>${state.printMenuOpen ? `<div class="more-menu"><label><input id="printModeToggle" type="checkbox" ${state.printMode ? 'checked' : ''}> Print Mode</label></div>` : ''}</div><button id="favoritesBtn" class="quiet">Favorites <span>${favoriteRecords().length}</span></button></div></header>
  <main class="shell"><section class="intro"><h1>Select a subject</h1></section>
  <section class="control-panel"><div class="subject-tabs">${SUBJECTS.map(s => `<button class="subject-tab ${state.subject === s.key ? 'active' : ''}" data-subject="${s.key}">${s.name}</button>`).join('')}</div><div class="generate-row"><label>Random questions <input id="randomCount" type="number" min="1" max="100" value="10"></label><button id="randomBtn" class="primary">Generate practice <span>↗</span></button></div></section>
  <div class="paper-search"><input id="paperSearch" type="search" value="${escapeHTML(state.paperSearch)}" placeholder="Search papers (space-separated keywords)" aria-label="Search test papers"></div>
  <section class="section-heading"><h2>${SUBJECTS.find(s => s.key === state.subject)?.name} papers</h2><span data-paper-count>${countText}</span></section>
  ${state.error ? `<p class="error">${escapeHTML(state.error)}</p>` : ''}<div class="paper-grid">${examCards || (state.exams.length ? '' : '<div class="empty">No papers available.</div>')}</div><div class="empty paper-search-empty" data-paper-search-empty ${ranked.length ? 'hidden' : ''}>No papers match those keywords.</div></main>`;
}
function printBasketView() {
  const papers = state.printBasket.map((paper, index) => `<li class="basket-item" draggable="true" data-basket-index="${index}"><span class="drag-handle" aria-hidden="true">⠿</span><span class="basket-paper-title">${escapeHTML(paper.title)}</span><button class="basket-remove quiet" data-remove-paper="${escapeHTML(String(paper.id))}" aria-label="Remove ${escapeHTML(paper.title)}">×</button></li>`).join('');
  const modes = [
    ['bottom', 'All keys at the very bottom'],
    ['after', 'All keys after the questions'],
    ['questions', 'Questions only'],
    ['answers', 'Answers only']
  ].map(([value, label]) => `<option value="${value}" ${state.printAnswerMode === value ? 'selected' : ''}>${label}</option>`).join('');
  return `<aside class="print-basket" aria-label="Test Paper Basket"><div class="basket-head"><div><h2>Test Paper Basket</h2><small>${state.printBasket.length} paper${state.printBasket.length === 1 ? '' : 's'}</small></div><button id="clearBasket" class="quiet" ${state.printBasket.length ? '' : 'disabled'}>Clear all</button></div><ol class="basket-list">${papers || '<li class="basket-empty">Select papers using the checkboxes.</li>'}</ol><div class="basket-options"><label for="printAnswerMode">Print contents</label><select id="printAnswerMode">${modes}</select></div><button id="generatePrintHtml" class="primary basket-print" ${state.printBasket.length ? '' : 'disabled'}>Print</button></aside>`;
}
function printableQuestion(question, index) {
  const parts = questionParts(question);
  const numberedBlock = (item, fallbackNumber, includeOptions = true, extraClass = '') => {
    const raw = questionContent(item);
    const leadingNumber = raw.match(/^\s*(\d+(?:\.\d+)?[.)、]?)\s*(?:&nbsp;|\s)*/i);
    const number = item.question_no || leadingNumber?.[1] || fallbackNumber;
    const content = raw.replace(/^\s*\d+(?:\.\d+)?[.)、]?\s*(?:&nbsp;|\s)*/i, '');
    return `<div class="print-question-line ${extraClass}"><span class="print-question-number">${escapeHTML(String(number))}</span><div class="print-question-body">${content}${includeOptions ? printableOptions(item) : ''}</div></div>`;
  };
  const parentNumber = question.question_no || index + 1;
  const material = question.question_type === 'group' ? numberedBlock(question, parentNumber, false, 'group-material-print') : '';
  const children = question.question_type === 'group'
    ? parts.map((part, partIndex) => `<section class="question-part">${numberedBlock(part, `${parentNumber}(${partIndex + 1})`)}</section>`).join('')
    : numberedBlock(question, parentNumber);
  return `<article class="print-question">${material}${children}</article>`;
}
function printableOptions(question) {
  if (!Array.isArray(question.options_json) || !question.options_json.length) return '';
  const redundant = option => String(option.text || '').trim().toLowerCase() === String(option.key || '').trim().toLowerCase();
  if (question.options_json.every(redundant)) return '';
  return `<div class="print-options">${question.options_json.map(option => `<span><b>${escapeHTML(option.key)}</b> ${escapeHTML(option.text)}</span>`).join('')}</div>`;
}
function printableAnswer(question, index) {
  const parts = questionParts(question);
  const number = question.question_no || index + 1;
  const answerFor = (part, label) => `<div class="print-answer"><b>${escapeHTML(String(label))}.</b> ${escapeHTML(part.answer_key || 'No key available')}${part.explanation_html ? `<div class="print-explanation"><b>Explanation:</b> ${part.explanation_html}</div>` : ''}</div>`;
  return `<article class="print-answer-question">${question.question_type === 'group' ? parts.map((part, partIndex) => answerFor(part, part.question_no || `${number}(${partIndex + 1})`)).join('') : answerFor(question, number)}</article>`;
}
function printSection(title, body, className = '') {
  return `<section class="print-paper ${className}"><h1>${escapeHTML(title)}</h1>${body}</section>`;
}
function buildPrintHTML(papers, mode) {
  const questions = papers.map(paper => printSection(paper.exam?.title || 'Test paper', (paper.questions || []).map(printableQuestion).join(''), 'questions-paper')).join('');
  const answersForPaper = paper => (paper.questions || []).map(printableAnswer).join('');
  let body = '';
  if (mode === 'questions') body = questions;
  else if (mode === 'answers') body = papers.map(paper => printSection(paper.exam?.title || 'Test paper', answersForPaper(paper), 'answers-paper')).join('');
  else if (mode === 'after') body = papers.map(paper => `${printSection(paper.exam?.title || 'Test paper', (paper.questions || []).map(printableQuestion).join(''), 'questions-paper')}${printSection(`${paper.exam?.title || 'Test paper'} — Answers`, answersForPaper(paper), 'answers-paper')}`).join('');
  else body = `${questions}${printSection('Answers', papers.map(paper => `<section class="paper-answers"><h2>${escapeHTML(paper.exam?.title || 'Test paper')}</h2>${answersForPaper(paper)}</section>`).join(''), 'answers-paper')}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Test papers</title><style>
    *{box-sizing:border-box}body{max-width:900px;margin:32px auto;padding:0 24px;color:#222;font:16px/1.65 Arial,sans-serif}.print-paper{margin:0 0 42px}.print-paper>h1{font-size:24px;border-bottom:2px solid #444;padding-bottom:8px}.print-question{margin:24px 0;break-inside:avoid}.print-question img,.print-explanation img{max-width:100%;height:auto}.print-question-line{display:flex;align-items:baseline;gap:6px}.print-question-number{flex:0 0 auto}.print-question-body{flex:1;min-width:0}.print-options{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:8px}.question-part{margin:16px 0}.print-answer-question{margin:16px 0;break-inside:avoid}.print-answer{margin:8px 0}.print-explanation{margin:6px 0 0 18px}.answers-paper{break-before:page}.group-material-print{margin:10px 0 18px;padding:12px;background:#f5f5f5}.paper-answers{margin:24px 0}@media print{body{max-width:none;margin:0;padding:0 4mm}.print-paper{margin-bottom:20px}.questions-paper+.questions-paper{break-before:page}.answers-paper{break-before:page}a{color:inherit;text-decoration:none}}
    </style></head><body>${body}</body></html>`;
}
async function loadPaperForPrint(examId) {
  const cached = await readCachedPaper(examId);
  if (cached) return cached;
  const payload = await api('paper', { exam_id: examId });
  await cachePaper(payload, examId);
  return payload;
}
async function generatePrintDocument() {
  const popup = window.open('', '_blank');
  if (!popup) { state.error = 'Allow pop-ups to open the generated HTML document.'; render(); return; }
  popup.document.write('<!doctype html><title>Preparing test papers…</title><p style="font:16px Arial;padding:24px">Preparing your test papers…</p>');
  try {
    const papers = await Promise.all(state.printBasket.map(item => loadPaperForPrint(item.id)));
    const html = buildPrintHTML(papers, state.printAnswerMode);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    popup.location.replace(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    popup.document.body.innerHTML = `<p style="font:16px Arial;padding:24px;color:#b33">${escapeHTML(error.message)}</p>`;
    state.error = error.message;
    render();
  }
}
function favoritesView() {
  const favorites = favoriteRecords().map(([id, record]) => {
    const content = record.question ? favoriteQuestionContent(record.question) : `<p class="missing-question">Question data is unavailable. Open the original paper once to refresh it.</p>`;
    return `<article class="favorite-card"><div class="favorite-question" data-favorite-id="${id}"><div class="favorite-meta"><strong>${escapeHTML(record.title || `Question ${id}`)}</strong><button class="remove-favorite quiet" data-remove-favorite="${id}">Remove</button></div>${content}${record.category ? `<p class="favorite-detail">Tag: ${escapeHTML(record.category)}</p>` : ''}${record.note ? `<p class="favorite-detail">Note: ${escapeHTML(record.note)}</p>` : ''}<button class="open-favorite" data-open-favorite="${id}">Open question</button></div></article>`;
  }).join('');
  return `<header class="topbar"><button id="backHome" class="back">←Back</button><div class="brand">Favorites <span>${favoriteRecords().length} / ${Object.values(state.records).filter(record => record.favorite).length}</span></div></header><main class="shell favorites-shell"><section class="intro"><h1>Favorites</h1></section><div class="favorite-filters"><input id="favoriteFilter" value="${escapeHTML(state.favoriteFilter)}" placeholder="Search question, note or tag"><select id="favoriteCategory"><option value="">All tags</option><option ${state.favoriteCategory === 'Important' ? 'selected' : ''}>Important</option><option ${state.favoriteCategory === 'Mistake' ? 'selected' : ''}>Mistake</option><option ${state.favoriteCategory === 'Mastered' ? 'selected' : ''}>Mastered</option></select></div><div class="favorites-list">${favorites || '<div class="empty">No matching saved questions.</div>'}</div></main>`;
}
function favoriteQuestionContent(question) {
  const options = Array.isArray(question.options_json) ? question.options_json.map(option => `<li><b>${escapeHTML(option.key)}</b> ${escapeHTML(option.text)}</li>`).join('') : '';
  let body = question.content_html || `<p>${escapeHTML(question.content_text || '')}</p>`;
  if (options) {
    body = body
      .replace(/<(ul|ol)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/(<p\b[^>]*>|<br\s*\/?>|\r?\n)\s*(?:[-*]\s*)?(?:<strong>|<b>|<em>)?\s*[A-H][.)]\s*[\s\S]*?(?=<br\s*\/?>|<\/p>|\r?\n|$)/gi, '$1');
  }
  const children = Array.isArray(question.subquestions) ? question.subquestions.map((part, index) => `<section class="favorite-subquestion"><h3>Question ${escapeHTML(String(part.question_no || index + 1))}</h3>${favoriteQuestionContent(part)}</section>`).join('') : '';
  return `<div class="favorite-content">${body}${options ? `<ul class="favorite-options">${options}</ul>` : ''}${children}</div>`;
}
function currentQuestion() { return state.paper?.questions?.[state.index]; }
function questionType(type) { return ({ single_choice: 'Single choice', multiple_choice: 'Multiple choice', subjective: 'Subjective', group: 'Group' }[type] || type); }
function answerValue(question) { return state.answers[question.id] || (question.question_type === 'multiple_choice' ? [] : ''); }
function questionParts(question) { return question.question_type === 'group' ? (question.subquestions || []) : [question]; }
function isQuestionSubmitted(question) { return questionParts(question).every(part => state.submitted[part.id]); }
function excludedOptions(question) { return questionRecord(question.id).excluded || []; }
function questionContent(question) {
  return question.content_html
    ? question.content_html
      .replace(/<div>\s*(?:&nbsp;|\u00a0)?\s*<\/div>/gi, '')
      .replace(/(?:\s*<br\s*\/?\s*>\s*){2,}/gi, '<br>')
      .replace(/<ul\s+class=["']options["'][\s\S]*?<\/ul>/gi, '')
    : `<p>${escapeHTML(question.content_text || '')}</p>`;
}
function renderQuestionPart(question, group = false) {
  const options = Array.isArray(question.options_json) ? question.options_json : [];
  const selected = answerValue(question);
  const submitted = state.submitted[question.id];
  const excluded = excludedOptions(question);
  const inputName = `answer-${question.id}`;
  const optionHTML = options.map(option => {
    const checked = Array.isArray(selected) ? selected.includes(option.key) : selected === option.key;
    const isExcluded = excluded.includes(option.key);
    const result = submitted ? (question.answer_key?.split(',').map(value => value.trim()).includes(option.key) ? 'correct' : checked ? 'wrong' : '') : '';
    return `<label class="option ${checked ? 'selected' : ''} ${isExcluded ? 'excluded' : ''} ${result}" data-option-id="${question.id}" data-option-key="${escapeHTML(option.key)}"><input type="${question.question_type === 'multiple_choice' ? 'checkbox' : 'radio'}" name="${inputName}" value="${escapeHTML(option.key)}" ${checked ? 'checked' : ''} ${isExcluded ? 'disabled' : ''}> <b>${escapeHTML(option.key)}</b><span>${escapeHTML(option.text)}</span></label>`;
  }).join('');
  const answer = question.answer_key || 'No answer available';
  const controls = question.question_type === 'group' ? '' : options.length ? `<div class="options">${optionHTML}</div>` : `<textarea data-answer-id="${question.id}" placeholder="Write your answer...">${escapeHTML(selected)}</textarea>`;
  const result = question.question_type === 'group' ? '' : submitted ? `<div class="answer-box ${submitted.correct ? 'good' : 'bad'}"><b>${submitted.correct ? 'Correct' : 'Check your answer'}</b><span>Key: ${escapeHTML(answer)}</span>${question.explanation_html ? `<div>${question.explanation_html}</div>` : ''}</div>` : '';
  return `<section class="${group ? 'subquestion' : ''}"><div class="question-content">${questionContent(question)}</div>${controls}${result}</section>`;
}
function practiceView() {
  const question = currentQuestion();
  if (!question) return `<main class="shell"><button id="backHome" class="quiet">← Back</button><div class="empty">This practice set has no questions.</div></main>`;
  const total = state.paper.questions.length;
  const percent = Math.round(((state.index + 1) / total) * 100);
  const submitted = isQuestionSubmitted(question);
  const parts = questionParts(question);
  const questionCard = question.question_type === 'group'
    ? `<div class="group-layout" style="--group-split:${state.groupSplit}%"><div class="group-material">${renderQuestionPart(question)}</div><div class="group-divider" data-group-divider role="separator" aria-label="Resize group question panes" tabindex="0"></div><div class="group-questions">${parts.map(part => renderQuestionPart(part, true)).join('')}</div></div>`
    : renderQuestionPart(question);
  const answerSheet = state.answerSheetOpen ? `<div class="sheet-backdrop" data-close-sheet><section class="answer-sheet" role="dialog" aria-modal="true"><div class="sheet-head"><h2>Answer sheet</h2><button id="closeSheet" class="quiet">×</button></div><div class="sheet-grid">${state.paper.questions.map((item, itemIndex) => { const itemParts = questionParts(item); const done = isQuestionSubmitted(item); const answered = itemParts.some(part => { const value = state.answers[part.id]; return Array.isArray(value) ? value.length > 0 : String(value || '').trim().length > 0; }); const correct = done && itemParts.every(part => state.submitted[part.id]?.correct); const result = done ? (correct ? 'correct' : 'wrong') : answered ? 'answered' : 'unanswered'; return `<button class="sheet-number ${result}" data-sheet-index="${itemIndex}">${item.question_no || itemIndex + 1}</button>`; }).join('')}</div><div class="sheet-legend"><span><i class="unanswered"></i>Unanswered</span><span><i class="answered"></i>Answered</span><span><i class="correct"></i>Correct</span><span><i class="wrong"></i>Incorrect</span></div></section></div>` : '';
  const record = questionRecord(question.id);
  const paperTitle = state.paper.generated ? 'Random practice' : state.paper.exam.title;
  const studyTools = state.studyToolsOpen || record.favorite ? `<aside class="study-tools"><label>Category <select id="category"><option value="">Uncategorized</option><option ${record.category === 'Important' ? 'selected' : ''}>Important</option><option ${record.category === 'Mistake' ? 'selected' : ''}>Mistake</option><option ${record.category === 'Mastered' ? 'selected' : ''}>Mastered</option></select></label><label class="note-label">Note <input id="note" value="${escapeHTML(record.note || '')}" placeholder="Add a note"></label></aside>` : '';
  return `<header class="topbar"><button id="backHome" class="back">←Back</button><div class="paper-title">${escapeHTML(paperTitle)} <span>${state.index + 1} / ${total}</span></div><div class="topbar-actions"><button id="bookmarkBtn" class="bookmark quiet ${record.favorite ? 'active' : ''}">${record.favorite ? 'Bookmarked' : 'Bookmark'}</button><button id="answerSheetBtn" class="quiet">Answer sheet</button></div></header><main class="practice-shell ${question.question_type === 'group' ? 'group-practice' : ''}"><div class="practice-head"><p class="eyebrow">${questionType(question.question_type)}, ${question.points || parts.reduce((sum, part) => sum + Number(part.points || 0), 0)} points</p></div><article class="question-card">${questionCard}</article>${studyTools}<div class="practice-actions"><button id="prevBtn" class="quiet" ${state.index === 0 ? 'disabled' : ''}>← Previous</button>${submitted ? '<span class="saved-answer">Answer recorded</span>' : '<button id="checkBtn" class="primary">Submit answer ↗</button>'}<button id="nextBtn" class="primary" ${state.index === total - 1 ? 'disabled' : ''}>Next →</button></div></main>${answerSheet}`;
}
async function loadExams() {
  state.error = '';
  try {
    const cacheKey = `exams:${state.subject}`;
    const cached = await readCache(cacheKey);
    if (Array.isArray(cached)) {
      state.exams = cached;
    } else {
      state.exams = (await api('exams', { subject: state.subject })).exams || [];
      await writeCache(cacheKey, state.exams);
    }
  } catch (error) { state.error = error.message; state.exams = []; }
  render();
}
async function openPaper(examId, random = false, targetIndex = 0, updateHistory = true) {
  try {
    const randomCount = Number(document.querySelector('#randomCount')?.value || state.randomCount || 10);
    state.randomCount = randomCount;
    const cached = random ? null : await readCachedPaper(examId);
    const payload = cached || (random ? await api('random', { subject: state.subject, count: randomCount }) : await api('paper', { exam_id: examId }));
    if (!cached) await cachePaper(payload, random ? `random:${Date.now()}` : examId);
    state.paper = payload; state.view = 'practice'; state.index = Math.min(Math.max(targetIndex, 0), payload.questions.length - 1); state.answers = {}; state.submitted = {}; state.startedAt = Date.now(); state.studyToolsOpen = false;
    payload.questions.flatMap(questionParts).forEach(question => {
      const saved = state.records[question.id];
      if (saved) {
        state.answers[question.id] = saved.answer;
        if (saved.submitted === true) state.submitted[question.id] = { correct: saved.correct };
      }
    });
    if (updateHistory) writeRoute({ view: 'practice', paperId: random ? 'random' : examId, index: state.index, count: random ? randomCount : undefined });
    preloadQuestionImages(payload.questions);
    render();
  } catch (error) { state.error = error.message; state.view = 'home'; render(); }
}
function collectAnswer(question) {
  if (question.question_type === 'subjective') return document.querySelector(`[data-answer-id="${question.id}"]`)?.value || '';
  const checked = [...document.querySelectorAll(`input[name="answer-${question.id}"]:checked`)].map(input => input.value);
  return question.question_type === 'multiple_choice' ? checked : checked[0] || '';
}
function isCorrect(question, value) {
  const expected = (question.answer_key || '').split(',').map(value => value.trim()).filter(Boolean).sort();
  const actual = (Array.isArray(value) ? value : [value]).map(value => value.trim()).filter(Boolean).sort();
  return expected.length > 0 && expected.join('|') === actual.join('|');
}
function saveAnswerDraft(question) {
  const value = collectAnswer(question);
  state.answers[question.id] = value;
  const changes = { answer: value, submitted: false, updatedAt: new Date().toISOString() };
  Object.assign(questionRecord(question.id), changes);
  markRecordChange(question.id, changes);
  scheduleSave(question.id);
}
async function toggleExcluded(question, key) {
  const record = questionRecord(question.id);
  const excluded = new Set(record.excluded || []);
  if (excluded.has(key)) excluded.delete(key);
  else {
    excluded.add(key);
    const value = answerValue(question);
    state.answers[question.id] = Array.isArray(value) ? value.filter(item => item !== key) : value === key ? '' : value;
  }
  const changes = { excluded: [...excluded], answer: state.answers[question.id], updatedAt: new Date().toISOString() };
  Object.assign(record, changes);
  markRecordChange(question.id, changes);
  await saveLocal([question.id]);
  render();
}
function setPaperSelection(examId, selected, updateCard = true) {
  const id = String(examId);
  const selectedBefore = state.printBasket.some(item => String(item.id) === id);
  if (selected && !selectedBefore) {
    const exam = state.exams.find(item => String(item.id) === id);
    if (exam) state.printBasket.push({ ...exam });
  } else if (!selected && selectedBefore) {
    state.printBasket = state.printBasket.filter(item => String(item.id) !== id);
  }
  savePrintBasket();
  if (updateCard) {
    document.querySelectorAll('[data-paper-card]').forEach(card => {
      if (card.dataset.paperCard !== id) return;
      card.classList.toggle('in-basket', selected);
      const checkbox = card.querySelector('[data-add-paper]');
      if (checkbox) checkbox.checked = selected;
    });
  }
}
function bindEvents() {
  document.querySelector('#loginForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const error = form.querySelector('#loginError');
    button.disabled = true;
    error.hidden = true;
    try {
      await login(form.elements.username.value, form.elements.password.value);
      state.view = 'home';
      await loadExams();
    } catch (loginError) {
      error.textContent = loginError.message;
      error.hidden = false;
    } finally { button.disabled = false; }
  });
  document.querySelectorAll('[data-subject]').forEach(button => button.onclick = () => { state.subject = button.dataset.subject; loadExams(); });
  document.querySelector('#paperSearch')?.addEventListener('input', event => {
    state.paperSearch = event.target.value;
    const grid = document.querySelector('.paper-grid');
    const ranked = rankedExams();
    const matches = new Set(ranked.map(({ exam }) => String(exam.id)));
    grid.querySelectorAll('[data-paper-card]').forEach(card => { card.hidden = !matches.has(card.dataset.paperCard); });
    ranked.forEach(({ exam }) => {
      const card = [...grid.querySelectorAll('[data-paper-card]')].find(item => item.dataset.paperCard === String(exam.id));
      if (!card) return;
      card.querySelector('[data-paper-title-text]').innerHTML = highlightPaperTitle(exam.title);
      grid.append(card);
    });
    document.querySelector('[data-paper-count]').textContent = state.paperSearch.trim()
      ? `${ranked.length} matching / ${state.exams.length} available`
      : `${state.exams.length} available`;
    document.querySelector('[data-paper-search-empty]').hidden = ranked.length > 0 || state.exams.length === 0;
    grid.hidden = ranked.length === 0 && state.exams.length > 0;
  });
  document.querySelectorAll('[data-exam]').forEach(button => button.onclick = () => openPaper(button.dataset.exam));
  document.querySelector('#moreBtn')?.addEventListener('click', () => { state.printMenuOpen = !state.printMenuOpen; render(); });
  document.querySelector('#printModeToggle')?.addEventListener('change', event => { state.printMode = event.target.checked; state.printMenuOpen = false; render(); });
  document.querySelectorAll('[data-add-paper]').forEach(input => input.addEventListener('change', () => {
    setPaperSelection(input.dataset.addPaper, input.checked, false);
    render();
  }));
  const paperGrid = document.querySelector('.paper-grid');
  if (paperGrid && state.printMode) {
    paperGrid.addEventListener('click', event => {
      if (performance.now() < suppressPaperClickUntil) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
    paperGrid.addEventListener('pointerdown', event => {
      const card = event.target.closest('[data-paper-card]');
      if (!card || (event.pointerType === 'mouse' && event.button !== 0)) return;
      clearTimeout(paperSelectionTimer);
      const pointerId = event.pointerId;
      const startX = event.clientX;
      const startY = event.clientY;
      let active = true;
      let didDragSelect = false;
      const finish = () => {
        if (!active) return;
        active = false;
        clearTimeout(paperSelectionTimer);
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onEnd);
        document.removeEventListener('pointercancel', onCancel);
        if (didDragSelect) {
          paperSelectionDrag = null;
          document.body.classList.remove('paper-drag-selecting');
          suppressPaperClickUntil = performance.now() + 120;
          setTimeout(render, 0);
        }
      };
      const onMove = moveEvent => {
        if (moveEvent.pointerId !== pointerId || !active) return;
        if (!didDragSelect && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > 10) {
          finish();
          return;
        }
        if (!didDragSelect) return;
        moveEvent.preventDefault();
        const hovered = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest('[data-paper-card]');
        if (hovered) setPaperSelection(hovered.dataset.paperCard, paperSelectionDrag.selected);
      };
      const onEnd = endEvent => { if (endEvent.pointerId === pointerId) finish(); };
      const onCancel = cancelEvent => { if (cancelEvent.pointerId === pointerId) finish(); };
      document.addEventListener('pointermove', onMove, { passive: false });
      document.addEventListener('pointerup', onEnd);
      document.addEventListener('pointercancel', onCancel);
      paperSelectionTimer = setTimeout(() => {
        if (!active) return;
        didDragSelect = true;
        paperSelectionDrag = { selected: !state.printBasket.some(item => String(item.id) === card.dataset.paperCard) };
        document.body.classList.add('paper-drag-selecting');
        setPaperSelection(card.dataset.paperCard, paperSelectionDrag.selected);
      }, 450);
    });
  }
  document.querySelectorAll('[data-remove-paper]').forEach(button => button.addEventListener('click', () => {
    const id = String(button.dataset.removePaper);
    state.printBasket = state.printBasket.filter(item => String(item.id) !== id);
    savePrintBasket();
    render();
  }));
  document.querySelector('#clearBasket')?.addEventListener('click', () => { state.printBasket = []; savePrintBasket(); render(); });
  document.querySelector('#printAnswerMode')?.addEventListener('change', event => { state.printAnswerMode = event.target.value; });
  document.querySelector('#generatePrintHtml')?.addEventListener('click', generatePrintDocument);
  document.querySelectorAll('[data-basket-index]').forEach(item => {
    item.addEventListener('dragstart', event => { event.dataTransfer.setData('text/plain', item.dataset.basketIndex); event.dataTransfer.effectAllowed = 'move'; item.classList.add('dragging'); });
    item.addEventListener('dragend', () => item.classList.remove('dragging'));
    item.addEventListener('dragover', event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; });
    item.addEventListener('drop', event => {
      event.preventDefault();
      const from = Number(event.dataTransfer.getData('text/plain'));
      const to = Number(item.dataset.basketIndex);
      if (from === to || Number.isNaN(from) || Number.isNaN(to)) return;
      const [moved] = state.printBasket.splice(from, 1);
      state.printBasket.splice(to, 0, moved);
      savePrintBasket();
      render();
    });
  });
  document.querySelector('#favoritesBtn')?.addEventListener('click', () => navigate('favorites'));
  document.querySelectorAll('[data-remove-favorite]').forEach(button => button.addEventListener('click', async () => { if (!window.confirm('Remove this favorite?')) return; const id = Number(button.dataset.removeFavorite); const changes = { favorite: false }; Object.assign(questionRecord(id), changes); markRecordChange(id, changes); await saveLocal([id]); render(); }));
  document.querySelector('#randomBtn')?.addEventListener('click', () => openPaper(null, true));
  document.querySelector('#backHome')?.addEventListener('click', () => navigate('home'));
  document.querySelectorAll('[data-open-favorite]').forEach(button => button.addEventListener('click', () => { openPaperFromFavorite(Number(button.dataset.openFavorite)); }));
  document.querySelector('#favoriteFilter')?.addEventListener('input', event => { state.favoriteFilter = event.target.value; const query = state.favoriteFilter.trim().toLowerCase(); document.querySelectorAll('[data-favorite-id]').forEach(item => { const record = questionRecord(item.dataset.favoriteId); const text = [record.title, record.note, record.category, record.question?.content_text].filter(Boolean).join(' ').toLowerCase(); item.closest('.favorite-card').hidden = Boolean(query) && !text.includes(query); }); });
  document.querySelector('#favoriteCategory')?.addEventListener('change', event => { state.favoriteCategory = event.target.value; render(); });
  document.querySelectorAll('[data-answer-id]').forEach(field => field.addEventListener('input', () => { const question = questionParts(currentQuestion()).find(part => String(part.id) === field.dataset.answerId); if (question) saveAnswerDraft(question); }));
  document.querySelectorAll('input[name^="answer-"]').forEach(field => field.addEventListener('change', () => { const id = field.name.replace('answer-', ''); const question = questionParts(currentQuestion()).find(part => String(part.id) === id); if (question) saveAnswerDraft(question); }));
  document.querySelectorAll('[data-option-id]').forEach(option => {
    let pressTimer;
    let longPressed = false;
    const question = questionParts(currentQuestion()).find(part => String(part.id) === option.dataset.optionId);
    const finishPress = () => { clearTimeout(pressTimer); pressTimer = null; };
    option.addEventListener('pointerdown', () => {
      longPressed = false;
      pressTimer = setTimeout(() => {
        longPressed = true;
        if (question) toggleExcluded(question, option.dataset.optionKey);
      }, 500);
    });
    option.addEventListener('pointerup', finishPress);
    option.addEventListener('pointerleave', finishPress);
    option.addEventListener('pointercancel', finishPress);
    option.addEventListener('contextmenu', event => event.preventDefault());
    option.addEventListener('click', event => {
      if (option.classList.contains('excluded')) {
        event.preventDefault();
        if (question) toggleExcluded(question, option.dataset.optionKey);
      } else if (longPressed) {
        event.preventDefault();
      }
    });
  });
  document.querySelector('#bookmarkBtn')?.addEventListener('click', async () => { const question = currentQuestion(); const record = questionRecord(question.id); const changes = { favorite: !record.favorite, title: `${state.paper.generated ? 'Random practice' : state.paper.exam.title} - Question ${question.question_no || state.index + 1}` }; Object.assign(record, changes); state.studyToolsOpen = record.favorite; record.question = question; markRecordChange(question.id, changes); await saveLocal([question.id]); render(); });
  document.querySelector('#checkBtn')?.addEventListener('click', async () => { const question = currentQuestion(); const parts = questionParts(question); const changedIds = []; for (const part of parts) { const value = collectAnswer(part); if (!value.length) continue; const correct = isCorrect(part, value); state.answers[part.id] = value; state.submitted[part.id] = { correct }; const changes = { answer: value, correct, submitted: true, updatedAt: new Date().toISOString() }; Object.assign(questionRecord(part.id), changes); markRecordChange(part.id, changes); changedIds.push(part.id); } if (changedIds.length) { await saveLocal(changedIds); render(); } });
  document.querySelector('#prevBtn')?.addEventListener('click', () => { if (state.index > 0) { state.index--; writeRoute({ view: 'practice', paperId: state.paper.exam?.id || 'random', index: state.index, count: state.paper.generated ? state.randomCount : undefined }); render(); } });
  document.querySelector('#nextBtn')?.addEventListener('click', () => { if (state.index < state.paper.questions.length - 1) { state.index++; writeRoute({ view: 'practice', paperId: state.paper.exam?.id || 'random', index: state.index, count: state.paper.generated ? state.randomCount : undefined }); render(); } });
  document.querySelector('#category')?.addEventListener('change', async event => { const id = currentQuestion().id; const changes = { category: event.target.value }; Object.assign(questionRecord(id), changes); markRecordChange(id, changes); await saveLocal([id]); });
  document.querySelector('#note')?.addEventListener('input', event => { const id = currentQuestion().id; const changes = { note: event.target.value }; Object.assign(questionRecord(id), changes); markRecordChange(id, changes); scheduleSave(id); });
  document.querySelector('#note')?.addEventListener('blur', () => saveLocal([currentQuestion().id]));
  document.querySelector('#answerSheetBtn')?.addEventListener('click', () => { state.answerSheetOpen = true; render(); });
  document.querySelector('#closeSheet')?.addEventListener('click', () => { state.answerSheetOpen = false; render(); });
  document.querySelector('[data-close-sheet]')?.addEventListener('click', event => { if (event.target === event.currentTarget) { state.answerSheetOpen = false; render(); } });
  document.querySelectorAll('[data-sheet-index]').forEach(button => button.addEventListener('click', () => { state.index = Number(button.dataset.sheetIndex); state.answerSheetOpen = false; writeRoute({ view: 'practice', paperId: state.paper.exam?.id || 'random', index: state.index, count: state.paper.generated ? state.randomCount : undefined }); render(); }));
  const divider = document.querySelector('[data-group-divider]');
  if (divider) {
    let dragging = false;
    const updateSplit = event => {
      if (!dragging) return;
      const layout = divider.parentElement.getBoundingClientRect();
      const landscape = window.matchMedia('(orientation: landscape)').matches;
      const position = landscape ? event.clientX - layout.left : event.clientY - layout.top;
      const size = landscape ? layout.width : layout.height;
      state.groupSplit = Math.max(20, Math.min(80, (position / size) * 100));
      divider.parentElement.style.setProperty('--group-split', `${state.groupSplit}%`);
    };
    divider.addEventListener('pointerdown', event => { dragging = true; divider.setPointerCapture(event.pointerId); });
    divider.addEventListener('pointermove', updateSplit);
    divider.addEventListener('pointerup', () => { dragging = false; });
    divider.addEventListener('pointercancel', () => { dragging = false; });
  }
  const printDivider = document.querySelector('#printDivider');
  if (printDivider) {
    let dragging = false;
    const updateLayout = event => {
      if (!dragging) return;
      const bounds = root.getBoundingClientRect();
      if (window.matchMedia('(max-width: 800px)').matches) {
        const height = Math.max(220, Math.min(bounds.bottom - event.clientY, bounds.height * 0.65));
        root.style.setProperty('--basket-height', `${height}px`);
      } else {
        const basketWidth = Math.max(240, Math.min(bounds.right - event.clientX, bounds.width * 0.55));
        root.style.setProperty('--basket-width', `${basketWidth}px`);
      }
    };
    printDivider.addEventListener('pointerdown', event => { dragging = true; printDivider.setPointerCapture(event.pointerId); event.preventDefault(); });
    printDivider.addEventListener('pointermove', updateLayout);
    printDivider.addEventListener('pointerup', () => { dragging = false; });
    printDivider.addEventListener('pointercancel', () => { dragging = false; });
  }
}
async function openPaperFromFavorite(questionId) {
  const detail = questionRecord(questionId).title || '';
  const exam = state.exams.find(item => detail.startsWith(`${item.title} -`));
  if (!exam) { state.error = 'Open the original paper to view this question.'; render(); return; }
  await openPaper(exam.id);
  const index = state.paper.questions.findIndex(question => Number(question.id) === Number(questionId) || question.subquestions?.some(part => Number(part.id) === Number(questionId)));
  state.index = Math.max(0, index);
  writeRoute({ view: 'question', questionId });
  render();
}
async function restoreRoute() {
  const route = routeFromHash();
  if (route.view === 'favorites' || route.view === 'home') { state.view = route.view; render(); return; }
  if (route.view === 'practice' && route.paperId !== 'random') {
    await openPaper(route.paperId, false, route.index, false);
    return;
  }
  if (route.view === 'practice' && route.paperId === 'random') {
    state.randomCount = route.count;
    await openPaper(null, true, route.index, false);
    return;
  }
  if (route.view === 'question') {
    await openPaperFromFavorite(route.questionId);
    return;
  }
  state.view = 'home';
  render();
}
window.addEventListener('popstate', restoreRoute);
window.addEventListener('hashchange', restoreRoute);
loadLocal().then(async () => {
  if (!localStorage.getItem(AUTH_TOKEN_KEY)) { state.view = 'login'; render(); return; }
  await loadExams();
  await restoreRoute();
}).catch(error => { state.error = error.message; state.view = 'login'; render(); });
