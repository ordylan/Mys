const ANDROID_MEDIA_PREFIX = '/media/T_Files/';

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