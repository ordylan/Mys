const ANDROID_MEDIA_PREFIX = '/media/T_Files/';
const REMOTE_MEDIA_PREFIX = 'https://temp.ordylan.com/T_Files/';//change this to your own media server

export function rewriteMediaHtml(html = '') {
  const value = String(html || '');
  if (!window.__OSHUALARKY_ANDROID__) return value;

  return value.replace(
    /(?:https?:)?\/\/temp\.ordylan\.com\/T_Files\//gi,
    `${location.origin}${ANDROID_MEDIA_PREFIX}`
  );
}

export function resolveMediaUrl(value) {
  const url = new URL(value, location.href);
  if (!window.__OSHUALARKY_ANDROID__ || url.hostname.toLowerCase() !== 'temp.ordylan.com') return url.href;
  const marker = '/T_Files/';
  const index = url.pathname.indexOf(marker);
  if (index < 0) return url.href;
  return `${location.origin}${ANDROID_MEDIA_PREFIX}${url.pathname.slice(index + marker.length)}`;
}

export function retryMediaResourceOnline(element) {
  if (!window.__OSHUALARKY_ANDROID__ || !element || element.dataset.onlineFallbackAttempted === 'true') return false;

  const localUrl = new URL(element.currentSrc || element.src, location.href);
  if (localUrl.origin !== location.origin || !localUrl.pathname.startsWith(ANDROID_MEDIA_PREFIX)) return false;

  const remoteUrl = `${REMOTE_MEDIA_PREFIX}${localUrl.pathname.slice(ANDROID_MEDIA_PREFIX.length)}${localUrl.search}${localUrl.hash}`;
  element.dataset.onlineFallbackAttempted = 'true';
  element.addEventListener('error', () => {
    console.error('[media] online fallback also failed', { localUrl: localUrl.href, remoteUrl });
  }, { once: true });
  console.warn('[media] local archive miss; retrying online', { localUrl: localUrl.href, remoteUrl });
  element.src = remoteUrl;
  return true;
}