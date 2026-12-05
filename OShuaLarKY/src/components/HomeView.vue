<script setup>
import { computed, nextTick, onMounted, onUnmounted } from 'vue';
import { SUBJECTS } from '../services/appController.js';
const props = defineProps({ app: { type: Object, required: true } });
const { state } = props.app;
const selected = id => state.printBasket.some(item => String(item.id) === String(id));
const countText = computed(() => state.paperSearch.trim() ? `${props.app.rankedExams.value.length} matching / ${state.exams.length} available` : `${state.exams.length} available`);
let suppressClickUntil = 0;
let touchSelection = null;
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
  if (!state.printMode || event.pointerType === 'touch' || event.button !== 0 || event.target.closest('input')) return;
  const card = event.currentTarget; const id = String(exam.id); const selectedAtStart = !selected(id); let moved = false; const visited = new Set([id]);
  const move = e => {
    if (Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) > 10) moved = true;
    if (!moved) return;
    const hovered = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-paper-card]');
    if (!hovered || visited.has(hovered.dataset.paperCard)) return;
    if (visited.size === 1) props.app.toggleBasket(exam, selectedAtStart);
    visited.add(hovered.dataset.paperCard);
    const target = state.exams.find(item => String(item.id) === hovered.dataset.paperCard);
    if (target) props.app.toggleBasket(target, selectedAtStart);
  };
  const end = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', end); if (moved) suppressClickUntil = performance.now() + 180; };
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', end, { once: true }); document.addEventListener('pointercancel', end, { once: true });
}
function openExam(exam) { if (performance.now() < suppressClickUntil) return; props.app.openPaper(exam.id); }
function onTouchStart(event) {
  const card = event.target.closest('[data-paper-card]');
  if (!state.printMode || !card || !event.changedTouches.length) return;
  const touch = event.changedTouches[0]; const exam = state.exams.find(item => String(item.id) === card.dataset.paperCard);
  if (!exam) return;
  clearTimeout(touchSelection?.timer);
  const selection = { identifier: touch.identifier, x: touch.clientX, y: touch.clientY, selected: !selected(exam.id), active: false, timer: null };
  touchSelection = selection;
  selection.timer = setTimeout(() => { if (touchSelection !== selection) return; selection.active = true; document.body.classList.add('paper-drag-selecting'); props.app.toggleBasket(exam, selection.selected); }, 450);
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
  if (exam) props.app.toggleBasket(exam, touchSelection.selected);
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
onMounted(async () => {
  if (!state.restoreHomePosition) return;
  await nextTick();
  requestAnimationFrame(() => {
    window.scrollTo(0, state.homeScrollY);
    const printShell = document.querySelector('#root.print-layout-active > .shell');
    if (printShell) printShell.scrollTop = state.homeScrollTop;
    state.restoreHomePosition = false;
  });
});
onUnmounted(() => { clearTimeout(touchSelection?.timer); document.body.classList.remove('paper-drag-selecting'); });
</script>
<template>
  <header class="topbar"><div class="brand"><b>OShuaLarKY</b></div><div class="topbar-actions">
    <div class="more-wrap"><button class="quiet" :aria-expanded="state.printMenuOpen" @click="state.printMenuOpen = !state.printMenuOpen">More▾</button>
      <div v-if="state.printMenuOpen" class="more-menu"><button class="more-action" :disabled="state.syncBusy" @click="app.syncFavorites">{{ state.syncBusy ? 'Syncing…' : 'Sync' }}</button><label><input v-model="state.printMode" type="checkbox" @change="state.printMenuOpen = false"> Print Mode</label><label><input :checked="state.darkMode" type="checkbox" @change="app.setDarkMode($event.target.checked)"> Dark mode</label><small v-if="state.syncMessage" class="sync-message">{{ state.syncMessage }}</small></div>
    </div><button class="quiet" @click="app.navigate('favorites')">Fav. <span>{{ app.favorites.value.length }}</span></button>
  </div></header>
  <main class="shell">
    <section class="control-panel"><div class="subject-tabs"><button v-for="subject in SUBJECTS" :key="subject.key" class="subject-tab" :class="{ active: state.subject === subject.key }" @click="state.subject = subject.key; app.loadExams()">{{ subject.name }}</button></div>
      <div class="generate-row"><label>Random <input v-model.number="state.randomCount" type="number" min="1" max="100"></label><button class="primary" @click="app.openPaper(null, true)">Go!</button></div>
    </section>
    <div class="paper-search"><input v-model="state.paperSearch" type="search" placeholder="Search papers titles ..." aria-label="Search test papers"></div>
    <section class="section-heading"><h2>{{ SUBJECTS.find(s => s.key === state.subject)?.name }} papers</h2><span>{{ countText }}</span></section>
    <p v-if="state.error" class="error">{{ state.error }}</p><div v-if="state.loading" class="empty">Loading papers…</div>
    <div v-else class="paper-grid" :class="{ 'paper-grid-empty': !app.rankedExams.value.length && state.exams.length }">
      <article v-for="({ exam }) in app.rankedExams.value" :key="exam.id" class="paper-card" :class="{ 'in-basket': selected(exam.id) }" :data-paper-card="exam.id" @pointerdown="onCardPointerDown($event, exam)">
        <label v-if="state.printMode" class="paper-select" @click.stop><input type="checkbox" :checked="selected(exam.id)" :aria-label="`Add ${exam.title} to Test Paper Basket`" @change="app.toggleBasket(exam, $event.target.checked)"></label>
        <button class="paper-open" @click="openExam(exam)"><span><template v-for="(part, index) in titleParts(exam.title)" :key="index"><mark v-if="part.match" class="paper-match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span><small>{{ exam.time_minutes || 0 }} min, {{ exam.total_score || 0 }} points</small></button>
      </article>
      <div v-if="!state.exams.length && !state.loading" class="empty">No papers available.</div>
      <div v-else-if="!app.rankedExams.value.length" class="empty">No papers match those keywords.</div>
    </div>
  </main>
</template>
