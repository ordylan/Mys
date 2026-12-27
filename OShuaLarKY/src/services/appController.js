import { computed, reactive } from 'vue';
import { disable as disableDarkReader, enable as enableDarkReader } from 'darkreader';
import { api, hasAuthToken, login } from './apiAuth.js';
import { cacheExams, cachePaper, cacheQuestion, cacheRandomQuestions, loadLocalRecords, loadWordFavorites, readCachedExams, readCachedPaper, readCachedQuestion, readCachedRandomQuestions, readCategories, readExamHistory, readPrintBasket, saveCategories, saveExamHistoryEntry, saveLocalRecords, savePrintBasket } from './localRecords.js';
import { generatePrintDocument as createPrintDocument } from './printDocument.js';
import { resolveMediaUrl, retryMediaResourceOnline } from './mediaUrl.js';
import { HIGHLIGHT_COLORS } from './questionHighlights.js';
import { restoreFavoriteWordCaches } from './wordLookup.js';

export const SUBJECTS = [{ key: '408', name: '408' }, { key: 'math1', name: 'Math I' }, { key: '13', name: 'English I' }, { key: 'liuji', name: 'CET 6' }];
const defaultCategories = ['Important', 'Mistake', 'Mastered'];

export function createAppController() {
  const state = reactive({
    view: 'home', subject: '408', exams: [], paper: null, paperHistoryId: '', examHistory: [], index: 0, openQuestionId: null, answers: {}, submitted: {}, records: {}, error: '',
    groupSplit: 42, answerSheetOpen: false, favoriteFilter: '', favoriteCategory: '', favoritesTab: 'favorites', favoritesScrollY: 0, restoreFavoritesPosition: false, questionReturnToFavorites: false,
    practiceReturnToQuestionId: null, practiceReturnToHistory: false, practiceFreshStart: false, practiceAttemptId: '', questionPracticeContext: null, practiceHiddenHighlightIds: {},
    homeScrollY: 0, homeScrollTop: 0, restoreHomePosition: false, practiceReturnToHome: false, categories: [...defaultCategories], studyToolsOpen: localStorage.getItem('OShuaLarKY_StudyToolsOpen') === 'true', randomCount: 10,
    printMode: false, cacheMode: false, cacheSelection: [], cacheProgress: null, printMenuOpen: false, printBasket: readPrintBasket(), printAnswerMode: 'bottom', paperSearch: '',
    loginError: '', loginBusy: false, loading: false, confirmDialog: null,
    darkMode: localStorage.getItem('OShuaLarKY_Dark') === 'true', syncBusy: false, syncMessage: '', settingsOpen: false,
    zoomLevel: Math.max(75, Math.min(150, Number(localStorage.getItem('OShuaLarKY_Zoom')) || 100))
  });
  const terms = computed(() => [...new Set(state.paperSearch.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean))]);
  const rankedExams = computed(() => {
    const query = state.paperSearch.trim().toLocaleLowerCase();
    return state.exams.map((exam, index) => {
      const title = String(exam.title || '').toLocaleLowerCase();
      const matchedKeywords = terms.value.reduce((n, term) => n + Number(title.includes(term)), 0);
      return { exam, index, exact: Boolean(query) && title === query, matchedKeywords };
    }).filter(row => !terms.value.length || row.matchedKeywords > 0)
      .sort((a, b) => Number(b.exact) - Number(a.exact) || b.matchedKeywords - a.matchedKeywords || a.index - b.index);
  });
  const lastAnsweredPaper = computed(() => state.examHistory.filter(item => item.lastAnsweredAt && !item.deletedAt)
    .sort((a, b) => (Date.parse(b.lastAnsweredAt) || 0) - (Date.parse(a.lastAnsweredAt) || 0))[0] || null);
  function questionSearchText(question) {
    if (!question || typeof question !== 'object') return '';
    const htmlText = [question.content_html, question.explanation_html].filter(Boolean).map(html => {
      if (typeof DOMParser !== 'undefined') return new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
      return String(html).replace(/<[^>]*>/g, ' ');
    }).join(' ');
    const options = Array.isArray(question.options_json) ? question.options_json.filter(Boolean).map(option => `${option.key || ''} ${option.text || ''}`).join(' ') : '';
    const subquestions = Array.isArray(question.subquestions) ? question.subquestions.map(questionSearchText).join(' ') : '';
    return [question.question_no, question.content_text, htmlText, options, subquestions].filter(Boolean).join(' ');
  }
  const favorites = computed(() => {
    const terms = state.favoriteFilter.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return Object.entries(state.records).filter(([, record]) => {
      if (!record.favorite || (state.favoriteCategory && record.category !== state.favoriteCategory)) return false;
      const searchable = [record.title, record.note, record.category, record.question?.tag, questionSearchText(record.question)]
        .filter(Boolean).join(' ').toLocaleLowerCase();
      return !terms.length || terms.every(term => searchable.includes(term));
    });
  });
  function answerHistory(id) {
    const record = state.records[id];
    if (!record) return [];
    const entries = record.answers?.length ? record.answers : record.answer !== undefined ? [{ answer: record.answer, submitted: record.submitted, correct: record.correct, updatedAt: record.updatedAt, submittedAt: record.submittedAt }] : [];
    return entries.map((storedEntry, index) => {
      const entry = storedEntry && typeof storedEntry === 'object' && !Array.isArray(storedEntry)
        ? { ...storedEntry, answer: answerEntryValue(storedEntry) }
        : { answer: storedEntry, submitted: false };
      return { id: String(id), entry, index, record, timestamp: entry.submittedAt || entry.updatedAt || record.updatedAt || record.submittedAt || '' };
    }).sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
  }
  function questionAccuracy(item) {
    const question = item?.question;
    if (!question) return 'Unfinished';
    const inContext = entry => !item.paperHistoryId || !entry.entry.paperHistoryId || entry.entry.paperHistoryId === item.paperHistoryId;
    if (question.question_type !== 'group') {
      const attempts = answerHistory(item.id).filter(inContext).filter(({ entry }) => entry.submitted && typeof entry.correct === 'boolean');
      if (!attempts.length) return 'Unfinished';
      return `${Math.round(attempts.filter(({ entry }) => entry.correct).length / attempts.length * 100)}%`;
    }
    const parts = question.subquestions || [];
    if (!parts.length) return 'Unfinished';
    const histories = parts.map(part => answerHistory(part.id).filter(inContext));
    const latestEntry = histories.flat().sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))[0];
    const latestAttempt = latestEntry?.entry.attemptId;
    const latestAnswers = histories.map(history => history.find(({ entry }) => latestAttempt
      ? entry.attemptId === latestAttempt
      : !entry.attemptId));
    if (latestAnswers.some(answer => !answer || !hasAnswerValue(answer.entry) || !answer.entry.submitted || typeof answer.entry.correct !== 'boolean')) return 'Unfinished';
    return `${Math.round(latestAnswers.filter(answer => answer.entry.correct).length / parts.length * 100)}%`;
  }
  function hasAnswerValue(entry) {
    const answer = answerEntryValue(entry);
    return Array.isArray(answer) ? answer.length > 0 : String(answer ?? '').trim().length > 0;
  }
  const historyLog = computed(() => {
    const groups = new Map();
    Object.keys(state.records).forEach(id => {
      const record = state.records[id];
      const answerEntries = answerHistory(id);
      const latest = answerEntries[0];
      if (!latest) return;
      const parentId = record.parentId || record.question?.parent_id;
      const rootId = String(parentId || id);
      const source = latest.entry.paperHistoryId ? latest : answerEntries.find(({ entry }) => entry.paperHistoryId) || latest;
      const context = source.entry.paperHistoryId || '';
      const groupKey = `${rootId}:${context}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = {
          id: rootId, record: state.records[rootId] || record,
          question: state.records[rootId]?.question || (rootId === String(id) ? record.question : null), entries: [], timestamp: latest.timestamp,
          paperHistoryId: source.entry.paperHistoryId || '', paperId: source.entry.paperId || '', paperTitle: source.entry.paperTitle || '',
          paperIndex: Number.isInteger(source.entry.paperIndex) ? source.entry.paperIndex : 0,
          paperQuestionNo: source.entry.paperQuestionNo || '', random: Boolean(source.entry.random)
        };
        groups.set(groupKey, group);
      }
      const contextFields = ['paperHistoryId', 'paperId', 'paperTitle', 'paperIndex', 'paperQuestionNo', 'random'];
      const contextualEntry = { ...latest.entry };
      contextFields.forEach(key => { if (contextualEntry[key] === undefined && source.entry[key] !== undefined) contextualEntry[key] = source.entry[key]; });
      group.entries.push({ ...latest, entry: contextualEntry, question: record.question || null });
      if ((Date.parse(latest.timestamp) || 0) > (Date.parse(group.timestamp) || 0)) group.timestamp = latest.timestamp;
    });
    return [...groups.values()].map(group => {
      const parts = group.question?.subquestions || [];
      group.entries.sort((a, b) => {
        const ai = parts.findIndex(part => String(part.id) === a.id);
        const bi = parts.findIndex(part => String(part.id) === b.id);
        return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
      });
      group.title = group.paperTitle
        ? `${group.paperTitle} - Q${group.paperQuestionNo || group.question?.question_no || group.id}`
        : group.record.title || (group.question?.question_type === 'group' ? `Group question ${group.question.question_no || group.id}` : `Question ${group.id}`);
      return group;
    }).sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
  });
  let saveTimer;
  let syncScriptPromise;
  let questionLoadPromise;
  const inFlightRequests = new Map();
  const pending = new Map();
  const imageCache = new Map();
  const confirmQueue = [];
  let activeConfirmResolve = null;

  function loadSyncScript() {
    if (typeof window.sync === 'function') return Promise.resolve();
    if (syncScriptPromise) return syncScriptPromise;
    syncScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      //script.src = `/MyKPs/api/sync.js?t=${Date.now()}`;
      script.src = import.meta.env.VITE_SYNC_SCRIPT_URL || `/MyKPs/api/sync.js`;
      script.onload = () => typeof window.sync === 'function' ? resolve() : reject(new Error('Sync function was not registered'));
      script.onerror = () => reject(new Error('Unable to load /MyKPs/api/sync.js'));
      document.head.appendChild(script);
    }).catch(error => {
      syncScriptPromise = null;
      throw error;
    });
    return syncScriptPromise;
  }

  function questionRecord(id) { state.records[id] ||= {}; return state.records[id]; }
  function questionParts(question) { return question?.question_type === 'group' ? (question.subquestions || []) : question ? [question] : []; }
  function hasQuestionContent(question) {
    if (!question) return false;
    const hasBody = Boolean(String(question.content_html || '').trim() || String(question.content_text || '').trim() || question.options_json?.length);
    if (question.question_type === 'group') {
      const parts = question.subquestions || [];
      const complete = !Array.isArray(question.subquestionIds) || question.subquestionIds.length === parts.length;
      return complete && (hasBody || parts.length > 0) && parts.every(hasQuestionContent);
    }
    return hasBody;
  }
  function hasPracticeWork(record) {
    return Boolean(record?.answers?.length || record?.answer !== undefined || record?.submitted || record?.excluded?.length || record?.highlights?.length);
  }
  async function clearRestartExclusions(questions) {
    const ids = [];
    for (const question of [...new Map(questions.map(item => [String(item.id), item])).values()]) {
      const id = String(question.id);
      const record = state.records[id];
      if (!record?.excluded?.length) continue;
      const changes = { excluded: [], updatedAt: new Date().toISOString() };
      Object.assign(record, changes);
      markRecordChange(id, changes);
      ids.push(id);
    }
    if (ids.length) await saveLocal(ids);
  }
  async function confirmFreshPractice(questions) {
    const affected = [...new Map(questions.map(question => [String(question.id), question])).values()]
      .filter(question => hasPracticeWork(state.records[String(question.id)]));
    if (!affected.length) return true;
    const choice = await confirm(
      `Saved work exists for ${affected.length} question${affected.length === 1 ? '' : 's'}. Enter continues with saved work.`,
      { title: 'Continue or restart?', confirmText: 'Enter', cancelText: 'Restart' }
    );
    // Enter continues with saved work; Restart clears excluded options only; backdrop/Escape cancels.
    if (choice === null) return null;
    if (choice === false) await clearRestartExclusions(affected);
    return choice;
  }
  function configurePracticeStudyData(payload, keepAnswers) {
    state.practiceFreshStart = !keepAnswers;
    state.practiceAttemptId = keepAnswers ? '' : (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    state.practiceHiddenHighlightIds = {};
    if (keepAnswers) return;
    const questions = (payload.questions || []).flatMap(question => question.question_type === 'group' ? [question, ...questionParts(question)] : [question]);
    for (const question of questions) {
      const highlights = state.records[String(question.id)]?.highlights || [];
      if (highlights.length) state.practiceHiddenHighlightIds[String(question.id)] = highlights.map(item => item.id);
    }
  }
  function showNextConfirm() {
    if (state.confirmDialog || !confirmQueue.length) return;
    const next = confirmQueue.shift();
    activeConfirmResolve = next.resolve;
    state.confirmDialog = { message: next.message, title: next.title, confirmText: next.confirmText, cancelText: next.cancelText };
  }
  function confirm(message, { title = 'Confirm', confirmText = 'Confirm', cancelText = 'Cancel' } = {}) {
    return new Promise(resolve => {
      confirmQueue.push({ message, title, confirmText, cancelText, resolve });
      showNextConfirm();
    });
  }
  function resolveConfirm(accepted) {
    if (!activeConfirmResolve) return;
    const resolve = activeConfirmResolve;
    activeConfirmResolve = null;
    state.confirmDialog = null;
    resolve(accepted === null ? null : Boolean(accepted));
    queueMicrotask(showNextConfirm);
  }
  function latestAnswer(record) { return record?.answers?.[record.answers.length - 1]; }
  function answerEntryValue(entry) {
    return entry && typeof entry === 'object' && !Array.isArray(entry) && Object.hasOwn(entry, 'answer') ? entry.answer : entry;
  }
  function normalizeAnswer(value) {
    return JSON.stringify(Array.isArray(value) ? value.map(String).sort() : String(value ?? '').trim());
  }
  function currentQuestion() { return state.paper?.questions?.[state.index]; }
  function historyIdForPaper(examId, randomRunId = '') { return randomRunId ? `random:${randomRunId}` : `paper:${examId}`; }
  function randomPaperTitle(subject, startedAt) {
    const subjectName = SUBJECTS.find(item => item.key === subject)?.name || subject || 'Unknown subject';
    return `Random paper - ${subjectName} - ${new Date(startedAt).toLocaleString()}`;
  }
  function paperAnswerContext(question) {
    const rootQuestion = currentQuestion();
    if (!state.paper || String(state.paper.exam?.id || '').startsWith('question:')) {
      return state.questionPracticeContext ? { ...state.questionPracticeContext, questionNo: String(question?.question_no || '') } : {};
    }
    return {
      paperHistoryId: state.paperHistoryId,
      paperId: String(state.paper.exam?.id || ''),
      paperTitle: state.paper.generated
        ? (state.examHistory.find(entry => entry.id === state.paperHistoryId)?.title || 'Random')
        : String(state.paper.exam?.title || 'Test paper'),
      paperIndex: state.index,
      paperQuestionNo: String(rootQuestion?.question_no || state.index + 1),
      questionNo: String(question?.question_no || ''),
      random: Boolean(state.paper.generated)
    };
  }
  async function persistPaperHistory(answeredAt = new Date().toISOString()) {
    if (!state.paper || String(state.paper.exam?.id || '').startsWith('question:')) return;
    const random = Boolean(state.paper.generated);
    const id = state.paperHistoryId || historyIdForPaper(state.paper.exam?.id || 'unknown');
    state.paperHistoryId = id;
    const existing = state.examHistory.find(item => item.id === id) || {};
    const startedAt = random ? (existing.startedAt || answeredAt) : existing.startedAt;
    const entry = {
      ...existing, id, paperId: String(state.paper.exam?.id || ''),
      title: random ? randomPaperTitle(state.subject, startedAt) : String(state.paper.exam?.title || 'Test paper'),
      subject: state.subject, random,
      lastAnsweredAt: answeredAt,
      lastAnsweredIndex: state.index,
      ...(random ? { startedAt } : {}),
      ...(random ? { questionIds: (state.paper.questions || []).map(question => String(question.id)) } : {})
    };
    delete entry.deletedAt;
    const index = state.examHistory.findIndex(item => item.id === id);
    if (index < 0) state.examHistory.push(entry);
    else state.examHistory.splice(index, 1, entry);
    state.examHistory.sort((a, b) => (Date.parse(b.lastAnsweredAt) || 0) - (Date.parse(a.lastAnsweredAt) || 0));
    await saveExamHistoryEntry(entry);
  }
  async function saveRandomPaperSnapshot(historyId, subject, payload) {
    if (!historyId || !payload?.questions?.length) return;
    const id = historyId.startsWith('random:') ? historyId : `random:${historyId}`;
    if (state.examHistory.some(item => item.id === id)) return;
    const startedAt = new Date().toISOString();
    const entry = { id, paperId: String(payload.exam?.id || ''), title: randomPaperTitle(subject, startedAt), subject, random: true, startedAt, questionIds: payload.questions.map(question => String(question.id)), lastAnsweredAt: '', lastAnsweredIndex: state.index };
    state.examHistory.push(entry);
    await saveExamHistoryEntry(entry);
  }
  function answerValue(question) { return state.answers[question.id] ?? (question.question_type === 'multiple_choice' ? [] : ''); }
  function isSubmitted(question) { return questionParts(question).every(part => state.submitted[part.id]); }
  function markRecordChange(id, changes) { const key = String(id); pending.set(key, { ...(pending.get(key) || {}), ...changes }); }
  async function saveLocal(ids) { await saveLocalRecords(ids, pending); }
  function request(action, params = {}) {
    const key = JSON.stringify([action, Object.entries(params).sort(([a], [b]) => a.localeCompare(b))]);
    if (inFlightRequests.has(key)) return inFlightRequests.get(key);
    const pendingRequest = api(action, params, () => { state.view = 'login'; }).finally(() => inFlightRequests.delete(key));
    inFlightRequests.set(key, pendingRequest);
    return pendingRequest;
  }
  async function loadMissingQuestionData() {
    if (questionLoadPromise) return questionLoadPromise;
    questionLoadPromise = (async () => {
      const ids = new Set();
      Object.entries(state.records).forEach(([id, record]) => {
        const hasHistory = Boolean(record.answers?.length || record.answer !== undefined || record.highlights?.length);
        if (record.favorite && !hasQuestionContent(record.question)) ids.add(String(id));
        if (hasHistory) {
          const rootId = String(record.parentId || record.question?.parent_id || id);
          const rootQuestion = state.records[rootId]?.question;
          const part = rootQuestion?.subquestions?.find(question => String(question.id) === String(id));
          const missingPart = rootId !== String(id) && (!part || !hasQuestionContent(part));
          if (!hasQuestionContent(rootQuestion) || missingPart) ids.add(rootId);
        }
      });
      const pendingIds = [];
      for (const id of ids) {
        const cached = await readCachedQuestion(id).catch(() => null);
        if (!hasQuestionContent(cached)) { pendingIds.push(id); continue; }
        questionRecord(id).question = cached;
        for (const part of cached.subquestions || []) {
          if (state.records[String(part.id)]) state.records[String(part.id)].question = part;
        }
      }
      for (let offset = 0; offset < pendingIds.length; offset += 100) {
        const batch = pendingIds.slice(offset, offset + 100);
        try {
          const payload = await request('question', { id: batch.join(',') });
          for (const question of payload.questions || []) {
            await cacheQuestion(question).catch(() => {});
            questionRecord(question.id).question = question;
            for (const part of question.subquestions || []) {
              if (state.records[String(part.id)]) state.records[String(part.id)].question = part;
            }
          }
        } catch (error) {
          state.error = error.message;
        }
      }
    })();
    try { await questionLoadPromise; }
    finally { questionLoadPromise = null; }
  }
  function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveLocal([...pending.keys()]).catch(() => {}), 250); }
  async function loadExams() {
    state.error = ''; state.loading = true;
    try {
      const cached = await readCachedExams(state.subject);
      state.exams = Array.isArray(cached) ? cached : (await request('exams', { subject: state.subject })).exams || [];
      if (!Array.isArray(cached)) await cacheExams(state.subject, state.exams);
    } catch (error) { state.error = error.message; state.exams = []; }
    finally { state.loading = false; }
  }
  async function addCategory(value) {
    const category = String(value || '').trim();
    if (!category || state.categories.some(item => item.toLocaleLowerCase() === category.toLocaleLowerCase())) return false;
    state.categories.push(category);
    await saveCategories(state.categories);
    return true;
  }
  async function removeCategory(category) {
    if (defaultCategories.includes(category)) return;
    const index = state.categories.indexOf(category);
    if (index < 0) return;
    state.categories.splice(index, 1);
    const changed = [];
    Object.entries(state.records).forEach(([id, record]) => {
      if (record.category !== category) return;
      delete record.category;
      markRecordChange(id, { category: '' });
      changed.push(id);
    });
    if (state.favoriteCategory === category) state.favoriteCategory = '';
    await saveCategories(state.categories);
    if (changed.length) await saveLocal(changed);
  }
  function writeRoute(route, replace = false) {
    const hash = route.view === 'favorites' ? '#/favorites' : route.view === 'exam-history' ? '#/history' : route.view === 'question-practice' ? `#/exercise/question/${route.questionId}` : route.view === 'practice' ? `#/exercise/${route.paperId}/${route.index}${route.count ? `/${route.count}` : ''}${route.historyId ? `/${encodeURIComponent(route.historyId)}` : ''}` : route.view === 'question' ? `#/ques/${route.questionId}` : '#/';
    history[replace ? 'replaceState' : 'pushState']({ ...route }, '', `${location.pathname}${location.search}${hash}`);
  }
  function routeFromHash() {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    if (parts[0] === 'favorites') return { view: 'favorites' };
    if (parts[0] === 'history') return { view: 'exam-history' };
    if (parts[0] === 'exercise' && parts[1] === 'question' && parts[2]) return { view: 'question-practice', questionId: Number(parts[2]) };
    if (parts[0] === 'exercise' && parts[1]) return { view: 'practice', paperId: parts[1], index: Number(parts[2]) || 0, count: Number(parts[3]) || 10, historyId: parts[4] ? decodeURIComponent(parts[4]) : '' };
    if (parts[0] === 'ques' && parts[1]) return { view: 'question', questionId: Number(parts[1]) };
    return { view: 'home' };
  }
  function navigate(view) { state.view = view; state.error = ''; writeRoute({ view }); if (view === 'favorites') loadMissingQuestionData(); }
  async function createLocalRandomPaper(subject, count) {
    const cachedExams = await readCachedExams(subject).catch(() => null);
    const exams = Array.isArray(cachedExams) ? cachedExams : state.exams;
    const [cachedPapers, cachedRandomQuestions] = await Promise.all([
      Promise.all((Array.isArray(exams) ? exams : []).filter(exam => exam?.id != null).map(exam => readCachedPaper(exam.id).catch(() => null))),
      readCachedRandomQuestions(subject).catch(() => [])
    ]);
    const uniqueQuestions = [...new Map([...cachedPapers.flatMap(paper => paper?.questions || []), ...cachedRandomQuestions].map(question => [String(question.id), question])).values()];
    if (!uniqueQuestions.length) return null;
    for (let index = uniqueQuestions.length - 1; index > 0; index--) {
      const target = Math.floor(Math.random() * (index + 1));
      [uniqueQuestions[index], uniqueQuestions[target]] = [uniqueQuestions[target], uniqueQuestions[index]];
    }
    const questions = uniqueQuestions.slice(0, Math.max(1, count));
    return {
      exam: { id: `random:local:${subject}:${Date.now()}`, title: 'Random practice (local)' },
      generated: true,
      local: true,
      questions
    };
  }
  async function readRandomPaperFromHistory(entry) {
    const ids = (entry.questionIds || []).map(String);
    let questions = await Promise.all(ids.map(id => readCachedQuestion(id).catch(() => null)));
    if (questions.some(question => !question)) {
      const missingIds = ids.filter((id, index) => !questions[index]);
      const payload = await request('question', { id: missingIds.join(',') });
      const fetched = new Map((payload.questions || []).map(question => [String(question.id), question]));
      for (const question of fetched.values()) await cacheQuestion(question).catch(() => {});
      questions = ids.map((id, index) => questions[index] || fetched.get(id) || null);
    }
    if (!questions.length || questions.some(question => !question)) throw new Error('The saved random paper is unavailable offline. Connect to the internet and try again.');
    return { exam: { id: entry.paperId || entry.id, title: 'Random' }, generated: true, questions };
  }
  async function openPaper(examId, random = false, targetIndex = 0, updateHistory = true, restoreSavedWork = false, historyId = '') {
    try {
      const openedFromHome = updateHistory && state.view === 'home';
      const openedFromExamHistory = updateHistory && state.view === 'exam-history';
      const homeScrollY = window.scrollY;
      const homeScrollTop = document.querySelector('#root > .home-shell')?.scrollTop || 0;
      state.error = '';
      const historyEntry = historyId ? state.examHistory.find(item => item.id === historyId) : null;
      const count = Number(historyEntry?.questionIds?.length || state.randomCount || 10);
      if (historyEntry?.subject) state.subject = historyEntry.subject;
      const cached = random ? null : await readCachedPaper(examId);
      let payload = random && historyEntry?.questionIds?.length ? await readRandomPaperFromHistory(historyEntry) : cached;
      if (!payload && random) {
        try { payload = await request('random', { subject: state.subject, count }); }
        catch (error) {
          payload = await createLocalRandomPaper(state.subject, count);
          if (!payload) throw error;
        }
      } else if (!payload) {
        payload = await request('paper', { exam_id: examId });
      }
      const answerableQuestions = (payload.questions || []).flatMap(question => question.question_type === 'group' ? [question, ...questionParts(question)] : [question]);
      let keepAnswers = Boolean(restoreSavedWork);
      if (!cached && !random) await cachePaper(payload, examId);
      if (random) {
        await cacheRandomQuestions(state.subject, payload.questions || []).catch(() => {});
        if (!keepAnswers) await clearRestartExclusions(answerableQuestions);
      } else if (!keepAnswers) {
        const choice = await confirmFreshPractice(answerableQuestions);
        if (choice === null) return;
        keepAnswers = choice;
      }
      if (updateHistory) {
        state.practiceReturnToHome = openedFromHome;
        state.practiceReturnToHistory = openedFromExamHistory;
        if (openedFromHome) { state.homeScrollY = homeScrollY; state.homeScrollTop = homeScrollTop; }
      }
      state.paper = payload; state.view = 'practice'; state.index = Math.min(Math.max(targetIndex, 0), payload.questions.length - 1); state.answers = {}; state.submitted = {}; state.practiceReturnToQuestionId = null;
      state.paperHistoryId = random ? (historyId || historyIdForPaper('', globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`)) : historyIdForPaper(examId);
      configurePracticeStudyData(payload, keepAnswers);
      if (keepAnswers) payload.questions.flatMap(questionParts).forEach(question => {
        const entry = latestAnswer(state.records[question.id]);
        if (entry && answerEntryValue(entry) !== undefined && answerEntryValue(entry) !== null) {
          const answer = answerEntryValue(entry);
          state.answers[question.id] = Array.isArray(answer) ? [...answer] : answer;
          if (entry.submitted) state.submitted[question.id] = { correct: entry.correct === true };
        }
      });
      if (random) await saveRandomPaperSnapshot(state.paperHistoryId, state.subject, payload);
      if (updateHistory) writeRoute({ view: 'practice', paperId: random ? 'random' : examId, index: state.index, count: random ? count : undefined, historyId: random ? state.paperHistoryId : '' });
      preloadQuestionImages(payload.questions);
    } catch (error) { state.error = error.message; state.view = 'home'; }
  }
  function imageUrls(html = '') {
    if (!html || typeof DOMParser === 'undefined') return [];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return [...new Set([...doc.querySelectorAll('img[src],img[data-src]')].map(img => img.getAttribute('src') || img.getAttribute('data-src')).filter(src => src && !src.startsWith('data:')).map(resolveMediaUrl))];
  }
  function preloadQuestionImages(questions = []) {
    questions.flatMap(questionParts).forEach(question => [question.content_html, question.explanation_html].flatMap(imageUrls).forEach(url => {
      if (imageCache.has(url)) return; const image = new Image(); imageCache.set(url, image); image.onload = () => {}; image.onerror = () => { retryMediaResourceOnline(image); };
      image.addEventListener('error', () => { imageCache.delete(url); }, { once: true }); image.src = url;
    }));
  }
  function saveDraft(question, value) {
    state.answers[question.id] = value;
    delete state.submitted[question.id];
    const hasValue = Array.isArray(value) ? value.length > 0 : String(value ?? '').trim().length > 0;
    const record = questionRecord(question.id);
    const answers = [...(record.answers || [])];
    const last = answers[answers.length - 1];
    const sameAttempt = !state.practiceFreshStart || last?.attemptId === state.practiceAttemptId;
    if (hasValue) {
      const draft = { answer: Array.isArray(value) ? [...value] : value, submitted: false, updatedAt: new Date().toISOString(), ...paperAnswerContext(question), ...(state.practiceFreshStart ? { attemptId: state.practiceAttemptId } : {}) };
      if (last && !last.submitted && sameAttempt) answers[answers.length - 1] = draft;
      else answers.push(draft);
    } else if (last && !last.submitted && sameAttempt) {
      answers.pop();
    } else {
      return;
    }
    const latest = answers[answers.length - 1];
    const rootQuestion = currentQuestion();
    const changes = { answers, submitted: Boolean(latest?.submitted), correct: latest?.submitted ? latest.correct === true : null, updatedAt: new Date().toISOString(), ...(rootQuestion?.question_type === 'group' && String(rootQuestion.id) !== String(question.id) ? { parentId: String(rootQuestion.id) } : {}) };
    Object.assign(record, changes); markRecordChange(question.id, changes); scheduleSave();
    if (hasValue) persistPaperHistory().catch(() => {});
  }
  async function submitQuestion() {
    const question = currentQuestion(); const changed = [];
    for (const part of questionParts(question)) {
      const value = state.answers[part.id] ?? (part.question_type === 'multiple_choice' ? [] : '');
      if (Array.isArray(value) ? !value.length : !String(value || '').trim()) continue;
      const expected = (part.answer_key || '').split(',').map(x => x.trim()).filter(Boolean).sort();
      const actual = (Array.isArray(value) ? value : [value]).map(x => String(x).trim()).filter(Boolean).sort();
      const correct = expected.length > 0 && expected.join('|') === actual.join('|');
      state.submitted[part.id] = { correct };
      const record = questionRecord(part.id);
      const answers = [...(record.answers || [])];
      const timestamp = new Date().toISOString();
      const answer = Array.isArray(value) ? [...value] : value;
      const last = answers[answers.length - 1];
      const sameAttempt = !state.practiceFreshStart || last?.attemptId === state.practiceAttemptId;
      if (last && !last.submitted && sameAttempt && normalizeAnswer(answerEntryValue(last)) === normalizeAnswer(answer)) {
        answers[answers.length - 1] = { ...last, submitted: true, correct, submittedAt: timestamp, updatedAt: timestamp, ...paperAnswerContext(part), ...(state.practiceFreshStart ? { attemptId: state.practiceAttemptId } : {}) };
      } else if (!last || normalizeAnswer(answerEntryValue(last)) !== normalizeAnswer(answer)) {
        answers.push({ answer, submitted: true, correct, submittedAt: timestamp, updatedAt: timestamp, ...paperAnswerContext(part), ...(state.practiceFreshStart ? { attemptId: state.practiceAttemptId } : {}) });
      } else if (!sameAttempt) {
        answers.push({ answer, submitted: true, correct, submittedAt: timestamp, updatedAt: timestamp, ...paperAnswerContext(part), ...(state.practiceFreshStart ? { attemptId: state.practiceAttemptId } : {}) });
      } else {
        last.submitted = true;
        last.correct = correct;
        last.submittedAt ||= timestamp;
        last.updatedAt = timestamp;
        Object.assign(last, paperAnswerContext(part));
      }
      const latest = answers[answers.length - 1];
      const rootQuestion = currentQuestion();
      const changes = { answers, correct: latest.correct === true, submitted: Boolean(latest.submitted), submittedAt: latest.submittedAt, updatedAt: timestamp, ...(rootQuestion?.question_type === 'group' && String(rootQuestion.id) !== String(part.id) ? { parentId: String(rootQuestion.id) } : {}) };
      Object.assign(questionRecord(part.id), changes); markRecordChange(part.id, changes); changed.push(part.id);
    }
    if (changed.length) {
      await saveLocal(changed);
      await persistPaperHistory();
    }
  }
  async function toggleExcluded(question, key) {
    const record = questionRecord(question.id); const excluded = new Set(record.excluded || []);
    if (excluded.has(key)) excluded.delete(key); else { excluded.add(key); const value = state.answers[question.id]; state.answers[question.id] = Array.isArray(value) ? value.filter(item => item !== key) : value === key ? '' : value; }
    const changes = { excluded: [...excluded], updatedAt: new Date().toISOString() };
    Object.assign(record, changes); markRecordChange(question.id, changes); await saveLocal([question.id]);
  }
  async function addHighlight(question, highlight) {
    if (!question || !highlight || !HIGHLIGHT_COLORS.includes(highlight.color) || !Number.isInteger(highlight.start) || !Number.isInteger(highlight.end) || highlight.end <= highlight.start) return;
    const record = questionRecord(question.id);
    const highlights = [...(record.highlights || []), {
      id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      version: 1, color: highlight.color, start: highlight.start, end: highlight.end,
      quote: highlight.quote, prefix: highlight.prefix, suffix: highlight.suffix,
      fingerprint: highlight.fingerprint, createdAt: new Date().toISOString()
    }];
    const rootQuestion = currentQuestion();
    const changes = {
      highlights, updatedAt: new Date().toISOString(),
      ...(rootQuestion?.question_type === 'group' && String(rootQuestion.id) !== String(question.id) ? { parentId: String(rootQuestion.id) } : {})
    };
    Object.assign(record, changes);
    markRecordChange(question.id, changes);
    await saveLocal([question.id]);
  }
  async function clearHighlightRange(question, range) {
    if (!question || !range || !Number.isInteger(range.start) || !Number.isInteger(range.end) || range.end <= range.start || typeof range.text !== 'string') return;
    const record = questionRecord(question.id);
    const highlights = record.highlights || [];
    let removed = false;
    const remaining = [];
    for (const item of highlights) {
      const overlaps = item.fingerprint === range.fingerprint && item.start < range.end && item.end > range.start;
      if (!overlaps) { remaining.push(item); continue; }
      removed = true;
      if (item.start < range.start) {
        remaining.push({
          ...item, end: range.start, quote: range.text.slice(item.start, range.start),
          suffix: range.text.slice(range.start, range.start + 24)
        });
      }
      if (item.end > range.end) {
        remaining.push({
          ...item, id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          start: range.end, quote: range.text.slice(range.end, item.end),
          prefix: range.text.slice(Math.max(0, range.end - 24), range.end)
        });
      }
    }
    if (!removed) return;
    const changes = { highlights: remaining, updatedAt: new Date().toISOString() };
    Object.assign(record, changes);
    markRecordChange(question.id, changes);
    await saveLocal([question.id]);
  }
  function saveBasket() { savePrintBasket(state.printBasket); }
  function setPrintMode(enabled) {
    state.printMode = Boolean(enabled);
    if (state.printMode) { state.cacheMode = false; state.cacheSelection = []; }
  }
  function setCacheMode(enabled) {
    state.cacheMode = Boolean(enabled);
    if (state.cacheMode) state.printMode = false;
    if (!state.cacheMode) state.cacheSelection = [];
  }
  function toggleCacheSelection(exam, selected) {
    const id = String(exam.id);
    const exists = state.cacheSelection.some(item => String(item.id) === id);
    if (selected && !exists) state.cacheSelection.push({ ...exam });
    if (!selected && exists) state.cacheSelection = state.cacheSelection.filter(item => String(item.id) !== id);
  }
  async function cacheSelectedPapers(force = false) {
    if (state.cacheProgress?.active || !state.cacheSelection.length) return;
    const selectedPapers = [...state.cacheSelection];
    state.cacheProgress = { active: true, total: selectedPapers.length, done: 0, cached: 0, skipped: 0, failed: 0, currentTitle: '', errors: [] };
    for (const exam of selectedPapers) {
      const progress = state.cacheProgress;
      progress.currentTitle = exam.title || `Paper ${exam.id}`;
      try {
        const existing = force ? null : await readCachedPaper(exam.id);
        if (existing) {
          progress.skipped++;
        } else {
          const payload = await request('paper', { exam_id: exam.id });
          await cachePaper(payload, exam.id);
          progress.cached++;
        }
      } catch (error) {
        progress.failed++;
        if (progress.errors.length < 5) progress.errors.push(`${progress.currentTitle}: ${error.message}`);
      } finally {
        progress.done++;
      }
    }
    state.cacheProgress.active = false;
    state.cacheProgress.currentTitle = '';
  }
  function closeCacheProgress() {
    if (!state.cacheProgress?.active) state.cacheProgress = null;
  }
  function toggleBasket(exam, selected) {
    const id = String(exam.id); const exists = state.printBasket.some(item => String(item.id) === id);
    if (selected && !exists) state.printBasket.push({ ...exam });
    if (!selected && exists) state.printBasket = state.printBasket.filter(item => String(item.id) !== id);
    saveBasket();
  }
  async function loadPaperForPrint(examId) { const cached = await readCachedPaper(examId); if (cached) return cached; const payload = await request('paper', { exam_id: examId }); await cachePaper(payload, examId); return payload; }
  function generatePrintDocument() {
    return createPrintDocument({ basket: state.printBasket, answerMode: state.printAnswerMode, loadPaper: loadPaperForPrint, setError: value => { state.error = value; } });
  }
  async function openFavorite(id, updateRoute = true) {
    const openedFromFavorites = updateRoute && state.view === 'favorites';
    const favoritesScrollY = window.scrollY;
    const record = state.records[id];
    let question = record?.question || await readCachedQuestion(id).catch(() => null);
    if (!hasQuestionContent(question)) question = null;
    if (!question) {
      try {
        const payload = await request('question', { id });
        question = payload.question || payload.questions?.find(item => String(item.id) === String(id));
        if (!question) { state.error = 'Question data could not be found.'; return; }
        await cacheQuestion(question).catch(() => {});
      } catch (error) { state.error = error.message; return; }
    }
    const resolvedId = String(question.id);
    questionRecord(resolvedId).question = question;
    state.error = '';
    state.openQuestionId = resolvedId;
    if (updateRoute) {
      state.questionReturnToFavorites = openedFromFavorites;
      if (openedFromFavorites) state.favoritesScrollY = favoritesScrollY;
    }
    state.view = 'question';
    if (updateRoute) writeRoute({ view: 'question', questionId: resolvedId });
  }
  async function startQuestionPractice(updateHistory = true, restoreSavedWork = false) {
    const id = String(state.openQuestionId || '');
    const question = state.records[id]?.question;
    if (!id || !hasQuestionContent(question)) { state.error = 'Question data is unavailable.'; return; }
    const record = state.records[id] || {};
    const title = record.title || `Question ${question.question_no || id}`;
    const paperContext = questionParts(question).flatMap(part => answerHistory(part.id))
      .filter(({ entry }) => entry.paperHistoryId)
      .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0))[0]?.entry;
    state.questionPracticeContext = paperContext ? {
      paperHistoryId: paperContext.paperHistoryId, paperId: paperContext.paperId,
      paperTitle: paperContext.paperTitle, paperIndex: paperContext.paperIndex,
      paperQuestionNo: paperContext.paperQuestionNo, random: Boolean(paperContext.random)
    } : null;
    const payload = { exam: { id: `question:${id}`, title }, generated: false, questions: [question] };
    const keepAnswers = Boolean(restoreSavedWork);
    state.paper = payload;
    state.paperHistoryId = '';
    state.view = 'practice';
    state.index = 0;
    state.answers = {};
    state.submitted = {};
    state.answerSheetOpen = false;
    state.practiceReturnToHome = false;
    state.practiceReturnToQuestionId = id;
    configurePracticeStudyData(payload, keepAnswers);
    if (keepAnswers) questionParts(question).forEach(part => {
      const entry = latestAnswer(state.records[part.id]);
      if (!entry || answerEntryValue(entry) === undefined || answerEntryValue(entry) === null) return;
      const answer = answerEntryValue(entry);
      state.answers[part.id] = Array.isArray(answer) ? [...answer] : answer;
      if (entry.submitted) state.submitted[part.id] = { correct: entry.correct === true };
    });
    if (updateHistory) writeRoute({ view: 'practice', paperId: `question:${id}`, index: 0 });
    preloadQuestionImages(payload.questions);
  }
  async function openHistoryQuestion(id) {
    await openFavorite(id);
    if (state.view === 'question') await startQuestionPractice(true, true);
  }
  async function openHistoryLogItem(item) {
    if (!item?.paperHistoryId) { await openHistoryQuestion(Number(item?.id)); return; }
    if (item.random) {
      if (!state.examHistory.some(entry => entry.id === item.paperHistoryId)) { await openHistoryQuestion(Number(item.id)); return; }
      await openPaper(null, true, item.paperIndex, true, true, item.paperHistoryId);
    }
    else {
      state.subject = state.examHistory.find(entry => entry.id === item.paperHistoryId)?.subject || state.subject;
      await openPaper(item.paperId, false, item.paperIndex, true, true);
    }
  }
  async function openExamHistoryEntry(entry) {
    if (!entry) return;
    state.subject = entry.subject || state.subject;
    await openPaper(entry.random ? null : entry.paperId, Boolean(entry.random), entry.lastAnsweredIndex || 0, true, true, entry.id);
  }
  async function examHistoryCompletion(entry) {
    try {
      let questions = [];
      if (entry.random) {
        questions = await Promise.all((entry.questionIds || []).map(id => readCachedQuestion(id).catch(() => null)));
        questions = questions.filter(Boolean);
        if (questions.length !== entry.questionIds?.length) {
          const missing = (entry.questionIds || []).filter((id, index) => !questions.some(question => String(question.id) === String(id)));
          if (missing.length) {
            const payload = await request('question', { id: missing.join(',') });
            const fetched = payload.questions || [];
            for (const question of fetched) await cacheQuestion(question).catch(() => {});
            const byId = new Map([...questions, ...fetched].map(question => [String(question.id), question]));
            questions = (entry.questionIds || []).map(id => byId.get(String(id))).filter(Boolean);
          }
        }
      } else {
        let payload = await readCachedPaper(entry.paperId).catch(() => null);
        if (!payload) {
          payload = await request('paper', { exam_id: entry.paperId });
          await cachePaper(payload, entry.paperId).catch(() => {});
        }
        questions = payload.questions || [];
      }
      const questionPartsForPaper = questions.flatMap(question => question.question_type === 'group' ? (question.subquestions || []) : [question]);
      if (!questionPartsForPaper.length) return null;
      const completedFlags = questionPartsForPaper.map(question => {
        const entries = state.records[String(question.id)]?.answers || [];
        return entries.some(raw => {
          const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { answer: raw };
          return value.paperHistoryId === entry.id && value.submitted === true && hasAnswerValue(value);
        });
      });
      const points = questionPartsForPaper.map(question => Number(question.points));
      const scoredQuestions = points.map((value, index) => ({ points: value, completed: completedFlags[index] }))
        .filter(item => Number.isFinite(item.points) && item.points > 0);
      const usePoints = scoredQuestions.length > 0;
      const percentage = usePoints
        ? Math.round(scoredQuestions.reduce((sum, item) => sum + (item.completed ? item.points : 0), 0) / scoredQuestions.reduce((sum, item) => sum + item.points, 0) * 100)
        : Math.round(completedFlags.filter(Boolean).length / questionPartsForPaper.length * 100);
      return { completed: completedFlags.filter(Boolean).length, total: questionPartsForPaper.length, percent: percentage };
    } catch {
      return null;
    }
  }
  async function deleteExamHistory(id) {
    const entry = state.examHistory.find(item => item.id === id);
    if (!entry) return;
    const deleted = { ...entry, deletedAt: new Date().toISOString() };
    Object.assign(entry, deleted);
    await saveExamHistoryEntry(deleted);
  }
  function backFromQuestion() {
    if (state.questionReturnToFavorites) {
      state.restoreFavoritesPosition = true;
      state.questionReturnToFavorites = false;
      history.back();
      return;
    }
    navigate('favorites');
  }
  function backFromPractice() {
    if (state.practiceReturnToQuestionId) {
      const questionId = state.practiceReturnToQuestionId;
      state.practiceReturnToQuestionId = null;
      state.openQuestionId = questionId;
      state.view = 'question';
      state.answerSheetOpen = false;
      writeRoute({ view: 'question', questionId }, true);
      return;
    }
    if (state.practiceReturnToHistory) {
      state.practiceReturnToHistory = false;
      navigate('exam-history');
      return;
    }
    if (state.practiceReturnToHome) {
      state.restoreHomePosition = true;
      state.practiceReturnToHome = false;
    }
    navigate('home');
  }
  async function restoreRoute() {
    const route = routeFromHash();
    if (route.view === 'home') {
      if (state.practiceReturnToHome) { state.restoreHomePosition = true; state.practiceReturnToHome = false; }
      state.view = route.view; return;
    }
    if (route.view === 'favorites') {
      if (state.questionReturnToFavorites) { state.restoreFavoritesPosition = true; state.questionReturnToFavorites = false; }
      state.view = route.view; await loadMissingQuestionData(); return;
    }
    if (route.view === 'exam-history') { state.view = route.view; return; }
    if (route.view === 'practice') { if (route.paperId === 'random') state.randomCount = route.count; await openPaper(route.paperId === 'random' ? null : route.paperId, route.paperId === 'random', route.index, false, true, route.historyId); return; }
    if (route.view === 'question-practice') { await openFavorite(route.questionId, false); await startQuestionPractice(false, true); return; }
    if (route.view === 'question') { state.practiceReturnToQuestionId = null; await openFavorite(route.questionId, false); return; }
    state.view = 'home';
  }
  async function initialize() {
    try {
      state.records = await loadLocalRecords();
      state.examHistory = await readExamHistory();
      const savedCategories = await readCategories();
      state.categories.splice(0, state.categories.length, ...[...defaultCategories, ...(Array.isArray(savedCategories) ? savedCategories : [])].filter((item, index, list) => item && list.indexOf(item) === index));
      if (!hasAuthToken()) { state.view = 'login'; return; } await loadExams(); await restoreRoute();
    }
    catch (error) { state.error = error.message; state.view = 'login'; }
  }
  async function signIn(username, password) {
    state.loginBusy = true; state.loginError = '';
    try { await login(username, password); state.view = 'home'; await loadExams(); }
    catch (error) { state.loginError = error.message; }
    finally { state.loginBusy = false; }
  }
  async function setIndex(index) {
    state.index = Math.max(0, Math.min(index, (state.paper?.questions.length || 1) - 1)); state.answerSheetOpen = false;
    writeRoute({ view: 'practice', paperId: state.paper?.generated ? 'random' : state.paper?.exam?.id || 'random', index: state.index, count: state.paper?.generated ? state.randomCount : undefined, historyId: state.paper?.generated ? state.paperHistoryId : '' }, true);
    if (!state.paper || String(state.paper.exam?.id || '').startsWith('question:') || !state.paperHistoryId) return;
    const entry = state.examHistory.find(item => item.id === state.paperHistoryId);
    if (!entry) return;
    const updated = { ...entry, lastAnsweredIndex: state.index };
    const entryIndex = state.examHistory.indexOf(entry);
    state.examHistory.splice(entryIndex, 1, updated);
    await saveExamHistoryEntry(updated);
  }
  async function toggleSubmittedCorrect(question) {
    const submitted = state.submitted[question.id];
    if (!submitted || !await confirm(`Mark this answer as ${submitted.correct ? 'incorrect' : 'correct'}?`, { title: 'Change answer result?' })) return;
    const correct = !submitted.correct;
    state.submitted[question.id] = { correct };
    const record = questionRecord(question.id);
    const answers = [...(record.answers || [])];
    const latest = answers[answers.length - 1];
    const timestamp = new Date().toISOString();
    if (latest) answers[answers.length - 1] = { ...latest, submitted: true, correct, updatedAt: timestamp };
    const changes = { answers, submitted: true, correct, updatedAt: timestamp };
    Object.assign(record, changes); markRecordChange(question.id, changes); await saveLocal([question.id]);
  }
  async function syncFavorites() {
    if (state.syncBusy) return;
    state.syncBusy = true; state.syncMessage = '';
    try {
      clearTimeout(saveTimer);
      if (pending.size) await saveLocal([...pending.keys()]);
      await loadWordFavorites().catch(() => []);
      await loadSyncScript();
      const syncMessages = [];
      const originalConsoleLog = console.log;
      console.log = (...args) => {
        if (args.length === 1 && typeof args[0] === 'string' && args[0].length <= 500 && !args[0].startsWith('上传:')) syncMessages.push(args[0]);
        originalConsoleLog.apply(console, args);
      };
      let result;
      try { result = await window.sync('OShuaLarKY'); }
      finally { console.log = originalConsoleLog; }
      state.records = await loadLocalRecords();
      state.examHistory = await readExamHistory();
      const wordFavorites = await loadWordFavorites().catch(() => []);
      restoreFavoriteWordCaches(wordFavorites, () => { state.view = 'login'; }).catch(() => {});
      const summary = typeof result === 'string' ? result : result?.aa;
      state.syncMessage = [...new Set(syncMessages.filter(Boolean))].join('\n') || summary || 'Sync completed (no details returned)';
    } catch (error) {
      state.syncMessage = `Sync failed: ${error.message}`;
    } finally { state.syncBusy = false; }
  }
  function setDarkMode(enabled) {
    state.darkMode = Boolean(enabled);
    try { localStorage.setItem('OShuaLarKY_Dark', String(state.darkMode)); } catch { /* Storage is optional. */ }
    if (state.darkMode) enableDarkReader({ brightness: 100, contrast: 90, sepia: 10 });
    else disableDarkReader();
  }
  function setZoomLevel(level) {
    state.zoomLevel = Math.max(75, Math.min(150, Number(level) || 100));
    try { localStorage.setItem('OShuaLarKY_Zoom', String(state.zoomLevel)); } catch { /* Storage is optional. */ }
    updateLayoutViewportHeight();
    document.documentElement.style.zoom = `${state.zoomLevel}%`;
  }
  function setStudyToolsOpen(open) {
    state.studyToolsOpen = Boolean(open);
    try { localStorage.setItem('OShuaLarKY_StudyToolsOpen', String(state.studyToolsOpen)); } catch { /* Storage is optional. */ }
  }
  function updateLayoutViewportHeight() {
    const selection = window.getSelection();
    const anchor = selection?.anchorNode;
    const anchorElement = anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement;
    if (!selection?.isCollapsed && anchorElement?.closest('.word-lookup-text')) return;
    const zoomFactor = state.zoomLevel / 100;
    document.documentElement.style.setProperty('--zoomed-viewport-height', `${window.innerHeight / zoomFactor}px`);
  }
  async function toggleFavorite() {
    const question = currentQuestion(); const record = questionRecord(question.id);
    const favoriting = !record.favorite;
    const changes = { favorite: favoriting, ...(favoriting ? { title: `${state.paper.generated ? 'Random practice' : state.paper.exam.title} - Q${question.question_no || state.index + 1}` } : {}) };
    Object.assign(record, changes); if (record.favorite) setStudyToolsOpen(true); record.question = question; markRecordChange(question.id, changes); await saveLocal([question.id]);
  }
  async function setCategory(value) { const id = currentQuestion().id; const changes = { category: value }; Object.assign(questionRecord(id), changes); markRecordChange(id, changes); await saveLocal([id]); }
  function setNote(value) { const id = currentQuestion().id; const changes = { note: value }; Object.assign(questionRecord(id), changes); markRecordChange(id, changes); scheduleSave(); }
  function flushCurrentNote() { if (currentQuestion()) return saveLocal([currentQuestion().id]); }
  async function removeFavorite(id) { const changes = { favorite: false }; Object.assign(questionRecord(id), changes); markRecordChange(id, changes); await saveLocal([id]); }
  function reorderBasket(from, to) { if (from === to || from < 0 || to < 0) return; const [item] = state.printBasket.splice(from, 1); state.printBasket.splice(to, 0, item); saveBasket(); }

  return { state, categories: state.categories, defaultCategories, terms, rankedExams, favorites, historyLog, answerHistory, questionAccuracy, examHistoryCompletion, lastAnsweredPaper, questionRecord, questionParts, currentQuestion, answerValue, isSubmitted,
    initialize, loadExams, navigate, openPaper, signIn, writeRoute, restoreRoute, loadMissingQuestionData, saveDraft, submitQuestion, toggleSubmittedCorrect, toggleExcluded, addHighlight, clearHighlightRange, toggleBasket, setPrintMode, setCacheMode, toggleCacheSelection, cacheSelectedPapers, closeCacheProgress,
    syncFavorites, setDarkMode, setZoomLevel, setStudyToolsOpen, updateLayoutViewportHeight, confirm, resolveConfirm,
    saveBasket, generatePrintDocument, openFavorite, openHistoryQuestion, openHistoryLogItem, openExamHistoryEntry, deleteExamHistory, startQuestionPractice, backFromQuestion, backFromPractice, setIndex, toggleFavorite, setCategory, setNote, flushCurrentNote, removeFavorite, addCategory, removeCategory, reorderBasket };
  }
