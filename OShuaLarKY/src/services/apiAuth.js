const AUTH_TOKEN_KEY = 'ON_MyKPs_Token';

export function hasAuthToken() {
  return Boolean(localStorage.getItem(AUTH_TOKEN_KEY));
}

export async function api(action, params = {}, onUnauthorized = () => {}) {
  const query = new URLSearchParams({ action, ...params });
  const headers = {};
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (token) headers.Authorization = `KaoYanBiSheng ${token}`;
  const response = await fetch(`./api/index.php?${query}`, { headers });
  const payload = await response.json();
  if (response.status === 401) {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    onUnauthorized();
  }
  if (!response.ok || payload.error) throw new Error(payload.error || 'Request failed');
  return payload;
}

export async function login(username, password) {
  const response = await fetch('./api/index.php?action=login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error || 'Login failed');
  localStorage.setItem(AUTH_TOKEN_KEY, payload.token);
}
