<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { SUBJECTS } from '../services/appController.js';
const props = defineProps({ app: { type: Object, required: true } });
const { state } = props.app;
const isAndroidApp = import.meta.env.VITE_ANDROID_APP === 'true';
const mediaFolderError = ref('');
const forceCache = ref(false);
const homeShell = ref(null);
const showBackToTop = ref(false);
const selected = id => state.printBasket.some(item => String(item.id) === String(id));
const cacheSelected = id => state.cacheSelection.some(item => String(item.id) === String(id));
const selectionActive = computed(() => state.printMode || state.cacheMode);
const continueCompletion = ref(null);
watch(() => props.app.lastAnsweredPaper.value, async entry => {
  continueCompletion.value = null;
  if (!entry) return;
  const completion = await props.app.examHistoryCompletion(entry);
  if (props.app.lastAnsweredPaper.value?.id === entry.id) continueCompletion.value = completion;
}, { immediate: true });
const allVisibleSelected = computed(() => props.app.rankedExams.value.length > 0 && props.app.rankedExams.value.every(({ exam }) => isSelected(exam.id)));
function isSelected(id) { return state.cacheMode ? cacheSelected(id) : selected(id); }
function toggleSelection(exam, checked) {
  if (state.cacheMode) props.app.toggleCacheSelection(exam, checked);
  else props.app.toggleBasket(exam, checked);
}
function toggleAllVisible() {
  const checked = !allVisibleSelected.value;
  props.app.rankedExams.value.forEach(({ exam }) => toggleSelection(exam, checked));
}
const countText = computed(() => state.paperSearch.trim() ? `${props.app.rankedExams.value.length} matching / ${state.exams.length} available` : `${state.exams.length} available`);
const moreButton = ref(null);
const moreMenu = ref(null);
const moreMenuStyle = ref({});
let suppressClickUntil = 0;
let touchSelection = null;
function positionMoreMenu() {
  if (!state.printMenuOpen || !moreButton.value || !moreMenu.value) return;
  const margin = 8; const bounds = moreButton.value.getBoundingClientRect(); const menu = moreMenu.value.getBoundingClientRect();
  const width = Math.min(menu.width, window.innerWidth - margin * 2);
  const left = Math.max(margin, Math.min(bounds.right - width, window.innerWidth - width - margin));
  const below = window.innerHeight - bounds.bottom - margin;
  const top = below >= Math.min(menu.height, window.innerHeight - margin * 2)
    ? bounds.bottom + 6
    : Math.max(margin, bounds.top - Math.min(menu.height, window.innerHeight - margin * 2) - 6);
  moreMenuStyle.value = { left: `${left}px`, top: `${top}px`, maxWidth: `${window.innerWidth - margin * 2}px`, maxHeight: `${window.innerHeight - margin * 2}px` };
}
async function toggleMoreMenu() {
  state.printMenuOpen = !state.printMenuOpen;
  if (state.printMenuOpen) { await nextTick(); positionMoreMenu(); }
}
function openSettings() { state.printMenuOpen = false; state.settingsOpen = true; }
async function changeMediaFolder() {
  mediaFolderError.value = '';
  try {
    const response = await fetch('/android/select-media-folder', { method: 'POST' });
    if (!response.ok) throw new Error('Folder picker request failed');
  } catch {
    mediaFolderError.value = 'Unable to open the TAR folder picker. Please try again.';
  }
}
function onViewportChange() { positionMoreMenu(); }
function updateBackToTop() { showBackToTop.value = (homeShell.value?.scrollTop || 0) > 160; }
function backToTop() { homeShell.value?.scrollTo({ top: 0, behavior: 'smooth' }); }
function onOutsidePointer(event) {
  if (state.printMenuOpen && !event.target.closest('.more-wrap')) state.printMenuOpen = false;
}
function titleParts(title) {
  const text = String(title || ''); const searchTerms = props.app.terms.value;
  if (!searchTerms.length) return [{ text, match: false }];
  const ranges = [];
  searchTerms.forEach(term => { let from = 0; const lower = text.toLocaleLowerCase(); while (from < text.length) { const start = lower.indexOf(term, from); if (start < 0) break; ranges.push([start, start + term.length]); from = start + term.length; } });
  ranges.sort((a, b) => a[0] - b[0]); const merged = ranges.reduce((out, range) => { const last = out.at(-1); if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]); else out.push([...range]); return out; }, []);
  const result = []; let cursor = 0; merged.forEach(([start, end]) => { if (start > cursor) result.push({ text: text.slice(cursor, start), match: false }); result.push({ text: text.slice(start, end), match: true }); cursor = end; });
  if (cursor < text.length) result.push({ text: text.slice(cursor), match: false }); return result;
}
function onCardPointerDown(event, exam) {
  if (!selectionActive.value || event.pointerType === 'touch' || event.button !== 0 || event.target.closest('input')) return;
  const id = String(exam.id); const selectedAtStart = !isSelected(id); let moved = false; const visited = new Set([id]);
  const move = e => {
    if (Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) > 10) moved = true;
    if (!moved) return;
    const hovered = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-paper-card]');
    if (!hovered || visited.has(hovered.dataset.paperCard)) return;
    if (visited.size === 1) toggleSelection(exam, selectedAtStart);
    visited.add(hovered.dataset.paperCard);
    const target = state.exams.find(item => String(item.id) === hovered.dataset.paperCard);
    if (target) toggleSelection(target, selectedAtStart);
  };
  const end = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', end); if (moved) suppressClickUntil = performance.now() + 180; };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', end, { once: true }); document.addEventListener('pointercancel', end, { once: true });
}
function openExam(exam) { if (performance.now() < suppressClickUntil) return; props.app.openPaper(exam.id); }
function onTouchStart(event) {
  const card = event.target.closest('[data-paper-card]');
  if (!selectionActive.value || !card || !event.changedTouches.length) return;
  const touch = event.changedTouches[0]; const exam = state.exams.find(item => String(item.id) === card.dataset.paperCard);
  if (!exam) return;
  clearTimeout(touchSelection?.timer);
  const selection = { identifier: touch.identifier, x: touch.clientX, y: touch.clientY, selected: !isSelected(exam.id), active: false, timer: null };
  touchSelection = selection;
  selection.timer = setTimeout(() => { if (touchSelection !== selection) return; selection.active = true; document.body.classList.add('paper-drag-selecting'); toggleSelection(exam, selection.selected); }, 450);
}
function onTouchMove(event) {
  if (!touchSelection) return;
  const touch = [...event.touches].find(item => item.identifier === touchSelection.identifier);
  if (!touch) return;
  if (!touchSelection.active && Math.hypot(touch.clientX - touchSelection.x, touch.clientY - touchSelection.y) > 10) { clearTimeout(touchSelection.timer); touchSelection = null; return; }
  if (!touchSelection.active) return;
  event.preventDefault();
  const card = document.elementFromPoint(touch.clientX, touch.clientY)?.closest('[data-paper-card]');
  const exam = card && state.exams.find(item => String(item.id) === card.dataset.paperCard);
  if (exam) toggleSelection(exam, touchSelection.selected);
}
function onTouchEnd(event) {
  if (!touchSelection || ![...event.changedTouches].some(item => item.identifier === touchSelection.identifier)) return;
  const wasActive = touchSelection.active; clearTimeout(touchSelection.timer); touchSelection = null;
  if (wasActive) { document.body.classList.remove('paper-drag-selecting'); suppressClickUntil = performance.now() + 180; }
}
function suppressDraggedClick(event) {
  if (performance.now() >= suppressClickUntil || !event.target.closest('[data-paper-card]')) return;
  event.preventDefault(); event.stopImmediatePropagation();
}
onMounted(() => {
  const shell = document.querySelector('.shell'); if (!shell) return;
  shell.addEventListener('click', suppressDraggedClick, true);
  shell.addEventListener('touchstart', onTouchStart, { passive: true }); shell.addEventListener('touchmove', onTouchMove, { passive: false });
  shell.addEventListener('touchend', onTouchEnd, { passive: true }); shell.addEventListener('touchcancel', onTouchEnd, { passive: true });
});
onMounted(() => {
  homeShell.value?.addEventListener('scroll', updateBackToTop, { passive: true });
  updateBackToTop();
});
onMounted(() => {
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);
  document.addEventListener('pointerdown', onOutsidePointer);
});
onMounted(async () => {
  if (!state.restoreHomePosition) return;
  await nextTick();
  requestAnimationFrame(() => {
    homeShell.value?.scrollTo(0, state.homeScrollTop || state.homeScrollY);
    updateBackToTop();
    state.restoreHomePosition = false;
  });
});
onUnmounted(() => {
  clearTimeout(touchSelection?.timer); document.body.classList.remove('paper-drag-selecting');
  homeShell.value?.removeEventListener('scroll', updateBackToTop);
  window.removeEventListener('resize', onViewportChange); window.removeEventListener('scroll', onViewportChange, true);
  document.removeEventListener('pointerdown', onOutsidePointer);
});
</script>
<template>
  <header class="topbar"><div class="brand"><b>OShuaLarKY</b></div><div class="topbar-actions">
    <div class="more-wrap"><button ref="moreButton" class="quiet" :aria-expanded="state.printMenuOpen" @click="toggleMoreMenu">More▾</button>
      <div v-if="state.printMenuOpen" ref="moreMenu" class="more-menu" :style="moreMenuStyle"><button class="more-action" :disabled="state.syncBusy" @click="app.syncFavorites">{{ state.syncBusy ? 'Syncing…' : 'Sync' }}</button><button class="more-settings" @click="openSettings">Settings</button></div>
    </div><button class="quiet" @click="app.navigate('favorites')">{{ state.favoritesTab === 'log' ? 'Log' : state.favoritesTab === 'words' ? 'Words' : 'Fav.' }}</button>
  </div></header>
  <main ref="homeShell" class="shell home-shell">
    <p v-if="state.syncBusy || state.syncMessage" class="sync-result" role="status" aria-live="polite">{{ state.syncBusy ? 'Syncing…' : state.syncMessage }}</p>
    <section class="control-panel"><div class="continue-paper"><div v-if="app.lastAnsweredPaper.value" class="paper-progress continue-progress" role="progressbar" :aria-valuenow="continueCompletion?.percent || 0" aria-valuemin="0" aria-valuemax="100" :aria-label="`Paper completion: ${continueCompletion?.percent || 0}%`"><span class="paper-progress-fill" :style="{ width: `${continueCompletion?.percent || 0}%` }"></span></div><button class="continue-paper-link" :disabled="!app.lastAnsweredPaper.value" @click="app.openExamHistoryEntry(app.lastAnsweredPaper.value)">Continue "{{ app.lastAnsweredPaper.value?.title || 'paper' }}" ?</button><button class="continue-paper-more" @click="app.navigate('exam-history')">more→</button></div><div class="subject-tabs"><button v-for="subject in SUBJECTS" :key="subject.key" class="subject-tab" :class="{ active: state.subject === subject.key }" @click="state.subject = subject.key; app.loadExams()">{{ subject.name }}</button></div>
      <div class="generate-row"><label>Random <input v-model.number="state.randomCount" type="number" min="1" max="100"></label><button class="primary" @click="app.openPaper(null, true)">Go!</button></div>
    </section>
    <div class="paper-search"><input v-model="state.paperSearch" type="search" placeholder="Search papers titles ..." aria-label="Search test papers"></div>
    <div v-if="selectionActive" class="cache-selection-actions"><button @click="toggleAllVisible">{{ allVisibleSelected ? 'Deselect all' : 'Select all' }}</button><span v-if="state.cacheMode">{{ state.cacheSelection.length }} selected</span><label v-if="state.cacheMode" class="cache-force"><input v-model="forceCache" type="checkbox" :disabled="state.cacheProgress?.active">Force</label><button v-if="state.cacheMode" class="primary" :disabled="!state.cacheSelection.length || state.cacheProgress?.active" @click="app.cacheSelectedPapers(forceCache)">Cache!</button></div>
    <section class="section-heading"><h2>{{ SUBJECTS.find(s => s.key === state.subject)?.name }} papers</h2><span>{{ countText }}</span></section>
    <p v-if="state.error" class="error">{{ state.error }}</p><div v-if="state.loading" class="empty">Loading papers…</div>
    <div v-else class="paper-grid" :class="{ 'paper-grid-empty': !app.rankedExams.value.length && state.exams.length }">
      <article v-for="({ exam }) in app.rankedExams.value" :key="exam.id" class="paper-card" :class="{ 'in-basket': state.printMode && selected(exam.id), 'cache-selected': state.cacheMode && cacheSelected(exam.id) }" :data-paper-card="exam.id" @pointerdown="onCardPointerDown($event, exam)">
        <label v-if="selectionActive" class="paper-select" @click.stop><input type="checkbox" :checked="isSelected(exam.id)" :aria-label="state.cacheMode ? `Cache ${exam.title} offline` : `Add ${exam.title} to Test Paper Basket`" @change="toggleSelection(exam, $event.target.checked)"></label>
        <button class="paper-open" @click="openExam(exam)"><span><template v-for="(part, index) in titleParts(exam.title)" :key="index"><mark v-if="part.match" class="paper-match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span><small>{{ exam.time_minutes || 0 }} min, {{ exam.total_score || 0 }} points</small></button>
      </article>
      <div v-if="!state.exams.length && !state.loading" class="empty">No papers available.</div>
      <div v-else-if="!app.rankedExams.value.length" class="empty">No papers match those keywords.</div>
    </div>
  </main>
  <button v-if="showBackToTop" class="back-to-top" type="button" aria-label="Back to top" title="Back to top" @click="backToTop">↑</button>
  <div v-if="state.settingsOpen" class="settings-backdrop" @click.self="state.settingsOpen = false">
    <section class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header class="settings-head"><h2 id="settings-title">Settings</h2><button class="quiet" aria-label="Close settings" @click="state.settingsOpen = false">×</button></header>
      <label class="settings-row"><span>Dark mode</span><input :checked="state.darkMode" type="checkbox" @change="app.setDarkMode($event.target.checked)"></label>
      <label class="settings-row"><span>Print Mode</span><input :checked="state.printMode" type="checkbox" @change="app.setPrintMode($event.target.checked)"></label>
      <label class="settings-row"><span>Cache Papers</span><input :checked="state.cacheMode" type="checkbox" @change="app.setCacheMode($event.target.checked)"></label>
      <div v-if="isAndroidApp" class="settings-row"><span>TAR media folder</span><button type="button" @click="changeMediaFolder">Change</button></div>
      <p v-if="mediaFolderError" class="settings-hint" role="alert">{{ mediaFolderError }}</p>
      <div class="settings-row zoom-row"><span>Page zoom</span><div class="zoom-controls"><button aria-label="Zoom out" :disabled="state.zoomLevel <= 75" @click="app.setZoomLevel(state.zoomLevel - 5)">−</button><output>{{ state.zoomLevel }}%</output><button aria-label="Zoom in" :disabled="state.zoomLevel >= 150" @click="app.setZoomLevel(state.zoomLevel + 5)">+</button><button class="zoom-reset" :disabled="state.zoomLevel === 100" @click="app.setZoomLevel(100)">Reset</button></div></div>
</section>
  </div>
</template>
