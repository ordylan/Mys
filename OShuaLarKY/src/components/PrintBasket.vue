<script setup>
const props = defineProps({ app: { type: Object, required: true } });
const { state } = props.app;
let dragIndex = -1;
function drop(index) { if (dragIndex >= 0) props.app.reorderBasket(dragIndex, index); dragIndex = -1; }
function remove(id) { state.printBasket = state.printBasket.filter(item => String(item.id) !== String(id)); props.app.saveBasket(); }
function clear() { state.printBasket = []; props.app.saveBasket(); }
</script>
<template>
  <aside class="print-basket" aria-label="Test Paper Basket"><div class="basket-head"><div><h2>Test Paper Basket</h2><small>{{ state.printBasket.length }} paper{{ state.printBasket.length === 1 ? '' : 's' }}</small></div><button class="quiet" :disabled="!state.printBasket.length" @click="clear">Clear all</button></div>
    <ol class="basket-list"><li v-for="(paper, index) in state.printBasket" :key="paper.id" class="basket-item" draggable="true" @dragstart="dragIndex = index; $event.dataTransfer.setData('text/plain', index); $event.dataTransfer.effectAllowed = 'move'" @dragover.prevent="$event.dataTransfer.dropEffect = 'move'" @drop.prevent="drop(index)"><span class="drag-handle" aria-hidden="true">⠿</span><span class="basket-paper-title">{{ paper.title }}</span><button class="basket-remove quiet" :aria-label="`Remove ${paper.title}`" @click="remove(paper.id)">×</button></li><li v-if="!state.printBasket.length" class="basket-empty">Select papers using the checkboxes.</li></ol>
    <div class="basket-options"><label for="printAnswerMode">Print contents</label><select id="printAnswerMode" v-model="state.printAnswerMode"><option value="bottom">All keys at the very bottom</option><option value="after">Each key after its question</option><option value="questions">Questions only</option><option value="answers">Keys only</option></select></div>
    <button class="primary basket-print" :disabled="!state.printBasket.length" @click="app.generatePrintDocument">Print</button>
  </aside>
</template>
