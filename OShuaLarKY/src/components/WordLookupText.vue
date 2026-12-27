<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import FavoriteButton from './FavoriteButton.vue';
import { readWordFavorite, saveWordFavorite } from '../services/localRecords.js';
import { resolveWordLookup } from '../services/wordLookup.js';
import { retryMediaResourceOnline } from '../services/mediaUrl.js';
import { applyQuestionHighlights, HIGHLIGHT_COLORS, textFingerprint } from '../services/questionHighlights.js';

const props = defineProps({ html: { type: String, default: '' }, highlights: { type: Array, default: () => [] }, onUnauthorized: { type: Function, default: () => {} } });
const emit = defineEmits(['highlight', 'clear-highlights']);
const root = ref(null);
const open = ref(false);
const lookupEntries = ref([]);
const activeLookup = computed(() => lookupEntries.value[lookupEntries.value.length - 1] || null);
const activeWord = computed(() => activeLookup.value?.word || '');
const editingLookupId = ref(null);
const headwordDraft = ref('');
const headwordInput = ref(null);
const popup = ref(null);
const highlightSelection = ref(null);
const highlightColors = HIGHLIGHT_COLORS;
const highlightToolbarStyle = ref({ left: '50%', top: '0px' });
function primaryResultFor(lookup) { return lookup.results.find(result => result.word?.toLowerCase() === lookup.word) || null; }
function suggestionsFor(lookup) { const primary = primaryResultFor(lookup); return lookup.results.filter(result => result !== primary); }
const selectedLookupWord = computed(() => {
  const match = highlightSelection.value?.quote.trim().match(/^[A-Za-z]+(?:['’-][A-Za-z]+)*$/);
  return match?.[0].replace(/[’]/g, "'").toLowerCase() || '';
});
let pressTimer;
let pressedWord = '';
let pressPoint;
let currentPressPoint;
let nextLookupId = 0;
let toolbarUpdateFrame = 0;
let toolbarPointerDownAt = 0;
let highlightSelectionTimer = 0;
let lastSelectionPointerType = '';

function wordAtPoint(x, y) {
  const position = document.caretPositionFromPoint?.(x, y);
  const range = document.caretRangeFromPoint?.(x, y);
  const points = [
    position && { node: position.offsetNode, offset: position.offset },
    range && { node: range.startContainer, offset: range.startOffset }
  ].filter(Boolean).sort((a, b) => Number(b.node?.nodeType === Node.TEXT_NODE) - Number(a.node?.nodeType === Node.TEXT_NODE));

  for (const point of points) {
    const { node, offset } = point;
    const popupScope = (Array.isArray(popup.value) ? popup.value : [popup.value]).find(element => element?.contains(node));
    const scope = root.value?.contains(node) ? root.value : popupScope || null;
    if (!scope || typeof offset !== 'number') continue;
    const parent = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (parent?.closest('button, a, input, textarea, select, audio, video, script, style, .options')) continue;

    // Measure against the whole rendered text so a word split by a mark remains searchable.
    const caret = document.createRange();
    try {
      caret.selectNodeContents(scope);
      caret.setEnd(node, offset);
    } catch {
      continue;
    }
    const text = scope.textContent || '';
    if (!text) continue;
    let index = Math.min(caret.toString().length, text.length - 1);
    if (index >= 0 && !/[A-Za-z]/.test(text[index]) && index > 0) index--;
    const matcher = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
    let match;
    while ((match = matcher.exec(text))) {
      if (index >= match.index && index <= match.index + match[0].length) {
        return match[0].replace(/[’]/g, "'").toLowerCase();
      }
    }
  }
  return '';
}

function startPress(event) {
  const isTouch = event.pointerType !== 'mouse';
  const isLookupPopup = event.currentTarget?.classList?.contains('word-lookup-popup');
  if (isTouch) lastSelectionPointerType = event.pointerType;
  // Keep native selection in the question text; popup text has no selection tools,
  // so handle its long-press directly (Android WebViews may not emit selectionchange twice).
  if (isTouch && !isLookupPopup) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  clearTimeout(pressTimer);
  pressedWord = wordAtPoint(event.clientX, event.clientY);
  pressPoint = { x: event.clientX, y: event.clientY };
  currentPressPoint = pressPoint;
  if (!pressedWord) return;
  if (isTouch) event.preventDefault();
  const word = pressedWord;
  pressTimer = window.setTimeout(() => {
    if (pressedWord !== word || !currentPressPoint) return;
    if (wordAtPoint(currentPressPoint.x, currentPressPoint.y) !== word) return;
    pressedWord = '';
    showWord(word);
  }, 588);
}

function movePress(event) {
  if (!pressedWord || !pressPoint) return;
  if (Math.hypot(event.clientX - pressPoint.x, event.clientY - pressPoint.y) > 14) cancelPress();
  else currentPressPoint = { x: event.clientX, y: event.clientY };
}

function cancelPress() {
  clearTimeout(pressTimer);
  pressedWord = '';
  pressPoint = null;
  currentPressPoint = null;
}

function updateHighlightSelection() {
  if (highlightSelection.value && performance.now() - toolbarPointerDownAt < 700) return;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) {
    highlightSelection.value = null;
    return;
  }
  const range = selection.getRangeAt(0);
  if (!root.value?.contains(range.commonAncestorContainer)) {
    highlightSelection.value = null;
    return;
  }
  cancelPress();
  const text = root.value.textContent || '';
  const beforeStart = document.createRange();
  beforeStart.selectNodeContents(root.value);
  beforeStart.setEnd(range.startContainer, range.startOffset);
  const beforeEnd = document.createRange();
  beforeEnd.selectNodeContents(root.value);
  beforeEnd.setEnd(range.endContainer, range.endOffset);
  const start = beforeStart.toString().length;
  const end = beforeEnd.toString().length;
  if (end <= start || !text.slice(start, end).trim()) {
    highlightSelection.value = null;
    return;
  }
  positionHighlightToolbar(range);
  highlightSelection.value = {
    start, end, quote: text.slice(start, end), prefix: text.slice(Math.max(0, start - 24), start),
    suffix: text.slice(end, end + 24), fingerprint: textFingerprint(text), text
  };
}

function positionHighlightToolbar(range) {
  const rect = range.getBoundingClientRect();
  const halfWidth = 96;
  const left = Math.max(halfWidth + 8, Math.min(window.innerWidth - halfWidth - 8, rect.left + rect.width / 2));
  const top = Math.max(8, Math.min(window.innerHeight - 42, rect.bottom + 6));
  highlightToolbarStyle.value = { left: `${left}px`, top: `${top}px` };
}

function followSelectionOnViewportChange() {
  if (!highlightSelection.value || toolbarUpdateFrame) return;
  toolbarUpdateFrame = requestAnimationFrame(() => {
    toolbarUpdateFrame = 0;
    scheduleHighlightSelectionUpdate();
  });
}

function scheduleHighlightSelectionUpdate() {
  if (highlightSelection.value && performance.now() - toolbarPointerDownAt < 700) return;
  clearTimeout(highlightSelectionTimer);
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) {
    highlightSelection.value = null;
    return;
  }
  // Let Android's native selection handles finish moving before showing our color controls.
  highlightSelection.value = null;
  highlightSelectionTimer = window.setTimeout(() => {
    highlightSelectionTimer = 0;
    updateHighlightSelection();
    const word = selectedLookupWord.value;
    if (word && lastSelectionPointerType !== 'mouse' && (!open.value || activeWord.value !== word)) showWord(word);
  }, 234);
}

function addHighlight(color) {
  if (!highlightSelection.value) return;
  const annotation = { ...highlightSelection.value, color };
  highlightSelection.value = null;
  window.getSelection()?.removeAllRanges();
  emit('highlight', annotation);
}

function clearSelectedHighlights() {
  if (!highlightSelection.value) return;
  const range = { ...highlightSelection.value };
  highlightSelection.value = null;
  window.getSelection()?.removeAllRanges();
  emit('clear-highlights', range);
}

function onHighlightToolbarPointerDown(event) {
  event.stopPropagation();
  toolbarPointerDownAt = performance.now();
}

async function restoreHighlights() {
  await nextTick();
  applyQuestionHighlights(root.value, props.highlights);
}

async function showWord(word, existingResult = null) {
  const normalizedWord = String(word || '').trim().toLocaleLowerCase();
  if (!normalizedWord) return;
  clearTimeout(highlightSelectionTimer);
  highlightSelectionTimer = 0;
  highlightSelection.value = null;
  window.getSelection()?.removeAllRanges();
  editingLookupId.value = null;
  const lookup = reactive({ id: ++nextLookupId, word: normalizedWord, results: [], loading: !existingResult, error: '', favorite: null, savingFavorite: false });
  lookupEntries.value.push(lookup);
  open.value = true;
  if (existingResult) {
    lookup.results = [{ ...existingResult, word: normalizedWord, match: 'exact' }];
    lookup.favorite = await readWordFavorite(normalizedWord).catch(() => null);
    return;
  }
  try {
    const resolved = await resolveWordLookup(normalizedWord, props.onUnauthorized);
    lookup.results = resolved.results;
    lookup.favorite = resolved.favorite;
  } catch (lookupError) {
    lookup.error = lookupError.message || '查词失败, 请稍后重试';
  } finally {
    lookup.loading = false;
  }
}

function finishPress() {
  cancelPress();
}

function closePopup() {
  editingLookupId.value = null;
  open.value = false;
  lookupEntries.value = [];
}
function closeLookup(id, event) {
  const backdrop = document.getElementById(`word-lookup-backdrop-${id}`);
  if (!backdrop || (event && event.target !== backdrop)) return;
  lookupEntries.value = lookupEntries.value.filter(lookup => lookup.id !== id);
  if (editingLookupId.value === id) editingLookupId.value = null;
  open.value = lookupEntries.value.length > 0;
}
function selectSuggestion(suggestion) {
  const hasDefinitions = suggestion.translations?.some(entry => String(entry.translation || '').trim());
  showWord(suggestion.word, hasDefinitions ? suggestion : null);
}
function setHeadwordInput(element) { headwordInput.value = element; }
async function editHeadword(lookup) {
  headwordDraft.value = lookup.word;
  editingLookupId.value = lookup.id;
  await nextTick();
  headwordInput.value?.focus();
  const end = headwordInput.value?.value.length || 0;
  headwordInput.value?.setSelectionRange(end, end);
}
function submitHeadword() {
  const word = headwordDraft.value.trim();
  if (word) showWord(word);
}
function cancelHeadwordEdit() { editingLookupId.value = null; }
function onKeydown(event) { if (event.key === 'Escape' && open.value) closePopup(); }
function onMediaError(event) {
  if (event.target instanceof HTMLImageElement || event.target instanceof HTMLMediaElement) retryMediaResourceOnline(event.target);
}

async function toggleFavorite(lookup) {
  if (lookup.savingFavorite) return;
  const word = lookup.word;
  lookup.savingFavorite = true;
  try {
    if (lookup.favorite) {
      await saveWordFavorite(word, null);
      lookup.favorite = null;
    } else {
      const now = new Date().toISOString();
      const record = { word, addedAt: now };
      await saveWordFavorite(word, record);
      lookup.favorite = record;
    }
  } catch {
    lookup.error = '收藏保存失败';
  } finally {
    lookup.savingFavorite = false;
  }
}

watch(() => [props.html, props.highlights], restoreHighlights, { deep: true });
onMounted(() => {
  restoreHighlights();
  document.addEventListener('selectionchange', scheduleHighlightSelectionUpdate);
  window.addEventListener('scroll', followSelectionOnViewportChange, { capture: true, passive: true });
  window.addEventListener('resize', followSelectionOnViewportChange, { passive: true });
});
onBeforeUnmount(() => {
  clearTimeout(pressTimer);
  clearTimeout(highlightSelectionTimer);
  if (toolbarUpdateFrame) cancelAnimationFrame(toolbarUpdateFrame);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('scroll', followSelectionOnViewportChange, true);
  window.removeEventListener('resize', followSelectionOnViewportChange);
  document.removeEventListener('selectionchange', scheduleHighlightSelectionUpdate);
});
window.addEventListener('keydown', onKeydown);
</script>

<template>
  <div ref="root" class="word-lookup-text question-content" v-html="html" @error.capture="onMediaError" @pointerdown="startPress" @pointermove="movePress" @pointerup="finishPress" @touchend="finishPress"></div>
  <Teleport to="body">
    <div v-if="highlightSelection" class="highlight-toolbar" :style="highlightToolbarStyle" aria-label="Mark selected text" @pointerdown="onHighlightToolbarPointerDown">
      <button v-for="color in highlightColors" :key="color" type="button" class="highlight-color-button" :class="`highlight-${color}`" :aria-label="`Mark ${color}`" :title="`Mark ${color}`" @click.stop="addHighlight(color)"></button>
      <button type="button" class="highlight-color-button highlight-cancel-button" aria-label="Clear marks from selected text" title="Clear selected marks" @click.stop="clearSelectedHighlights">×</button>
    </div>
  </Teleport>
  <Teleport to="body">
    <template v-for="(lookup, index) in lookupEntries" :key="lookup.id">
      <div :id="`word-lookup-backdrop-${lookup.id}`" class="word-lookup-backdrop" :style="{ zIndex: 1800 + index * 2 }" @click.self="closeLookup(lookup.id, $event)"></div>
      <div ref="popup" class="word-lookup-popup word-lookup-active word-lookup-entry" :style="{ zIndex: 1801 + index * 2 }" role="dialog" aria-modal="true" :aria-label="`${lookup.word} dictionary entry`" @click.stop @pointerdown="startPress" @pointermove="movePress" @pointerup="finishPress" @pointercancel="finishPress" @touchend="finishPress" @contextmenu.prevent>
        <header class="word-lookup-head">
          <div class="word-lookup-headword-wrap">
            <form v-if="editingLookupId === lookup.id" class="word-lookup-headword-form" @submit.prevent="submitHeadword">
              <input :ref="setHeadwordInput" v-model="headwordDraft" aria-label="编辑查词内容" autocomplete="off" autocapitalize="off" spellcheck="false" @keydown.esc.stop.prevent="cancelHeadwordEdit">
              <button type="submit" :disabled="!headwordDraft.trim()" aria-label="查询此单词">Go</button>
            </form>
            <h2 v-else><button type="button" class="word-lookup-headword" title="点击修改查词内容" @click="editHeadword(lookup)">{{ lookup.word }}</button></h2>
            <span v-if="primaryResultFor(lookup)?.match && primaryResultFor(lookup).match !== 'exact'" class="word-lookup-match">{{ primaryResultFor(lookup).match === 'inflection' ? '词形还原' : '模糊匹配' }}</span>
          </div>
          <div class="word-lookup-actions">
            <FavoriteButton :active="Boolean(lookup.favorite)" :disabled="lookup.savingFavorite" active-label="取消收藏单词" inactive-label="收藏单词" @toggle="toggleFavorite(lookup)" />
            <button v-if="lookup.id === activeLookup?.id" class="word-lookup-close" aria-label="关闭" @click="closeLookup(lookup.id)">×</button>
          </div>
        </header>
        <p v-if="lookup.loading" class="word-lookup-state">正在查词…</p>
        <p v-else-if="lookup.error" class="word-lookup-error">{{ lookup.error }}</p>
        <template v-else>
          <div v-if="primaryResultFor(lookup)?.translations?.length" class="word-lookup-definitions">
            <article v-for="(entry, index) in primaryResultFor(lookup).translations" :key="`${entry.dictionary}-${index}`" class="word-lookup-definition">
              <h3>{{ entry.dictionary }}</h3><p>{{ entry.translation }}</p>
            </article>
          </div>
          <p v-else class="word-lookup-state">暂无直接释义</p>
          <section v-if="suggestionsFor(lookup).length" class="word-lookup-suggestions">
            <h3>可能想查</h3>
            <button v-for="(suggestion, index) in suggestionsFor(lookup)" :key="`${suggestion.word}-${index}`" @click="selectSuggestion(suggestion)">{{ suggestion.word }}</button>
          </section>
        </template>
      </div>
    </template>
  </Teleport>
</template>
