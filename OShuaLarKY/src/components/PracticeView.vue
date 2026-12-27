<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import QuestionPart from './QuestionPart.vue';
import FavoriteButton from './FavoriteButton.vue';
const props = defineProps({ app: { type: Object, required: true } });
const { state } = props.app;
const question = computed(() => props.app.currentQuestion());
const questionKey = computed(() => String(question.value?.id || ''));
const scratchpads = reactive({});
const scratchCanvas = ref(null);
const activeScratchpad = computed(() => scratchpads[questionKey.value] || null);
const parts = computed(() => props.app.questionParts(question.value));
const total = computed(() => state.paper?.questions.length || 0);
const submitted = computed(() => question.value && props.app.isSubmitted(question.value));
const record = computed(() => question.value ? props.app.questionRecord(question.value.id) : {});
const note = computed(() => question.value ? record.value.note || '' : '');
const typeLabel = type => ({ single_choice: 'Single choice', multiple_choice: 'Multiple choice', subjective: 'Subjective', group: 'Group' }[type] || type);
const isAnswered = item => props.app.questionParts(item).some(part => { const value = state.answers[part.id]; return (Array.isArray(value) ? value.length > 0 : String(value || '').trim().length > 0) || Boolean(props.app.questionRecord(part.id).highlights?.length); }) || Boolean(props.app.questionRecord(item.id).highlights?.length);
const isCorrect = item => props.app.questionParts(item).every(part => state.submitted[part.id]?.correct);
let dragging = false;
let drawingPointerId = null;
const scratchPointers = new Map();
let pinchGesture = null;
function openScratchpad() {
  if (!questionKey.value) return;
  let pad = scratchpads[questionKey.value];
  if (!pad) {
    pad = scratchpads[questionKey.value] = {
      open: true, strokes: [], zoom: 0.5, offsetX: 0, offsetY: 0
    };
  } else pad.open = true;
}
function scratchContext() {
  const canvas = scratchCanvas.value;
  return canvas?.getContext('2d') || null;
}
function drawScratchStroke(context, stroke) {
  if (!context || !stroke.points.length) return;
  const pad = activeScratchpad.value;
  if (!pad) return;
  context.setTransform(pad.zoom * context.canvas.width, 0, 0, pad.zoom * context.canvas.height, pad.offsetX * context.canvas.width, pad.offsetY * context.canvas.height);
  context.beginPath();
  context.strokeStyle = '#243b59';
  context.lineWidth = 1.5 / (context.canvas.clientWidth * pad.zoom);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const [first, ...rest] = stroke.points;
  context.moveTo(first.x, first.y);
  if (!rest.length) context.lineTo(first.x + .0001, first.y + .0001);
  else rest.forEach(point => context.lineTo(point.x, point.y));
  context.stroke();
}
function redrawScratchpad() {
  const context = scratchContext();
  if (!context || !activeScratchpad.value) return;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  activeScratchpad.value.strokes.forEach(stroke => drawScratchStroke(context, stroke));
}
function scratchPoint(event) {
  const rect = scratchCanvas.value.getBoundingClientRect();
  const pad = activeScratchpad.value;
  const screenX = (event.clientX - rect.left) / rect.width;
  const screenY = (event.clientY - rect.top) / rect.height;
  return { x: (screenX - pad.offsetX) / pad.zoom, y: (screenY - pad.offsetY) / pad.zoom };
}
function startScratchDrawing(event) {
  if (!activeScratchpad.value || (event.button !== undefined && event.button !== 0)) return;
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
  if (event.pointerType === 'touch') {
    scratchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (scratchPointers.size > 1) {
      drawingPointerId = null;
      startScratchPinch();
      return;
    }
  }
  drawingPointerId = event.pointerId;
  const stroke = { points: [scratchPoint(event)] };
  activeScratchpad.value.strokes.push(stroke);
  redrawScratchpad();
}
function continueScratchDrawing(event) {
  if (!activeScratchpad.value) return;
  if (scratchPointers.has(event.pointerId)) {
    scratchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (scratchPointers.size > 1) { updateScratchPinch(); return; }
  }
  if (event.pointerId !== drawingPointerId) return;
  const stroke = activeScratchpad.value.strokes[activeScratchpad.value.strokes.length - 1];
  if (!stroke) return;
  stroke.points.push(scratchPoint(event));
  redrawScratchpad();
}
function startScratchPinch() {
  const points = [...scratchPointers.values()];
  if (points.length < 2 || !activeScratchpad.value) return;
  const rect = scratchCanvas.value.getBoundingClientRect();
  const centerX = ((points[0].x + points[1].x) / 2 - rect.left) / rect.width;
  const centerY = ((points[0].y + points[1].y) / 2 - rect.top) / rect.height;
  pinchGesture = {
    distance: Math.max(1, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)),
    centerX, centerY, zoom: activeScratchpad.value.zoom,
    offsetX: activeScratchpad.value.offsetX, offsetY: activeScratchpad.value.offsetY
  };
}
function updateScratchPinch() {
  if (!pinchGesture || scratchPointers.size < 2 || !activeScratchpad.value) { startScratchPinch(); return; }
  const points = [...scratchPointers.values()];
  const distance = Math.max(1, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y));
  const rect = scratchCanvas.value.getBoundingClientRect();
  const centerX = ((points[0].x + points[1].x) / 2 - rect.left) / rect.width;
  const centerY = ((points[0].y + points[1].y) / 2 - rect.top) / rect.height;
  const pad = activeScratchpad.value;
  pad.zoom = Math.max(.15, Math.min(5, pinchGesture.zoom * distance / pinchGesture.distance));
  pad.offsetX = centerX - ((pinchGesture.centerX - pinchGesture.offsetX) / pinchGesture.zoom) * pad.zoom;
  pad.offsetY = centerY - ((pinchGesture.centerY - pinchGesture.offsetY) / pinchGesture.zoom) * pad.zoom;
  redrawScratchpad();
}
function stopScratchDrawing(event) {
  if (event.pointerId === drawingPointerId) drawingPointerId = null;
  if (scratchPointers.delete(event.pointerId)) {
    pinchGesture = null;
    if (scratchPointers.size > 1) startScratchPinch();
  }
}
function undoScratchpad() {
  if (!activeScratchpad.value?.strokes.length) return;
  activeScratchpad.value.strokes.pop();
  redrawScratchpad();
}
function clearScratchpad() {
  if (!activeScratchpad.value) return;
  activeScratchpad.value.strokes = [];
  redrawScratchpad();
}
function resizeScratchCanvas() {
  if (!scratchCanvas.value) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const rect = scratchCanvas.value.getBoundingClientRect();
  scratchCanvas.value.width = Math.round(rect.width * ratio);
  scratchCanvas.value.height = Math.round(rect.height * ratio);
  redrawScratchpad();
}
watch([questionKey, () => activeScratchpad.value?.open], async ([, isOpen]) => {
  if (!isOpen) return;
  await nextTick();
  resizeScratchCanvas();
  redrawScratchpad();
});
onMounted(() => window.addEventListener('resize', resizeScratchCanvas));
onUnmounted(() => window.removeEventListener('resize', resizeScratchCanvas));
function resizeGroup(event) {
  if (!dragging || !question.value) return;
  const container = event.currentTarget.parentElement.getBoundingClientRect(); const landscape = window.matchMedia('(orientation: landscape)').matches;
  const position = landscape ? event.clientX - container.left : event.clientY - container.top; const size = landscape ? container.width : container.height;
  state.groupSplit = Math.max(20, Math.min(80, (position / size) * 100));
}
function startResize(event) { dragging = true; event.currentTarget.setPointerCapture(event.pointerId); }
function stopResize() { dragging = false; }
function draft(q, value) { props.app.saveDraft(q, value); }
async function exclude(q, key) { await props.app.toggleExcluded(q, key); }
function highlight(q, data) { props.app.addHighlight(q, data); }
function clearHighlights(q, range) { props.app.clearHighlightRange(q, range); }
function updateNote(value) {
  props.app.setNote(value);
}
function selectSheet(index) { props.app.setIndex(index); }
</script>
<template>
  <template v-if="question">
    <header class="topbar"><button class="back" @click="app.backFromPractice">←</button><div class="paper-title">{{ state.paper.generated ? `Random practice${state.paper.local ? ' (local)' : ''}` : state.paper.exam.title }} <span>{{ state.index + 1 }} / {{ total }}</span></div><div class="topbar-actions"><FavoriteButton :active="record.favorite" active-label="Remove question favorite" inactive-label="Favorite question" @toggle="app.toggleFavorite" /><button class="quiet scratchpad-toggle" @click="openScratchpad">Scratch pad</button><button class="quiet" @click="state.answerSheetOpen = true">Ans. sheet</button></div></header>
    <main class="practice-shell" :class="{ 'group-practice': question.question_type === 'group' }"><div class="practice-head"><p class="eyebrow">{{ typeLabel(question.question_type) }}, {{ question.points || parts.reduce((sum, part) => sum + Number(part.points || 0), 0) }} points</p></div>
      <article class="question-card"><div v-if="question.question_type === 'group'" class="group-layout" :style="{ '--group-split': `${state.groupSplit}%` }"><div class="group-material"><QuestionPart :question="question" :app="app" @draft="draft" @exclude="exclude" @highlight="highlight" @clear-highlights="clearHighlights" /></div><div class="group-divider" role="separator" aria-label="Resize group question panes" tabindex="0" @pointerdown="startResize" @pointermove="resizeGroup" @pointerup="stopResize" @pointercancel="stopResize"></div><div class="group-questions"><QuestionPart v-for="part in parts" :key="part.id" :question="part" :app="app" group @draft="draft" @exclude="exclude" @highlight="highlight" @clear-highlights="clearHighlights" /></div></div><QuestionPart v-else :question="question" :app="app" @draft="draft" @exclude="exclude" @highlight="highlight" @clear-highlights="clearHighlights" /></article>
      <aside v-if="state.studyToolsOpen" class="study-tools"><label><select :value="record.category || ''" @change="app.setCategory($event.target.value)"><option value="">Uncategorized</option><option v-for="category in app.categories" :key="category">{{ category }}</option></select></label><label class="note-label"> <input :value="note" placeholder="Add a note" @input="updateNote($event.target.value)" @blur="app.flushCurrentNote"></label><button class="study-tools-close quiet" aria-label="Close study tools" @click="app.setStudyToolsOpen(false)">×</button></aside>
      <div class="practice-actions"><button class="quiet" :disabled="state.index === 0" @click="app.setIndex(state.index - 1)">←Prev.</button><span v-if="submitted" class="saved-answer practice-action-status">Answer recorded</span><button v-else class="primary" @click="app.submitQuestion">Submit</button><button class="primary" :disabled="state.index === total - 1" @click="app.setIndex(state.index + 1)">Next→</button></div>
    </main>
    <section v-if="activeScratchpad?.open" class="scratchpad" aria-label="Scratchpad">
      <header class="scratchpad-toolbar">
        <button type="button" aria-label="Undo last stroke" :disabled="!activeScratchpad.strokes.length" @click="undoScratchpad">Undo</button>
        <button type="button" :disabled="!activeScratchpad.strokes.length" @click="clearScratchpad">Clear</button>
        <button type="button" aria-label="Close scratchpad" @click="activeScratchpad.open = false">×</button>
      </header>
      <canvas ref="scratchCanvas" class="scratchpad-canvas" width="1200" height="900" aria-label="Write your scratch work here"
        @pointerdown="startScratchDrawing" @pointermove="continueScratchDrawing" @pointerup="stopScratchDrawing" @pointercancel="stopScratchDrawing"></canvas>
    </section>
    <div v-if="state.answerSheetOpen" class="sheet-backdrop" @click.self="state.answerSheetOpen = false"><section class="answer-sheet" role="dialog" aria-modal="true"><div class="sheet-head"><h2>Answer sheet</h2><button class="quiet" @click="state.answerSheetOpen = false">×</button></div><div class="sheet-grid"><button v-for="(item, index) in state.paper.questions" :key="item.id" class="sheet-number" :class="[props.app.isSubmitted(item) ? (isCorrect(item) ? 'correct' : 'wrong') : isAnswered(item) ? 'answered' : 'unanswered', { current: index === state.index }]" :aria-current="index === state.index ? 'step' : undefined" @click="selectSheet(index)">{{ item.question_no || index + 1 }}</button></div><div class="sheet-legend"><span><i class="unanswered"></i>Unanswered</span><span><i class="answered"></i>Answered</span><span><i class="correct"></i>Correct</span><span><i class="wrong"></i>Incorrect</span></div></section></div>
  </template>
  <main v-else class="shell"><button class="quiet" @click="app.backFromPractice">← Back</button><div class="empty">This practice set has no questions.</div></main>
</template>
