<script setup>
import { computed, onBeforeUnmount, ref } from 'vue';
import { lookupWord } from '../services/apiAuth.js';
import { readWordFavorite, saveWordFavorite } from '../services/localRecords.js';

const props = defineProps({ html: { type: String, default: '' }, onUnauthorized: { type: Function, default: () => {} } });
const root = ref(null);
const open = ref(false);
const activeWord = ref('');
const results = ref([]);
const loading = ref(false);
const error = ref('');
const favorite = ref(null);
const savingFavorite = ref(false);
const previousLookups = ref([]);
const popup = ref(null);
const primaryResult = computed(() => results.value.find(result => result.word?.toLowerCase() === activeWord.value) || null);
const suggestions = computed(() => results.value.filter(result => result !== primaryResult.value));
let pressTimer;
let pressedWord = '';
let pressPoint;
let currentPressPoint;
let requestNumber = 0;

function wordAtPoint(x, y) {
  const position = document.caretPositionFromPoint?.(x, y);
  const range = document.caretRangeFromPoint?.(x, y);
  const node = position?.offsetNode || range?.startContainer;
  let offset = position?.offset ?? range?.startOffset;
  if (!node || node.nodeType !== Node.TEXT_NODE || !(root.value?.contains(node) || popup.value?.contains(node)) || typeof offset !== 'number') return '';
  const parent = node.parentElement;
  if (parent?.closest('button, a, input, textarea, select, audio, video, script, style, .options')) return '';
  const text = node.textContent || '';
  if (!text) return '';
  let index = Math.min(offset, text.length - 1);
  if (index >= 0 && !/[A-Za-z]/.test(text[index]) && index > 0) index--;
  const matcher = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
  let match;
  while ((match = matcher.exec(text))) {
    if (index >= match.index && index <= match.index + match[0].length) {
      return match[0].replace(/[’]/g, "'").toLowerCase();
    }
  }
  return '';
}

function startPress(event) {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  clearTimeout(pressTimer);
  pressedWord = wordAtPoint(event.clientX, event.clientY);
  pressPoint = { x: event.clientX, y: event.clientY };
  currentPressPoint = pressPoint;
  if (!pressedWord) return;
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

function saveCurrentLookup() {
  previousLookups.value.push({
    word: activeWord.value,
    results: results.value,
    error: error.value,
    favorite: favorite.value
  });
}

async function showWord(word) {
  if (open.value) saveCurrentLookup();
  activeWord.value = word;
  results.value = [];
  error.value = '';
  favorite.value = null;
  open.value = true;
  loading.value = true;
  const currentRequest = ++requestNumber;
  const favoritePromise = readWordFavorite(word).catch(() => null);
  try {
    const [payload, savedFavorite] = await Promise.all([lookupWord(word, props.onUnauthorized), favoritePromise]);
    if (currentRequest !== requestNumber) return;
    results.value = Array.isArray(payload.results) ? payload.results : [];
    favorite.value = savedFavorite || null;
  } catch (lookupError) {
    if (currentRequest === requestNumber) error.value = lookupError.message || '查词失败，请稍后重试';
  } finally {
    if (currentRequest === requestNumber) loading.value = false;
  }
}

function finishPress() {
  cancelPress();
}

function closePopup() {
  const previous = previousLookups.value.pop();
  if (!previous) { open.value = false; return; }
  activeWord.value = previous.word;
  results.value = previous.results;
  error.value = previous.error;
  favorite.value = previous.favorite;
  loading.value = false;
}
function selectSuggestion(word) { showWord(word.toLowerCase()); }
function onKeydown(event) { if (event.key === 'Escape' && open.value) closePopup(); }

async function toggleFavorite() {
  if (savingFavorite.value) return;
  savingFavorite.value = true;
  const now = new Date().toISOString();
  try {
    if (favorite.value) {
      await saveWordFavorite(activeWord.value, null);
      favorite.value = null;
    } else {
      const record = {
        word: activeWord.value,
        addedAt: now,
        lastLookedAt: now,
        match: primaryResult.value?.match || 'fuzzy',
        translations: (primaryResult.value?.translations || []).map(item => ({ dictionary: item.dictionary, translation: item.translation }))
      };
      await saveWordFavorite(activeWord.value, record);
      favorite.value = record;
    }
  } catch {
    error.value = '收藏保存失败，请检查浏览器本地存储设置';
  } finally {
    savingFavorite.value = false;
  }
}

onBeforeUnmount(() => { clearTimeout(pressTimer); window.removeEventListener('keydown', onKeydown); });
window.addEventListener('keydown', onKeydown);
</script>

<template>
  <div ref="root" class="word-lookup-text question-content" v-html="html" @pointerdown="startPress" @pointermove="movePress" @pointerup="finishPress" @touchend="finishPress" @contextmenu.prevent></div>
  <Teleport to="body">
    <div v-if="open" class="word-lookup-backdrop" @click.self="closePopup">
      <section v-for="(layer, index) in previousLookups" :key="`layer-${index}-${layer.word}`" class="word-lookup-popup word-lookup-layer" :style="{ zIndex: index + 1, '--layer-offset': `${(previousLookups.length - index) * 8}px` }" aria-hidden="true">
        <header class="word-lookup-head"><div><h2>{{ layer.word }}</h2></div></header>
        <article v-for="entry in (layer.results.find(result => result.word?.toLowerCase() === layer.word)?.translations || []).slice(0, 2)" :key="entry.dictionary" class="word-lookup-definition"><h3>{{ entry.dictionary }}</h3><p>{{ entry.translation }}</p></article>
      </section>
      <section ref="popup" class="word-lookup-popup word-lookup-active" role="dialog" aria-modal="true" :aria-label="`${activeWord} dictionary entry`" @click.stop @pointerdown="startPress" @pointermove="movePress" @pointerup="finishPress" @touchend="finishPress" @contextmenu.prevent>
        <header class="word-lookup-head">
          <div><h2>{{ activeWord }}</h2><span v-if="primaryResult?.match && primaryResult.match !== 'exact'" class="word-lookup-match">{{ primaryResult.match === 'inflection' ? '词形还原' : '模糊匹配' }}</span></div>
          <div class="word-lookup-actions">
            <button class="word-favorite-button" :class="{ active: favorite }" :disabled="savingFavorite" :aria-label="favorite ? '取消收藏单词' : '收藏单词'" @click="toggleFavorite">{{ favorite ? '★' : '☆' }}</button>
            <button class="word-lookup-close" aria-label="关闭" @click="closePopup">×</button>
          </div>
        </header>
        <p v-if="loading" class="word-lookup-state">正在查词…</p>
        <p v-else-if="error" class="word-lookup-error">{{ error }}</p>
        <template v-else>
          <div v-if="primaryResult?.translations?.length" class="word-lookup-definitions">
            <article v-for="entry in primaryResult.translations" :key="entry.dictionary" class="word-lookup-definition">
              <h3>{{ entry.dictionary }}</h3><p>{{ entry.translation }}</p>
            </article>
          </div>
          <p v-else class="word-lookup-state">暂无直接释义</p>
          <section v-if="suggestions.length" class="word-lookup-suggestions">
            <h3>可能想查</h3>
            <button v-for="suggestion in suggestions" :key="suggestion.word" @click="selectSuggestion(suggestion.word)">{{ suggestion.word }}</button>
          </section>
        </template>
      </section>
    </div>
  </Teleport>
</template>
