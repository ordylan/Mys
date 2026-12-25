<script setup>
defineProps({
  active: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  activeLabel: { type: String, default: 'Remove favorite' },
  inactiveLabel: { type: String, default: 'Add favorite' }
});
const emit = defineEmits(['toggle']);
</script>

<template>
  <button class="bookmark quiet" :class="{ active }" :disabled="disabled" :aria-label="active ? activeLabel : inactiveLabel" @click="emit('toggle')">{{ active ? '★' : '☆' }}</button>
</template>
