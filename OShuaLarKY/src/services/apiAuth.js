const AUTH_TOKEN_KEY = 'ON_MyKPs_Token';
const API_URL = import.meta.env.VITE_API_BASE_URL || './api/index.php';

export function hasAuthToken() {
  return Boolean(localStorage.getItem(AUTH_TOKEN_KEY));
}

export async function api(action, params = {}, onUnauthorized = () => {}) {
  const query = new URLSearchParams({ action, ...params });
  const headers = {};
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (token) headers.Authorization = `KaoYanBiSheng ${token}`;
  const response = await fetch(`${API_URL}?${query}`, { headers });
  const payload = await response.json();
  if (response.status === 401) {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    onUnauthorized();
    window.dispatchEvent(new Event('oshualarky:unauthorized'));
  }
  if (!response.ok || payload.error) throw new Error(payload.error || 'Request failed');
  return payload;
}

export async function lookupWord(word, onUnauthorized = () => {}) {
  const endpoint = new URL(API_URL, window.location.href);
  endpoint.pathname = endpoint.pathname.replace(/index\.php$/i, 'word.php');
  endpoint.search = '';
  endpoint.searchParams.set('q', word);
  const headers = {};
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (token) headers.Authorization = `KaoYanBiSheng ${token}`;
  const response = await fetch(endpoint, { headers });
  const payload = await response.json();
  if (response.status === 401) {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    onUnauthorized();
    window.dispatchEvent(new Event('oshualarky:unauthorized'));
  }
  if (!response.ok || payload.error) throw new Error(payload.error || 'Word lookup failed');
  return payload;
}

export async function login(username, password) {
  const response = await fetch(`${API_URL}?action=login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error || 'Login failed');
  localStorage.setItem(AUTH_TOKEN_KEY, payload.token);
}
