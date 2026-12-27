<script setup>
import { nextTick, onMounted, ref } from 'vue';
import FavoriteQuestion from './FavoriteQuestion.vue';
import WordsView from './WordsView.vue';
const props = defineProps({ app: { type: Object, required: true } });
const { state } = props.app;
const categoryInput = ref('');
onMounted(async () => {
  if (!state.restoreFavoritesPosition) return;
  await props.app.loadMissingQuestionData();
  await nextTick();
  requestAnimationFrame(() => {
    window.scrollTo(0, state.favoritesScrollY);
    state.restoreFavoritesPosition = false;
  });
});
async function remove(id) { if (!await props.app.confirm('Remove this question from Favorites?', { title: 'Remove favorite?', confirmText: 'Remove' })) return; await props.app.removeFavorite(id); }
async function addCategory() {
  if (await props.app.addCategory(categoryInput.value)) categoryInput.value = '';
}
async function deleteCategory(category) {
  if (!await props.app.confirm(`Remove the “${category}” tag? It will also be cleared from all questions using it.`, { title: 'Delete tag?', confirmText: 'Delete' })) return;
  await props.app.removeCategory(category);
}
function displayAnswer(answer) { return Array.isArray(answer) ? answer.join(', ') : String(answer ?? ''); }
function displayTime(timestamp) { return timestamp ? new Date(timestamp).toLocaleString() : 'Time unavailable'; }
function displayQuestionNumber(entry) {
  if (entry.question?.question_no) return entry.question.question_no;
  return entry.entry.paperHistoryId ? '—' : entry.id;
}
</script>
<template>
  <header class="topbar">
    <button class="back" @click="app.navigate('home')">←</button>
    <div class="topbar-spacer"></div>
    <div class="favorites-tabs">
      <button class="quiet" :class="{ 'tab-active': state.favoritesTab === 'words' }" @click="state.favoritesTab = 'words'">Words</button>
      <button class="quiet" :class="{ 'tab-active': state.favoritesTab === 'log' }" @click="state.favoritesTab = 'log'">Log</button>
      <button class="quiet" :class="{ 'tab-active': state.favoritesTab === 'favorites' }" @click="state.favoritesTab = 'favorites'">Fav. <span>{{ app.favorites.value.length }} / {{ Object.values(state.records).filter(record => record.favorite).length }}</span></button>
    </div>
  </header>
  <WordsView v-if="state.favoritesTab === 'words'" :app="app" />
  <main v-if="state.favoritesTab !== 'words'" class="shell favorites-shell">
    <section class="intro"><h1>{{ state.favoritesTab === 'log' ? 'Answer history' : 'Favorites' }}</h1></section>
    <template v-if="state.favoritesTab === 'log'">
      <div class="history-list">
        <!-- TODO: Add pagination or virtual scrolling if the history grows large. -->
        <article v-for="item in app.historyLog.value" :key="item.id" class="favorite-card history-card">
          <div class="favorite-meta history-meta"><button class="history-title" @click="app.openHistoryLogItem(item)">{{ item.title }}</button><time class="favorite-detail" :datetime="item.timestamp">{{ displayTime(item.timestamp) }}</time></div>
          <FavoriteQuestion v-if="item.question" :question="item.question" preview />
          <p v-else class="missing-question">Question data is unavailable.</p>
          <p v-for="entry in item.entries.slice(0, 2)" :key="entry.id" class="history-answer"><span v-if="item.question?.question_type === 'group'">Q{{ displayQuestionNumber(entry) }}</span><strong>{{ displayAnswer(entry.entry.answer) || '—' }}</strong><span v-if="entry.entry.submitted && entry.entry.correct !== undefined" :class="entry.entry.correct ? 'history-correct' : 'history-incorrect'">{{ entry.entry.correct ? 'Correct' : 'Incorrect' }}</span><span v-else class="history-draft-label">Draft</span></p>
          <details v-if="item.entries.length > 2" class="history-more"><summary>+{{ item.entries.length - 2 }} more answers</summary><p v-for="entry in item.entries.slice(2)" :key="entry.id" class="history-answer"><span v-if="item.question?.question_type === 'group'">Q{{ displayQuestionNumber(entry) }}</span><strong>{{ displayAnswer(entry.entry.answer) || '—' }}</strong><span v-if="entry.entry.submitted && entry.entry.correct !== undefined" :class="entry.entry.correct ? 'history-correct' : 'history-incorrect'">{{ entry.entry.correct ? 'Correct' : 'Incorrect' }}</span><span v-else class="history-draft-label">Draft</span></p></details>
          <div class="history-go-row"><span class="question-accuracy">Accuracy: {{ app.questionAccuracy(item) }}</span><button class="open-favorite" @click="app.openHistoryQuestion(Number(item.id))">Go!</button></div>
        </article>
        <div v-if="!app.historyLog.value.length" class="empty">No answer history yet.</div>
      </div>
    </template>
    <template v-else>
      <div class="favorite-filters"><input v-model="state.favoriteFilter" placeholder="Search question, note or tag"><select v-model="state.favoriteCategory"><option value="">All tags</option><option v-for="category in app.categories" :key="category">{{ category }}</option></select></div>
      <details class="category-manager">
        <summary>Manage tags</summary>
        <form class="category-add" @submit.prevent="addCategory"><input v-model="categoryInput" placeholder="Add a custom tag"><button type="submit">Add</button></form>
        <div class="category-chips"><span v-for="category in app.categories" :key="category" class="category-chip">{{ category }}<button v-if="!app.defaultCategories.includes(category)" type="button" :aria-label="`Remove ${category}`" @click="deleteCategory(category)">×</button></span></div>
      </details>
      <div class="favorites-list"><article v-for="([id, record]) in app.favorites.value" :key="id" class="favorite-card"><div class="favorite-question"><div class="favorite-meta"><strong>{{ record.title || `Question ${id}` }}</strong><button class="remove-favorite quiet" @click="remove(id)">Remove</button></div>
        <FavoriteQuestion v-if="record.question" :question="record.question" preview /><p v-else class="missing-question">Question data is unavailable. It will be fetched from the server when possible.</p>
        <p v-if="record.category" class="favorite-detail">Tag: {{ record.category }}</p><p v-if="record.note" class="favorite-detail">Note: {{ record.note }}</p><button class="open-favorite" @click="app.openFavorite(Number(id))">Details</button>
      </div></article><div v-if="!app.favorites.value.length" class="empty">No matching saved questions.</div></div>
    </template>
  </main>
</template>
