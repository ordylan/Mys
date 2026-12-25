<script setup>
import { computed, onMounted, ref } from 'vue';
import FavoriteButton from './FavoriteButton.vue';
import { loadWordFavorites, normalizeWord, saveWordFavorite } from '../services/localRecords.js';
import { resolveWordLookup, restoreFavoriteWordCaches } from '../services/wordLookup.js';

const props = defineProps({ app: { type: Object, required: true } });
const query = ref('');
const favorites = ref([]);
const results = ref([]);
const expanded = ref(new Set());
const favoriteDefinitions = ref({});
const favoriteLoading = ref(new Set());
const searched = ref(false);
const loading = ref(false);
const error = ref('');
const filteredFavorites = computed(() => {
  const term = normalizeWord(query.value);
  if (!term) return favorites.value;
  return favorites.value.filter(item => normalizeWord(item.word).includes(term));
});

async function refreshFavorites() {
  favorites.value = await loadWordFavorites();
}

function expandResults(items) {
  expanded.value = new Set(items.map((result, index) => `result-${result.word}-${index}`));
}

async function searchWord() {
  const word = normalizeWord(query.value);
  if (!word) return;
  loading.value = true;
  searched.value = true;
  results.value = [];
  expanded.value = new Set();
  error.value = '';

  try {
    const resolved = await resolveWordLookup(word, () => { props.app.state.view = 'login'; });
    results.value = resolved.results;
    for (const result of resolved.results) favoriteDefinitions.value[normalizeWord(result.word)] = result.translations || [];
    if (results.value.length) expandResults(results.value);
    else error.value = 'No definitions found.';
  } catch (lookupError) {
    error.value = lookupError.message || 'Dictionary search failed.';
  } finally {
    loading.value = false;
  }
}

async function saveResult(result) {
  const word = normalizeWord(result.word);
  if (!word) return;
  if (favorites.value.some(item => normalizeWord(item.word) === word)) {
    await removeFavorite(word);
    return;
  }
  const now = new Date().toISOString();
  await saveWordFavorite(word, { word, addedAt: now });
  await refreshFavorites();
}

async function removeFavorite(word) {
  await saveWordFavorite(word, null);
  await refreshFavorites();
}

async function toggleExpanded(key, word = '', favorite = false) {
  const next = new Set(expanded.value);
  if (next.has(key)) {
    next.delete(key);
    expanded.value = next;
    return;
  }
  next.add(key);
  expanded.value = next;
  if (!favorite || !word || Object.hasOwn(favoriteDefinitions.value, normalizeWord(word))) return;

  const normalized = normalizeWord(word);
  const loading = new Set(favoriteLoading.value);
  loading.add(normalized);
  favoriteLoading.value = loading;
  try {
    const resolved = await resolveWordLookup(normalized, () => { props.app.state.view = 'login'; });
    const definition = resolved.results.find(result => normalizeWord(result.word) === normalized) || resolved.results[0];
    favoriteDefinitions.value[normalized] = definition?.translations || [];
  } catch (lookupError) {
    error.value = lookupError.message || 'Dictionary search failed.';
  } finally {
    const remaining = new Set(favoriteLoading.value);
    remaining.delete(normalized);
    favoriteLoading.value = remaining;
  }
}

onMounted(async () => {
  try {
    await refreshFavorites();
    restoreFavoriteWordCaches(favorites.value, () => { props.app.state.view = 'login'; }).catch(() => {});
  } catch {
    error.value = 'Could not load saved words.';
  }
});
</script>

<template>
  <main class="shell words-shell">
    <section class="intro"><h1>Words</h1></section>
    <form class="words-search" role="search" @submit.prevent="searchWord">
      <input v-model="query" type="search" placeholder="Search saved words or enter a word…" aria-label="Search saved words or look up a word">
      <button class="primary" type="submit" :disabled="loading || !query.trim()">{{ loading ? 'Searching…' : 'Search' }}</button>
    </form>

    <section v-if="searched" class="words-results" aria-live="polite">
      <h2>Results</h2>
      <p v-if="loading" class="empty">Searching…</p>
      <p v-else-if="error" class="error">{{ error }}</p>
      <div v-if="results.length" class="word-result-list">
        <article v-for="(result, index) in results" :key="`${result.word}-${index}`" class="favorite-card word-result-card">
          <div class="favorite-meta"><button class="word-expand-button quiet" type="button" :aria-expanded="expanded.has('result-' + result.word + '-' + index)" @click="toggleExpanded('result-' + result.word + '-' + index)">{{ result.word }}</button><FavoriteButton :active="favorites.some(item => normalizeWord(item.word) === normalizeWord(result.word))" active-label="Remove word favorite" inactive-label="Favorite word" @toggle="saveResult(result)" /></div>
          <div v-if="expanded.has('result-' + result.word + '-' + index)"><article v-for="(entry, entryIndex) in result.translations" :key="`${entry.dictionary}-${entryIndex}`" class="word-lookup-definition"><h3>{{ entry.dictionary }}</h3><p>{{ entry.translation }}</p></article></div>
        </article>
      </div>
    </section>

    <section class="words-saved-section">
      <div class="section-heading"><h2>Saved words</h2><span>{{ filteredFavorites.length }}</span></div>
      <div class="favorites-list">
        <article v-for="item in filteredFavorites" :key="item.word" class="favorite-card word-favorite-card">
          <div class="favorite-meta"><button class="word-expand-button quiet" type="button" :aria-expanded="expanded.has('favorite-' + item.word)" @click="toggleExpanded('favorite-' + item.word, item.word, true)">{{ item.word }}</button><button class="remove-favorite quiet" type="button" @click="removeFavorite(item.word)">Remove</button></div>
          <div v-if="expanded.has('favorite-' + item.word)">
            <p v-if="favoriteLoading.has(normalizeWord(item.word))" class="empty">Searching…</p>
            <article v-for="(entry, index) in favoriteDefinitions[normalizeWord(item.word)] || []" :key="`${entry.dictionary}-${index}`" class="word-lookup-definition"><h3>{{ entry.dictionary }}</h3><p>{{ entry.translation }}</p></article>
            <p v-if="!favoriteLoading.has(normalizeWord(item.word)) && !favoriteDefinitions[normalizeWord(item.word)]?.length" class="empty">No definitions found.</p>
          </div>
        </article>
        <div v-if="!filteredFavorites.length" class="empty">{{ query.trim() ? 'No matching saved words.' : 'No saved words.' }}</div>
      </div>
    </section>
  </main>
</template>
