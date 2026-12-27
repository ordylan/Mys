<script setup>
import { computed, ref, watch } from 'vue';
const props = defineProps({ app: { type: Object, required: true } });
const { state } = props.app;
const entries = computed(() => state.examHistory.filter(entry => entry.lastAnsweredAt && !entry.deletedAt));
const completionById = ref({});
watch(entries, async currentEntries => {
  const results = await Promise.all(currentEntries.map(async entry => [entry.id, await props.app.examHistoryCompletion(entry)]));
  completionById.value = Object.fromEntries(results);
}, { immediate: true });
function displayTime(timestamp) { return timestamp ? new Date(timestamp).toLocaleString() : 'Time unavailable'; }
async function remove(entry) {
  if (!await props.app.confirm(`Delete the history for “${entry.title}”? Saved answers will not be deleted.`, { title: 'Delete paper history?', confirmText: 'Delete' })) return;
  await props.app.deleteExamHistory(entry.id);
}
</script>
<template>
  <header class="topbar"><button class="back" @click="app.navigate('home')">←</button><strong>Paper history</strong><div class="topbar-spacer"></div></header>
  <main class="shell exam-history-shell">
    <section class="intro"><h1>Paper history</h1></section>
    <div class="history-list">
      <article v-for="entry in entries" :key="entry.id" class="favorite-card exam-history-card">
        <div class="paper-progress history-progress" role="progressbar" :aria-valuenow="completionById[entry.id]?.percent || 0" aria-valuemin="0" aria-valuemax="100" :aria-label="`Paper completion: ${completionById[entry.id]?.percent || 0}%`"><span class="paper-progress-fill" :style="{ width: `${completionById[entry.id]?.percent || 0}%` }"></span></div>
        <div class="favorite-meta"><strong>{{ entry.title || 'Test paper' }}</strong><time class="favorite-detail" :datetime="entry.lastAnsweredAt">{{ displayTime(entry.lastAnsweredAt) }}</time></div>
        <!--<p class="favorite-detail">{{ entry.random ? 'Random paper' : 'Test paper' }}</p>-->
        <div class="exam-history-actions"><button class="primary" @click="app.openExamHistoryEntry(entry)">Continue</button><span v-if="completionById[entry.id]" class="exam-completion">{{ completionById[entry.id].completed }}/{{ completionById[entry.id].total }} completed({{ completionById[entry.id].percent }}%)</span><span v-else class="exam-completion">Completion unavailable</span><button class="quiet" @click="remove(entry)">Delete</button></div>
      </article>
      <div v-if="!entries.length" class="empty">No answered papers yet.</div>
    </div>
  </main>
</template>
