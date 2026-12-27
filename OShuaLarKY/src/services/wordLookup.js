import { hasAuthToken, lookupWord } from './apiAuth.js';
import { normalizeWord, readWordFavorite, readWordLookupCache, saveWordLookupCache } from './localRecords.js';

const inFlightLookups = new Map();

export async function resolveWordLookup(word, onUnauthorized = () => {}) {
  const normalized = normalizeWord(word);
  if (!normalized) return { results: [], favorite: null };

  const cached = await readWordLookupCache(normalized).catch(() => null);
  const cachedHasDefinitions = results => results?.some(result => result.translations?.some(entry => String(entry.translation || '').trim()));
  if (Array.isArray(cached?.results) && cached.results.length && (cached.suggestionsOnly || cachedHasDefinitions(cached.results))) {
    const favorite = await readWordFavorite(normalized).catch(() => null);
    return { results: cached.results, favorite };
  }

  let lookup = inFlightLookups.get(normalized);
  if (!lookup) {
    lookup = (async () => {
      const payload = await lookupWord(normalized, onUnauthorized);
      const results = Array.isArray(payload.results) ? payload.results : [];
      const hasDefinitions = cachedHasDefinitions(results);
      if (hasDefinitions) {
        const isSingleExactHit = results.length === 1 && results[0].match === 'exact';
        const storedResults = isSingleExactHit
          ? results
          : results.map(({ word: candidateWord, match }) => ({ word: candidateWord, match, translations: [] }));
        // Cache each returned headword independently as an exact lookup when its
        // definition is present. The searched fuzzy term itself keeps names only.
        await Promise.all(results.map(result => {
          const candidate = normalizeWord(result?.word);
          if (!candidate || !result.translations?.some(entry => String(entry.translation || '').trim())) return Promise.resolve();
          return saveWordLookupCache(candidate, [{ ...result, word: candidate, match: 'exact' }]).catch(() => {});
        }));
        // Replace, never merge, the searched term's current result list.
        await saveWordLookupCache(normalized, storedResults, { suggestionsOnly: !isSingleExactHit }).catch(() => {});
      }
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
