<script setup>
import { ref } from 'vue';
const props = defineProps({ state: { type: Object, required: true } });
const emit = defineEmits(['submit']);
const username = ref('');
const password = ref('');
function submit() { emit('submit', username.value, password.value); }
</script>
<template>
  <main class="auth-shell"><form class="auth-panel" @submit.prevent="submit">
    <h1>Sign in</h1>
    <label>Username<input v-model="username" autocomplete="username" required></label>
    <label>Password<input v-model="password" type="password" autocomplete="current-password" required></label>
    <p v-if="props.state.loginError" class="error">{{ props.state.loginError }}</p>
    <button class="primary" type="submit" :disabled="props.state.loginBusy">{{ props.state.loginBusy ? 'Signing in…' : 'Sign in' }}</button>
  </form></main>
</template>
