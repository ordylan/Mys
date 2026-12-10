<script setup>
import { computed, onMounted, onUnmounted } from 'vue';
import LoginView from './components/LoginView.vue';
import HomeView from './components/HomeView.vue';
import FavoritesView from './components/FavoritesView.vue';
import FavoriteQuestion from './components/FavoriteQuestion.vue';
import PracticeView from './components/PracticeView.vue';
import PrintBasket from './components/PrintBasket.vue';
import { createAppController } from './services/appController.js';

const app = createAppController();
const { state } = app;
const showBasket = computed(() => state.printMode && state.view !== 'login');
const progress = computed(() => state.view === 'practice' && state.paper?.questions?.length ? `${((state.index + 1) / state.paper.questions.length) * 100}%` : '0%');
const rootClasses = computed(() => ({ 'print-layout-active': showBasket.value, 'practice-layout-active': state.view === 'practice' }));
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
function onConfirmKeydown(event) { if (event.key === 'Escape' && state.confirmDialog) app.resolveConfirm(null); }
function onLookupUnauthorized() { state.view = 'login'; }
onMounted(() => {
  window.__oshualarkyAndroidBack = () => {
    if (state.confirmDialog) { app.resolveConfirm(null); return true; }
    if (location.hash && location.hash !== '#/') { history.back(); return true; }
    return false;
  };
  app.setZoomLevel(state.zoomLevel);
  window.addEventListener('resize', app.updateLayoutViewportHeight);
  window.visualViewport?.addEventListener('resize', app.updateLayoutViewportHeight);
  window.addEventListener('popstate', onRouteChange);
  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('keydown', onConfirmKeydown);
  window.addEventListener('oshualarky:unauthorized', onLookupUnauthorized);
  const localhost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.hostname.endsWith('.localhost');
  if ('serviceWorker' in navigator && !localhost && import.meta.env.VITE_ANDROID_APP !== 'true') window.addEventListener('load', () => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {}), { once: true });
  app.initialize();
});
onUnmounted(() => { delete window.__oshualarkyAndroidBack; window.removeEventListener('popstate', onRouteChange); window.removeEventListener('hashchange', onRouteChange); window.removeEventListener('keydown', onConfirmKeydown); window.removeEventListener('oshualarky:unauthorized', onLookupUnauthorized); window.removeEventListener('resize', app.updateLayoutViewportHeight); window.visualViewport?.removeEventListener('resize', app.updateLayoutViewportHeight); });
</script>

<template>
  <div id="progressBar" aria-hidden="true" :style="{ width: progress }"></div>
  <div id="root" :class="rootClasses">
    <LoginView v-if="state.view === 'login'" :state="state" @submit="app.signIn" />
    <HomeView v-else-if="state.view === 'home'" :app="app" />
    <FavoritesView v-else-if="state.view === 'favorites'" :app="app" />
    <PracticeView v-else-if="state.view === 'practice'" :app="app" />
    <section v-else-if="state.view === 'question'" class="single-question-view">
      <header class="topbar"><button class="back" @click="app.backFromQuestion">←</button><div class="paper-title">{{ state.records[state.openQuestionId]?.title || `Question ${state.openQuestionId}` }}</div></header>
      <main class="shell single-question-shell">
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
</template>
