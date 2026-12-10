<script setup>
import { computed } from 'vue';
import { rewriteMediaHtml } from '../services/mediaUrl.js';
import WordLookupText from './WordLookupText.vue';
const props = defineProps({ question: { type: Object, required: true } });
const options = computed(() => Array.isArray(props.question.options_json) ? props.question.options_json : []);
const content = computed(() => {
  const question = props.question; let body = question.content_html || `<p>${escapeText(question.content_text || '')}</p>`;
  if (options.value.length) body = body.replace(/<(ul|ol)\b[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/(<p\b[^>]*>|<br\s*\/?>|\r?\n)\s*(?:[-*]\s*)?(?:<strong>|<b>|<em>)?\s*[A-H][.)]\s*[\s\S]*?(?=<br\s*\/?>|<\/p>|\r?\n|$)/gi, '$1');
  return rewriteMediaHtml(body);
});
function escapeText(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
</script>
<template>
  <div class="favorite-content"><WordLookupText :html="content" />
    <ul v-if="options.length" class="favorite-options"><li v-for="option in options" :key="option.key"><b>{{ option.key }}</b> {{ option.text }}</li></ul>
    <section v-for="(part, index) in question.subquestions || []" :key="part.id" class="favorite-subquestion"><h3>Question {{ part.question_no || index + 1 }}</h3><FavoriteQuestion :question="part" /></section>
  </div>
</template>
