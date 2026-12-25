import { hasAuthToken, lookupWord } from './apiAuth.js';
import { normalizeWord, readWordFavorite, readWordLookupCache, saveWordLookupCache } from './localRecords.js';

const inFlightLookups = new Map();

export async function resolveWordLookup(word, onUnauthorized = () => {}) {
  const normalized = normalizeWord(word);
  if (!normalized) return { results: [], favorite: null };

  const cached = await readWordLookupCache(normalized).catch(() => null);
  if (Array.isArray(cached?.results)) {
    const favorite = await readWordFavorite(normalized).catch(() => null);
    return { results: cached.results, favorite };
  }

  let lookup = inFlightLookups.get(normalized);
  if (!lookup) {
    lookup = (async () => {
      const payload = await lookupWord(normalized, onUnauthorized);
      const results = Array.isArray(payload.results) ? payload.results : [];
      await saveWordLookupCache(normalized, results).catch(() => {});
      return results;
    })();
    inFlightLookups.set(normalized, lookup);
    lookup.finally(() => {
      if (inFlightLookups.get(normalized) === lookup) inFlightLookups.delete(normalized);
    }).catch(() => {});
  }

  const [results, favorite] = await Promise.all([
    lookup,
    readWordFavorite(normalized).catch(() => null)
  ]);
  return { results, favorite };
}

export async function restoreFavoriteWordCaches(favorites, onUnauthorized = () => {}) {
  for (const favorite of favorites || []) {
    const word = normalizeWord(favorite?.word);
    if (!word) continue;
    try {
      await resolveWordLookup(word, onUnauthorized);
    } catch {
      // Leave failed lookups uncached so a later online attempt can retry.
      if (!hasAuthToken()) break;
    }
  }
}
