<script setup>
import { computed, ref } from 'vue';
import { rewriteMediaHtml, retryMediaResourceOnline } from '../services/mediaUrl.js';
import WordLookupText from './WordLookupText.vue';
const props = defineProps({ question: { type: Object, required: true }, app: { type: Object, required: true }, group: Boolean });
const emit = defineEmits(['draft', 'exclude', 'highlight', 'clear-highlights']);
const options = computed(() => Array.isArray(props.question.options_json) ? props.question.options_json : []);
const selected = computed(() => props.app.answerValue(props.question));
const submitted = computed(() => props.app.state.submitted[props.question.id]);
const record = computed(() => props.app.questionRecord(props.question.id));
const zoomedQuestionImage = ref(null);
const excluded = computed(() => record.value.excluded || []);
const highlights = computed(() => {
  const saved = record.value.highlights || [];
  if (!props.app.state.practiceFreshStart) return saved;
  const hiddenIds = props.app.state.practiceHiddenHighlightIds[String(props.question.id)] || [];
  return saved.filter(item => !hiddenIds.includes(item.id));
});
const answerKeyMissingRichContent = computed(() => {
  const answer = String(props.question.answer_key || '');
  const explanation = String(props.question.explanation_html || '');
  if (!answer.trim() || !explanation) return false;
  const plainText = value => {
    const text = typeof DOMParser !== 'undefined'
      ? new DOMParser().parseFromString(value, 'text/html').body.textContent || ''
      : value.replace(/<[^>]*>/g, ' ');
    return text.replace(/[\s\u00a0]+/g, '');
  };
  if (plainText(answer) !== plainText(explanation)) return false;
  return ['img', 'audio', 'video', 'svg', 'math', 'sub', 'sup'].some(tag => {
    const tagPattern = new RegExp(`<${tag}\\b`, 'i');
    return tagPattern.test(explanation) && !tagPattern.test(answer);
  });
});
const content = computed(() => props.question.content_html
  ? rewriteMediaHtml(props.question.content_html.replace(/<div>\s*(?:&nbsp;|\u00a0)?\s*<\/div>/gi, '').replace(/(?:\s*<br\s*\/?\s*>\s*){2,}/gi, '<br>').replace(/<ul\s+class=["']options["'][\s\S]*?<\/ul>/gi, ''))
  : `<p>${escapeText(props.question.content_text || '')}</p>`);
function escapeText(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
function checked(key) { return Array.isArray(selected.value) ? selected.value.includes(key) : selected.value === key; }
function result(option) { if (!submitted.value) return ''; const correct = (props.question.answer_key || '').split(',').map(value => value.trim()).includes(option.key); return correct ? 'correct' : checked(option.key) ? 'wrong' : ''; }
function onChoiceChange(event, option) {
  const value = props.question.question_type === 'multiple_choice'
    ? [...event.currentTarget.closest('.options').querySelectorAll('input:checked')].map(input => input.value)
    : event.target.value;
  emit('draft', props.question, value);
}
let pressTimer; let longPressed = false;
function startPress(option) { longPressed = false; pressTimer = setTimeout(() => { longPressed = true; emit('exclude', props.question, option.key); }, 500); }
function finishPress() { clearTimeout(pressTimer); }
function optionClick(event, option) { if (longPressed) { event.preventDefault(); longPressed = false; return; } if (excluded.value.includes(option.key)) { event.preventDefault(); emit('exclude', props.question, option.key); } }
function onLookupUnauthorized() { props.app.state.view = 'login'; }
function onMediaError(event) { if (event.target instanceof HTMLImageElement || event.target instanceof HTMLMediaElement) retryMediaResourceOnline(event.target); }
function openQuestionImage(event) {
  if (!(event.target instanceof HTMLImageElement) || event.target.closest('.options, .image-zoom-backdrop')) return;
  zoomedQuestionImage.value = {
    src: event.target.currentSrc || event.target.src,
    alt: event.target.alt || 'Enlarged question image'
  };
}
function closeQuestionImage() {
  zoomedQuestionImage.value = null;
  const viewport = document.querySelector('meta[name="viewport"]');
  if (!viewport) return;
  const originalContent = viewport.content;
  viewport.content = `${originalContent}, maximum-scale=1`;
  setTimeout(() => { viewport.content = originalContent; }, 100);
}
</script>
<template>
  <section :class="{ subquestion: group }" @click="openQuestionImage"><WordLookupText class="question-content" :html="content" :highlights="highlights" :on-unauthorized="onLookupUnauthorized" @highlight="emit('highlight', question, $event)" @clear-highlights="emit('clear-highlights', question, $event)" />
    <div v-if="options.length" class="options"><label v-for="option in options" :key="option.key" class="option" :class="{ selected: checked(option.key), excluded: excluded.includes(option.key), [result(option)]: Boolean(result(option)) }" @pointerdown="startPress(option)" @pointerup="finishPress" @pointerleave="finishPress" @pointercancel="finishPress" @contextmenu.prevent @click="optionClick($event, option)">
      <input :type="question.question_type === 'multiple_choice' ? 'checkbox' : 'radio'" :name="`answer-${question.id}`" :value="option.key" :checked="checked(option.key)" :disabled="excluded.includes(option.key)" @change="onChoiceChange($event, option)"><b>{{ option.key }}</b><span>{{ option.text }}</span>
    </label></div>
    <textarea v-else-if="question.question_type !== 'group'" :value="selected" placeholder="Write your answer..." @input="emit('draft', question, $event.target.value)"></textarea>
    <div v-if="submitted && question.question_type !== 'group'" class="answer-box" :class="submitted.correct ? 'good' : 'bad'" @error.capture="onMediaError"><button class="answer-result quiet" @click="app.toggleSubmittedCorrect(question)">{{ submitted.correct ? 'Correct' : 'Check your answer' }}</button><span v-if="!answerKeyMissingRichContent">Key: {{ question.answer_key || 'No answer available' }}</span><div v-if="question.explanation_html" class="explanation-content" v-html="rewriteMediaHtml(question.explanation_html)"></div></div>
  </section>
  <Teleport to="body"><div v-if="zoomedQuestionImage" class="image-zoom-backdrop" role="button" tabindex="0" aria-label="Close enlarged image" @click="closeQuestionImage" @keydown.esc.prevent="closeQuestionImage" @keydown.enter.prevent="closeQuestionImage" @keydown.space.prevent="closeQuestionImage"><img :src="zoomedQuestionImage.src" :alt="zoomedQuestionImage.alt"></div></Teleport>
</template>
