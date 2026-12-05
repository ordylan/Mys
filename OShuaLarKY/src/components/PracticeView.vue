<script setup>
import { computed } from 'vue';
import QuestionPart from './QuestionPart.vue';
const props = defineProps({ app: { type: Object, required: true } });
const { state } = props.app;
const question = computed(() => props.app.currentQuestion());
const parts = computed(() => props.app.questionParts(question.value));
const total = computed(() => state.paper?.questions.length || 0);
const submitted = computed(() => question.value && props.app.isSubmitted(question.value));
const record = computed(() => question.value ? props.app.questionRecord(question.value.id) : {});
const typeLabel = type => ({ single_choice: 'Single choice', multiple_choice: 'Multiple choice', subjective: 'Subjective', group: 'Group' }[type] || type);
const isAnswered = item => props.app.questionParts(item).some(part => { const value = state.answers[part.id]; return Array.isArray(value) ? value.length > 0 : String(value || '').trim().length > 0; });
const isCorrect = item => props.app.questionParts(item).every(part => state.submitted[part.id]?.correct);
let dragging = false;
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
function selectSheet(index) { props.app.setIndex(index); }
</script>
<template>
  <template v-if="question">
    <header class="topbar"><button class="back" @click="app.backFromPractice">←</button><div class="paper-title">{{ state.paper.generated ? 'Random practice' : state.paper.exam.title }} <span>{{ state.index + 1 }} / {{ total }}</span></div><div class="topbar-actions"><button class="bookmark quiet" :class="{ active: record.favorite }" @click="app.toggleFavorite">{{ record.favorite ? '★' : '☆' }}</button><button class="quiet" @click="state.answerSheetOpen = true">Ans. sheet</button></div></header>
    <main class="practice-shell" :class="{ 'group-practice': question.question_type === 'group' }"><div class="practice-head"><p class="eyebrow">{{ typeLabel(question.question_type) }}, {{ question.points || parts.reduce((sum, part) => sum + Number(part.points || 0), 0) }} points</p></div>
      <article class="question-card"><div v-if="question.question_type === 'group'" class="group-layout" :style="{ '--group-split': `${state.groupSplit}%` }"><div class="group-material"><QuestionPart :question="question" :app="app" @draft="draft" @exclude="exclude" /></div><div class="group-divider" role="separator" aria-label="Resize group question panes" tabindex="0" @pointerdown="startResize" @pointermove="resizeGroup" @pointerup="stopResize" @pointercancel="stopResize"></div><div class="group-questions"><QuestionPart v-for="part in parts" :key="part.id" :question="part" :app="app" group @draft="draft" @exclude="exclude" /></div></div><QuestionPart v-else :question="question" :app="app" @draft="draft" @exclude="exclude" /></article>
      <aside v-if="(state.studyToolsOpen || record.favorite) && !state.studyToolsDismissed" class="study-tools"><label><select :value="record.category || ''" @change="app.setCategory($event.target.value)"><option value="">Uncategorized</option><option v-for="category in app.categories" :key="category">{{ category }}</option></select></label><label class="note-label"> <input :value="record.note || ''" placeholder="Add a note" @input="app.setNote($event.target.value)" @blur="app.flushCurrentNote"></label><button class="study-tools-close quiet" aria-label="Close study tools" @click="state.studyToolsDismissed = true">×</button></aside>
      <div class="practice-actions"><button class="quiet" :disabled="state.index === 0" @click="app.setIndex(state.index - 1)">←Prev.</button><span v-if="submitted" class="saved-answer practice-action-status">Answer recorded</span><button v-else class="primary" @click="app.submitQuestion">Submit</button><button class="primary" :disabled="state.index === total - 1" @click="app.setIndex(state.index + 1)">Next→</button></div>
    </main>
    <div v-if="state.answerSheetOpen" class="sheet-backdrop" @click.self="state.answerSheetOpen = false"><section class="answer-sheet" role="dialog" aria-modal="true"><div class="sheet-head"><h2>Answer sheet</h2><button class="quiet" @click="state.answerSheetOpen = false">×</button></div><div class="sheet-grid"><button v-for="(item, index) in state.paper.questions" :key="item.id" class="sheet-number" :class="props.app.isSubmitted(item) ? (isCorrect(item) ? 'correct' : 'wrong') : isAnswered(item) ? 'answered' : 'unanswered'" @click="selectSheet(index)">{{ item.question_no || index + 1 }}</button></div><div class="sheet-legend"><span><i class="unanswered"></i>Unanswered</span><span><i class="answered"></i>Answered</span><span><i class="correct"></i>Correct</span><span><i class="wrong"></i>Incorrect</span></div></section></div>
  </template>
  <main v-else class="shell"><button class="quiet" @click="app.backFromPractice">← Back</button><div class="empty">This practice set has no questions.</div></main>
</template>
