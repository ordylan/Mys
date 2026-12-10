import { toRaw } from 'vue';

const FAV_DB_NAME = 'OShuaLarKY_FAV';
const CACHE_DB_NAME = 'OShuaLarKY_T';
const STORE = 'items';
const PRINT_BASKET_KEY = 'OShuaLarKY_PRINT_BASKET';
const CATEGORIES_KEY = 'OShuaLarKY_CATEGORIES';

export async function readCategories() {
  try { return await dbGet(FAV_DB_NAME, CATEGORIES_KEY); }
  catch { return null; }
}

export async function saveCategories(categories) {
  try { await dbPut(FAV_DB_NAME, CATEGORIES_KEY, categories); }
  catch { /* Category settings are optional. */ }
}

export function readPrintBasket() {
  try {
    const items = JSON.parse(localStorage.getItem(PRINT_BASKET_KEY) || '[]');
    return Array.isArray(items) ? items.filter(item => item && item.id != null) : [];
  } catch {
    return [];
  }
}

export function savePrintBasket(items) {
  try { localStorage.setItem(PRINT_BASKET_KEY, JSON.stringify(items)); }
  catch { /* Storage is optional. */ }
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

function cloneForStorage(value, seen = new WeakMap()) {
  const raw = toRaw(value);
  if (raw === null || typeof raw !== 'object') return raw;
  if (raw instanceof Date) return new Date(raw);
  if (seen.has(raw)) return seen.get(raw);

  const clone = Array.isArray(raw) ? [] : {};
  seen.set(raw, clone);
  for (const key of Object.keys(raw)) clone[key] = cloneForStorage(raw[key], seen);
  return clone;
}

export async function dbGet(dbName, key) {
  const db = await openDB(dbName);
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result?.value);
    request.onerror = () => reject(request.error);
  });
}

export async function dbPut(dbName, key, value) {
  const db = await openDB(dbName);
  return new Promise((resolve, reject) => {
    const item = { key, value: cloneForStorage(value) };
    if (dbName === FAV_DB_NAME) item.updatedAt = new Date().toISOString();
    const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put(item);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}

export async function dbDelete(dbName, key) {
  const db = await openDB(dbName);
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(key);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}

export function readWordFavorite(word) {
  return dbGet(FAV_DB_NAME, `word:${String(word).toLowerCase()}`);
}

export function saveWordFavorite(word, record) {
  const key = `word:${String(word).toLowerCase()}`;
  return record ? dbPut(FAV_DB_NAME, key, record) : dbDelete(FAV_DB_NAME, key);
}

export async function saveLocalRecords(ids, pending) {
  for (const id of [...new Set((ids || []).map(String))]) {
    const changes = pending.get(id);
    if (!changes) continue;
    const stored = await dbGet(FAV_DB_NAME, `question:${id}`) || {};
    const { question: ignored, ...data } = { ...stored, ...changes };
    await dbPut(FAV_DB_NAME, `question:${id}`, data);
    pending.delete(id);
  }
}

export async function loadLocalRecords() {
  const db = await openDB(FAV_DB_NAME);
  const rows = await new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const records = rows.filter(row => row.key.startsWith('question:') && ['favorite', 'answer', 'answers', 'note', 'category', 'submitted', 'excluded', 'title'].some(key => row.value?.[key] !== undefined));
  return Object.fromEntries(await Promise.all(records.map(async row => {
    const id = row.key.slice('question:'.length);
    const question = await dbGet(CACHE_DB_NAME, `question:${id}`).catch(() => null);
    if (question?.subquestionIds?.length) {
      question.subquestions = (await Promise.all(question.subquestionIds.map(partId => dbGet(CACHE_DB_NAME, `question:${partId}`).catch(() => null)))).filter(Boolean);
    }
    return [id, { ...row.value, ...(question ? { question } : {}) }];
  })));
}

export async function cachePaper(payload, examId) {
  const questionIds = [];
  for (const question of payload.questions || []) {
    const stored = { ...question };
    if (Array.isArray(stored.subquestions)) {
      stored.subquestionIds = stored.subquestions.map(part => String(part.id));
      delete stored.subquestions;
      await Promise.all(stored.subquestionIds.map(id => dbPut(CACHE_DB_NAME, `question:${id}`, question.subquestions.find(part => String(part.id) === id))));
    }
    questionIds.push(String(question.id));
    await dbPut(CACHE_DB_NAME, `question:${question.id}`, stored);
  }
  await dbPut(CACHE_DB_NAME, `paper-index:${examId}`, { exam: payload.exam, generated: Boolean(payload.generated), questionIds });
}

export async function cacheQuestion(question) {
  const stored = { ...question };
  if (Array.isArray(stored.subquestions)) {
    stored.subquestionIds = stored.subquestions.map(part => String(part.id));
    await Promise.all(stored.subquestions.map(part => dbPut(CACHE_DB_NAME, `question:${part.id}`, part)));
    delete stored.subquestions;
  }
  await dbPut(CACHE_DB_NAME, `question:${question.id}`, stored);
}

export async function readCachedPaper(examId) {
  const index = await dbGet(CACHE_DB_NAME, `paper-index:${examId}`);
  if (!index?.questionIds?.length) return null;
  const questions = await Promise.all(index.questionIds.map(id => dbGet(CACHE_DB_NAME, `question:${id}`)));
  if (questions.some(question => !question)) return null;
  for (const question of questions) {
    if (question.subquestionIds) question.subquestions = await Promise.all(question.subquestionIds.map(id => dbGet(CACHE_DB_NAME, `question:${id}`)));
  }
  return { exam: index.exam, generated: index.generated, questions };
}

export async function readCachedQuestion(id) {
  const question = await dbGet(CACHE_DB_NAME, `question:${id}`);
  if (question?.subquestionIds?.length) {
    question.subquestions = (await Promise.all(question.subquestionIds.map(partId => dbGet(CACHE_DB_NAME, `question:${partId}`).catch(() => null)))).filter(Boolean);
  }
  return question || null;
}

export async function readCachedExams(subject) {
  return dbGet(CACHE_DB_NAME, `exams:${subject}`);
}

export async function cacheExams(subject, exams) {
  return dbPut(CACHE_DB_NAME, `exams:${subject}`, exams);
}
