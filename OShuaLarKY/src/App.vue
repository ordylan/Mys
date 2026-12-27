<script setup>
import { computed, onMounted, onUnmounted } from 'vue';
import LoginView from './components/LoginView.vue';
import HomeView from './components/HomeView.vue';
import FavoritesView from './components/FavoritesView.vue';
import ExamHistoryView from './components/ExamHistoryView.vue';
import FavoriteQuestion from './components/FavoriteQuestion.vue';
import PracticeView from './components/PracticeView.vue';
import PrintBasket from './components/PrintBasket.vue';
import { createAppController } from './services/appController.js';

const app = createAppController();
const { state } = app;
const showBasket = computed(() => state.printMode && state.view !== 'login');
const progress = computed(() => state.view === 'practice' && state.paper?.questions?.length ? `${((state.index + 1) / state.paper.questions.length) * 100}%` : '0%');
const cacheProgressPercent = computed(() => state.cacheProgress?.total ? Math.round((state.cacheProgress.done / state.cacheProgress.total) * 100) : 0);
const rootClasses = computed(() => ({ 'print-layout-active': showBasket.value, 'practice-layout-active': state.view === 'practice', 'home-layout-active': state.view === 'home' }));
let resizingBasket = false;
function startBasketResize(event) { resizingBasket = true; event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault(); }
function resizeBasket(event) {
  if (!resizingBasket) return;
  const root = document.querySelector('#root'); const bounds = root.getBoundingClientRect();
  if (window.matchMedia('(max-width: 800px)').matches) root.style.setProperty('--basket-height', `${Math.max(220, Math.min(bounds.bottom - event.clientY, bounds.height * .65))}px`);
  else root.style.setProperty('--basket-width', `${Math.max(240, Math.min(bounds.right - event.clientX, bounds.width * .55))}px`);
}
function stopBasketResize() { resizingBasket = false; }
function onRouteChange() { app.restoreRoute(); }
function onSelectionChange() { if (window.getSelection()?.isCollapsed) app.updateLayoutViewportHeight(); }
function onConfirmKeydown(event) {
  if (event.key !== 'Escape') return;
  if (state.cacheProgress) { if (!state.cacheProgress.active) app.closeCacheProgress(); return; }
  if (state.confirmDialog) app.resolveConfirm(null);
}
function onLookupUnauthorized() { state.view = 'login'; }
onMounted(() => {
  window.__oshualarkyAndroidBack = () => {
    if (state.cacheProgress) { if (!state.cacheProgress.active) app.closeCacheProgress(); return true; }
    if (state.confirmDialog) { app.resolveConfirm(null); return true; }
    if (location.hash && location.hash !== '#/') { history.back(); return true; }
    return false;
  };
  app.setZoomLevel(state.zoomLevel);
  window.addEventListener('resize', app.updateLayoutViewportHeight);
  window.visualViewport?.addEventListener('resize', app.updateLayoutViewportHeight);
  document.addEventListener('selectionchange', onSelectionChange);
  window.addEventListener('popstate', onRouteChange);
  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('keydown', onConfirmKeydown);
  window.addEventListener('oshualarky:unauthorized', onLookupUnauthorized);
  const localhost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.hostname.endsWith('.localhost');
  if ('serviceWorker' in navigator && !localhost && import.meta.env.VITE_ANDROID_APP !== 'true') window.addEventListener('load', () => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {}), { once: true });
  app.initialize();
});
onUnmounted(() => { delete window.__oshualarkyAndroidBack; window.removeEventListener('popstate', onRouteChange); window.removeEventListener('hashchange', onRouteChange); window.removeEventListener('keydown', onConfirmKeydown); window.removeEventListener('oshualarky:unauthorized', onLookupUnauthorized); window.removeEventListener('resize', app.updateLayoutViewportHeight); window.visualViewport?.removeEventListener('resize', app.updateLayoutViewportHeight); document.removeEventListener('selectionchange', onSelectionChange); });
</script>

<template>
  <div id="progressBar" aria-hidden="true" :style="{ width: progress }"></div>
  <div id="root" :class="rootClasses">
    <LoginView v-if="state.view === 'login'" :state="state" @submit="app.signIn" />
    <HomeView v-else-if="state.view === 'home'" :app="app" />
    <FavoritesView v-else-if="state.view === 'favorites'" :app="app" />
    <ExamHistoryView v-else-if="state.view === 'exam-history'" :app="app" />
    <PracticeView v-else-if="state.view === 'practice'" :app="app" />
    <section v-else-if="state.view === 'question'" class="single-question-view">
      <header class="topbar"><button class="back" @click="app.backFromQuestion">←</button><div class="paper-title">{{ state.records[state.openQuestionId]?.title || `Question ${state.openQuestionId}` }}</div><div class="topbar-actions"><button class="primary" @click="app.startQuestionPractice()">Start</button></div></header>
      <main class="shell single-question-shell">
        <div v-if="state.records[state.openQuestionId]?.category || state.records[state.openQuestionId]?.note" class="single-question-meta">
          <p v-if="state.records[state.openQuestionId]?.category" class="favorite-detail">Tag: {{ state.records[state.openQuestionId].category }}</p>
          <p v-if="state.records[state.openQuestionId]?.note" class="favorite-detail">Note: {{ state.records[state.openQuestionId].note }}</p>
        </div>
        <FavoriteQuestion v-if="state.records[state.openQuestionId]?.question" :question="state.records[state.openQuestionId].question" />
        <p v-else class="missing-question">Question data is unavailable.</p>
        <details v-if="app.answerHistory(state.openQuestionId).length" class="all-history"><summary>All previous answers ({{ app.answerHistory(state.openQuestionId).length }})</summary>
          <ol><li v-for="attempt in app.answerHistory(state.openQuestionId)" :key="attempt.index"><time :datetime="attempt.timestamp">{{ attempt.timestamp ? new Date(attempt.timestamp).toLocaleString() : 'Time unavailable' }}</time><span>{{ Array.isArray(attempt.entry.answer) ? attempt.entry.answer.join(', ') : attempt.entry.answer }}</span><strong v-if="attempt.entry.submitted">{{ attempt.entry.correct ? 'Correct' : 'Incorrect' }}</strong><span v-else>Draft</span></li></ol>
        </details>
      </main>
    </section>
    <HomeView v-else :app="app" />
    <template v-if="showBasket">
      <div class="group-divider print-divider" role="separator" aria-label="Resize page and Test Paper Basket" tabindex="0"
        @pointerdown="startBasketResize" @pointermove="resizeBasket" @pointerup="stopBasketResize" @pointercancel="stopBasketResize"></div>
      <PrintBasket :app="app" />
    </template>
  </div>
  <div v-if="state.confirmDialog" class="confirm-backdrop" @click.self="app.resolveConfirm(null)">
    <section class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message">
      <h2 id="confirm-title">{{ state.confirmDialog.title }}</h2>
      <p id="confirm-message">{{ state.confirmDialog.message }}</p>
      <div class="confirm-actions">
        <button class="quiet" @click="app.resolveConfirm(false)">{{ state.confirmDialog.cancelText }}</button>
        <button class="primary" autofocus @click="app.resolveConfirm(true)">{{ state.confirmDialog.confirmText }}</button>
      </div>
    </section>
  </div>
  <div v-if="state.cacheProgress" class="cache-progress-backdrop">
    <section class="cache-progress-dialog" role="dialog" aria-modal="true" aria-labelledby="cache-progress-title" aria-describedby="cache-progress-status">
      <h2 id="cache-progress-title">{{ state.cacheProgress.active ? 'Caching test papers' : 'Cache complete' }}</h2>
      <p id="cache-progress-status" class="cache-progress-status" aria-live="polite">
        {{ state.cacheProgress.active ? `Processing ${state.cacheProgress.done} of ${state.cacheProgress.total}` : `Processed ${state.cacheProgress.total} test papers` }}
      </p>
      <progress class="cache-progress-bar" :value="state.cacheProgress.done" :max="state.cacheProgress.total" :aria-label="`Caching progress: ${cacheProgressPercent}%`"></progress>
      <strong class="cache-progress-percent">{{ cacheProgressPercent }}%</strong>
      <p v-if="state.cacheProgress.currentTitle" class="cache-current-paper">Now: {{ state.cacheProgress.currentTitle }}</p>
      <div class="cache-progress-summary">
        <span>Cached <b>{{ state.cacheProgress.cached }}</b></span>
        <span>Already available <b>{{ state.cacheProgress.skipped }}</b></span>
        <span>Failed <b>{{ state.cacheProgress.failed }}</b></span>
      </div>
      <ul v-if="state.cacheProgress.errors.length" class="cache-progress-errors"><li v-for="error in state.cacheProgress.errors" :key="error">{{ error }}</li></ul>
      <button v-if="!state.cacheProgress.active" class="primary cache-progress-close" autofocus @click="app.closeCacheProgress">Done</button>
      <p v-else class="cache-progress-hint">Keep this window open while the selected papers are being cached.</p>
    </section>
  </div>
</template>
