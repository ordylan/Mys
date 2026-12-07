'use strict';

/*
 * Rule-aware mahjong helper for the house rules in `rule`.
 *
 * Rule facts this AI relies on:
 *  - 41/50/60/70 are flowers; 42/43/44 are ordinary honour tiles.
 *  - A hand can only win after its owner has exposed a flower, so an opponent
 *    without a flower cannot deal in to us and our own hand is worth little
 *    until we hold one.
 *  - Every kong turns its 4th tile into a flower and grants a replacement
 *    draw, so a kong also unlocks winning.
 *  - Chi only from the upper house, at most 3 times; pong from anyone.
 *
 * Player numbers in `me`/`current` are array indexes (0..3).
 */

// Every tunable lives here. Units: probabilities, except dealInPenalty and
// callMargin which are measured in "one win" units.
const PROBABILITY = Object.freeze({
  // Softmax over win-probability utilities. Small = the top discard is stable.
  softmaxTemperature: 0.02,
  // Loss when one of our discards deals into an opponent hand (1 = one win).
  dealInPenalty: 1.0,
  // A player cannot win on a tile it has already discarded itself.
  furiten: true,
  // How often an opponent discards one of our winning tiles, relative to chance.
  ronFactor: 0.15,
  // Chance per round that the hand ends (another player wins / exhaustive draw).
  handEndRate: 0.05,
  // Gain required before pong/chi/kong is preferred over waiting for a draw.
  callMargin: 0.01,
  // Gain in win chance required before a discard that moves the hand away
  // from tenpai (to fold, or for a much better shape) is preferred.
  backstepMargin: 0.12,
  // Highest shanten at which improving draws are searched (1 or 2).
  searchShanten: 1,
  // Small bonus for keeping a tile that many live tiles can still join, so
  // among equal discards an isolated honour goes before a connected one.
  connectivityWeight: 0.004,
  // Live tiles assumed to complete a step, indexed by the shanten the step
  // starts from (index 0 = winning tiles of a tenpai hand).
  priorAcceptByShanten: [6, 20, 32, 38, 40],
  // Chance that a completed step really leads on to the next one. Below 1 it
  // makes a hand one step closer to tenpai beat a wider hand further away.
  stepReliability: 0.9,
  // Chance an opponent with no exposed melds is tenpai, indexed by its discards / 3.
  closedTenpaiByDiscards: [0.01, 0.04, 0.13, 0.27, 0.4, 0.5],
  // Multiplier of the table above per exposed meld.
  openTenpaiMultiplier: [1, 1.3, 1.7, 2.0, 2.3],
  maxTenpaiProb: 0.9,
  // Chance that a tile we discard is waited on by a tenpai opponent. The
  // values by tile type are relative and are multiplied by dangerScale.
  dangerScale: 0.25,
  dangerMiddle: 1.0,
  dangerEdge: 0.7,
  dangerTerminal: 0.45,
  dangerHonor: 0.35,
  dangerSingleHonor: 0.25,
  // Remaining danger of a suited tile when a tile 3 away is safe (suji).
  dangerSuji: 0.5,
  dangerDoubleSuji: 0.3
});

const FLOWER_TILES = new Set([41, 50, 60, 70]);
const TILE_CODES = [
  ...Array.from({ length: 9 }, (_, i) => 11 + i),
  ...Array.from({ length: 9 }, (_, i) => 21 + i),
  ...Array.from({ length: 9 }, (_, i) => 31 + i),
  41, 42, 43, 44, 50, 60, 70
];
const TILE_INDEX = new Map(TILE_CODES.map((tile, index) => [tile, index]));
const TILE_MAX_COPIES = 4;
const MAX_DRAWS = 24;

function assertState(state) {
  if (!state || !Array.isArray(state.hand)) {
    throw new TypeError('state.hand must be an array of tile codes');
  }
  if (!Number.isInteger(state.me) || state.me < 0 || state.me > 3) {
    throw new RangeError('state.me must be an array index from 0 to 3');
  }
  if (!Number.isInteger(state.current) || state.current < 0 || state.current > 3) {
    throw new RangeError('state.current must be an array index from 0 to 3');
  }
  for (const tile of state.hand) {
    if (!TILE_INDEX.has(tile)) throw new RangeError(`Unknown tile code: ${tile}`);
  }
}

function asFourPlayerArrays(value) {
  return Array.isArray(value) ? value : [[], [], [], []];
}

function getTileFromEntry(entry) {
  if (Number.isInteger(entry)) return entry;
  if (!entry || typeof entry !== 'object') return null;
  for (const key of ['tile', 'id', 'code']) {
    if (Number.isInteger(entry[key])) return entry[key];
  }
  return null;
}

function getMeldTiles(meld) {
  if (Array.isArray(meld)) return meld;
  if (!meld || typeof meld !== 'object') return [];
  for (const key of ['tiles', 'cards', 'tileCodes']) {
    if (Array.isArray(meld[key])) return meld[key];
  }
  const tile = getTileFromEntry(meld);
  return tile === null ? [] : [tile];
}

function countKnownTiles(state) {
  const known = Array(TILE_CODES.length).fill(0);
  const add = (tile) => {
    const index = TILE_INDEX.get(tile);
    if (index !== undefined) known[index] += 1;
  };

  state.hand.forEach(add);
  asFourPlayerArrays(state.flowers).forEach((tiles) => {
    if (Array.isArray(tiles)) tiles.forEach((entry) => add(getTileFromEntry(entry)));
  });
  asFourPlayerArrays(state.discards).forEach((river) => {
    if (Array.isArray(river)) river.forEach((entry) => add(getTileFromEntry(entry)));
  });
  asFourPlayerArrays(state.melds).forEach((playerMelds) => {
    if (Array.isArray(playerMelds)) {
      playerMelds.forEach((meld) => getMeldTiles(meld).forEach(add));
    }
  });

  return known;
}

function getMeldCount(state, player) {
  const melds = asFourPlayerArrays(state.melds)[player];
  return Array.isArray(melds) ? melds.length : 0;
}

function getFlowerCount(state, player) {
  const flowers = asFourPlayerArrays(state.flowers)[player];
  return Array.isArray(flowers) ? flowers.length : 0;
}

function getRiver(state, player) {
  const rivers = asFourPlayerArrays(state.discards);
  return Array.isArray(rivers[player]) ? rivers[player] : [];
}

function toCounts(tiles) {
  const counts = Array(TILE_CODES.length).fill(0);
  for (const tile of tiles) {
    const index = TILE_INDEX.get(tile);
    if (index !== undefined) counts[index] += 1;
  }
  return counts;
}

function isSuitedIndex(index) {
  return index < 27;
}

/*
 * Exact shanten for "four melds and a pair" plus seven pairs.
 * Each suit/honour group is decomposed into non-dominated
 * (melds, partial sets, pair) patterns, cached per tile pattern.
 */
const PATTERN_CACHE = new Map();
const PATTERN_KEY_OFFSET = 5 ** 9;

function groupPatterns(counts, offset, length, suited) {
  let key = suited ? PATTERN_KEY_OFFSET : 0;
  let multiplier = 1;
  for (let i = 0; i < length; i += 1) {
    key += Math.max(0, counts[offset + i]) * multiplier;
    multiplier *= 5;
  }
  const cached = PATTERN_CACHE.get(key);
  if (cached !== undefined) return cached;

  const group = counts.slice(offset, offset + length).map((count) => (count > 0 ? count : 0));
  const patterns = [];
  // Pattern encoding: melds + 16 * partialSets + 256 * hasPair.
  function visit(index, melds, partials, hasPair) {
    while (index < length && group[index] === 0) index += 1;
    if (index === length) {
      patterns.push(melds + 16 * partials + 256 * hasPair);
      return;
    }

    // Isolated tile.
    group[index] -= 1;
    visit(index, melds, partials, hasPair);
    group[index] += 1;

    if (group[index] >= 3) {
      group[index] -= 3;
      visit(index, melds + 1, partials, hasPair);
      group[index] += 3;
    }

    if (group[index] >= 2) {
      group[index] -= 2;
      if (!hasPair) visit(index, melds, partials, 1);
      if (partials < 4) visit(index, melds, partials + 1, hasPair);
      group[index] += 2;
    }

    if (suited && partials < 4 && index + 1 < length) {
      if (index + 2 < length && group[index + 1] > 0 && group[index + 2] > 0) {
        group[index] -= 1;
        group[index + 1] -= 1;
        group[index + 2] -= 1;
        visit(index, melds + 1, partials, hasPair);
        group[index] += 1;
        group[index + 1] += 1;
        group[index + 2] += 1;
      }
      if (group[index + 1] > 0) {
        group[index] -= 1;
        group[index + 1] -= 1;
        visit(index, melds, partials + 1, hasPair);
        group[index] += 1;
        group[index + 1] += 1;
      }
      if (group[index + 2] > 0) {
        group[index] -= 1;
        group[index + 2] -= 1;
        visit(index, melds, partials + 1, hasPair);
        group[index] += 1;
        group[index + 2] += 1;
      }
    }
  }

  visit(0, 0, 0, 0);
  // Drop patterns that are worse than another one in every component.
  const useful = patterns.filter((pattern, i) => !patterns.some((other, j) =>
    j !== i && other !== pattern &&
    (other & 15) >= (pattern & 15) && ((other >> 4) & 15) >= ((pattern >> 4) & 15) && (other >> 8) >= (pattern >> 8)));
  PATTERN_CACHE.set(key, useful);
  return useful;
}

function calculateShanten(inputCounts, exposedMelds = 0) {
  const manzu = groupPatterns(inputCounts, 0, 9, true);
  const pinzu = groupPatterns(inputCounts, 9, 9, true);
  const souzu = groupPatterns(inputCounts, 18, 9, true);
  const honours = groupPatterns(inputCounts, 27, 7, false);
  const partialCap = 4 - exposedMelds;

  let best = 8;
  for (const a of manzu) {
    for (const b of pinzu) {
      for (const c of souzu) {
        for (const d of honours) {
          const melds = Math.min(partialCap, (a & 15) + (b & 15) + (c & 15) + (d & 15));
          const partials = Math.min(partialCap - melds,
            ((a >> 4) & 15) + ((b >> 4) & 15) + ((c >> 4) & 15) + ((d >> 4) & 15));
          const hasPair = ((a | b | c | d) >> 8) & 1;
          best = Math.min(best, 8 - 2 * (exposedMelds + melds) - partials - hasPair);
        }
      }
    }
  }

  if (exposedMelds === 0) {
    let pairs = 0;
    let distinct = 0;
    for (let index = 0; index < inputCounts.length; index += 1) {
      const count = inputCounts[index];
      if (count > 0) distinct += 1;
      if (count >= 2) pairs += 1;
    }
    best = Math.min(best, 6 - pairs + Math.max(0, 7 - distinct));
  }
  return best;
}

function isWinningHand(tiles, exposedMelds = 0) {
  return calculateShanten(toCounts(tiles), exposedMelds) < 0;
}

function getDiscardTile(lastTile) {
  return Number.isInteger(lastTile) ? lastTile : getTileFromEntry(lastTile);
}

function getDiscarder(state) {
  if (Number.isInteger(state.lastTilePlayer)) return state.lastTilePlayer;
  if (state.lastTile && typeof state.lastTile === 'object') {
    const player = state.lastTile.player ?? state.lastTile.from;
    if (Number.isInteger(player)) return player;
  }
  // When the source is omitted, `current` is treated as the player who discarded.
  return state.current;
}

function getNextSeat(state, player) {
  if (Number.isInteger(state.nextPlayer)) return state.nextPlayer;
  const direction = state.turnDirection === -1 ? -1 : 1;
  return (player + direction + 4) % 4;
}

function chiOptions(hand, tile) {
  const index = TILE_INDEX.get(tile);
  if (index === undefined || !isSuitedIndex(index)) return [];
  const counts = toCounts(hand);
  const options = [];
  const suitStart = Math.floor(index / 9) * 9;
  const rank = index % 9;

  for (let startRank = Math.max(0, rank - 2); startRank <= Math.min(6, rank); startRank += 1) {
    const sequence = [suitStart + startRank, suitStart + startRank + 1, suitStart + startRank + 2];
    const needed = sequence.filter((item) => item !== index);
    if (needed.every((item) => counts[item] > 0)) {
      options.push(sequence.map((item) => TILE_CODES[item]));
    }
  }
  return options;
}

function concealedKongTiles(hand) {
  const counts = toCounts(hand);
  const tiles = [];
  for (let index = 0; index < counts.length; index += 1) {
    if (counts[index] === 4) tiles.push(TILE_CODES[index]);
  }
  return tiles;
}

function kongAction(type, tile, extra) {
  return {
    action: 'kong',
    type,
    tile,
    tiles: [tile, tile, tile, tile],
    meldTiles: [tile, tile, tile],
    bonusFlower: tile,
    exposeBonusFlower: true,
    replacementDraws: 1,
    ...extra
  };
}

function softmax(values, temperature) {
  const max = Math.max(...values);
  const exps = values.map((value) => Math.exp((value - max) / temperature));
  const total = exps.reduce((sum, value) => sum + value, 0);
  return exps.map((value) => value / total);
}

function tenpaiProbability(discards, openMelds) {
  const table = PROBABILITY.closedTenpaiByDiscards;
  const bucket = Math.min(table.length - 1, Math.floor(discards / 3));
  const multiplier = PROBABILITY.openTenpaiMultiplier[Math.min(openMelds, 4)];
  return Math.min(PROBABILITY.maxTenpaiProb, table[bucket] * multiplier);
}

// Everything about the table that does not depend on the discard we examine.
function createContext(state) {
  const unseen = countKnownTiles(state).map((count) => Math.max(0, TILE_MAX_COPIES - count));
  const unseenTotal = unseen.reduce((sum, count) => sum + count, 0);
  const handCounts = Array.isArray(state.counts) ? state.counts : [];
  const opponents = [];

  for (let player = 0; player < 4; player += 1) {
    if (player === state.me) continue;
    const melds = asFourPlayerArrays(state.melds)[player] || [];
    const meldList = Array.isArray(melds) ? melds : [];
    const river = getRiver(state, player)
      .map(getTileFromEntry)
      .filter((tile) => tile !== null && TILE_INDEX.has(tile));
    // A kong exposes its 4th tile as a flower.
    const hasFlower = getFlowerCount(state, player) > 0 ||
      meldList.some((meld) => getMeldTiles(meld).length >= 4);
    opponents.push({
      held: Number.isFinite(handCounts[player]) ? handCounts[player] : Math.max(1, 13 - 3 * meldList.length),
      openMelds: meldList.length,
      riverSet: new Set(river.map((tile) => TILE_INDEX.get(tile))),
      // Without a flower an opponent cannot win, so it cannot deal in to us.
      tenpai: hasFlower ? tenpaiProbability(river.length, meldList.length) : 0
    });
  }

  const opponentsHeld = opponents.reduce((sum, opponent) => sum + opponent.held, 0);
  const wall = Math.max(0, unseenTotal - opponentsHeld);
  let unseenFlowers = 0;
  for (const tile of FLOWER_TILES) unseenFlowers += unseen[TILE_INDEX.get(tile)];

  return {
    unseen,
    unseenTotal,
    opponents,
    opponentsHeld,
    wall,
    myDraws: Math.min(MAX_DRAWS, Math.round(wall / 4)),
    flowerRate: unseenTotal > 0 ? unseenFlowers / unseenTotal : 0
  };
}

// Chance that a tile is in the winning set of a given tenpai opponent.
function dangerGivenTenpai(index, unseen, riverSet) {
  if (!isSuitedIndex(index)) {
    const copiesLeft = unseen[index];
    if (copiesLeft <= 0) return 0;
    return (copiesLeft === 1 ? PROBABILITY.dangerSingleHonor : PROBABILITY.dangerHonor) * PROBABILITY.dangerScale;
  }
  const rank = index % 9;
  let danger = rank === 0 || rank === 8
    ? PROBABILITY.dangerTerminal
    : rank === 1 || rank === 7
      ? PROBABILITY.dangerEdge
      : PROBABILITY.dangerMiddle;
  if (PROBABILITY.furiten) {
    let suji = 0;
    if (rank >= 3 && riverSet.has(index - 3)) suji += 1;
    if (rank <= 5 && riverSet.has(index + 3)) suji += 1;
    if (suji === 1) danger *= PROBABILITY.dangerSuji;
    if (suji === 2) danger *= PROBABILITY.dangerDoubleSuji;
  }
  return danger * PROBABILITY.dangerScale;
}

function dealInProbability(tile, ctx) {
  const index = TILE_INDEX.get(tile);
  let survive = 1;
  for (const opponent of ctx.opponents) {
    if (opponent.tenpai <= 0) continue;
    if (PROBABILITY.furiten && opponent.riverSet.has(index)) continue;
    survive *= 1 - opponent.tenpai * dangerGivenTenpai(index, ctx.unseen, opponent.riverSet);
  }
  return 1 - survive;
}

// Σ over rounds k = 1..draws of P(win at round k) * g^k for a tenpai hand.
function tenpaiWinMass(draws, perRound, g) {
  const fail = (1 - perRound) * (1 - PROBABILITY.handEndRate);
  return perRound * g * (1 - Math.pow(fail * g, draws)) / (1 - fail * g);
}

const WIN_MASS_CACHE = new Map();

// accepts[i] is the live-tile acceptance of the step from (shanten - i) to the
// next one. The result is Σ P(win at round k) * g^k; g = 1 gives the win chance.
function winMass(shanten, accepts, draws, ctx, g) {
  if (draws <= 0 || ctx.unseenTotal <= 0) return 0;
  const accept = Math.min(ctx.unseenTotal, accepts[0]);
  const key = `${shanten}|${draws}|${Math.round(accept)}|${shanten >= 1 ? Math.round(accepts[1]) : 0}|${shanten >= 2 ? Math.round(accepts[2]) : 0}|${g === 1 ? 1 : 0}|${ctx.unseenTotal}`;
  const cached = WIN_MASS_CACHE.get(key);
  if (cached !== undefined) return cached;

  const chance = accept / ctx.unseenTotal;
  let mass;
  if (shanten <= 0) {
    // Wins come from our own draw and from the opponents' discards.
    const ron = PROBABILITY.ronFactor * chance;
    const perRound = 1 - (1 - chance) * Math.pow(1 - ron, ctx.opponents.length);
    mass = tenpaiWinMass(draws, perRound, g);
  } else {
    const rest = accepts.slice(1);
    while (rest.length < shanten - 1) {
      rest.push(priorAcceptFor(shanten - 1 - rest.length));
    }
    const fail = (1 - chance) * (1 - PROBABILITY.handEndRate);
    mass = 0;
    let factor = 1;
    for (let k = 1; k <= draws; k += 1) {
      mass += chance * factor * g * PROBABILITY.stepReliability * winMass(shanten - 1, rest, draws - k, ctx, g);
      factor *= fail;
    }
  }
  WIN_MASS_CACHE.set(key, mass);
  return mass;
}

// Acceptance assumed for a step when no deeper search is available.
function priorAcceptFor(shanten) {
  const table = PROBABILITY.priorAcceptByShanten;
  return table[Math.min(table.length - 1, Math.max(0, shanten))];
}

// Chance of completing every step but the last, i.e. of reaching tenpai.
function reachProbability(shanten, accepts, draws, ctx) {
  if (draws <= 0 || ctx.unseenTotal <= 0) return 0;
  const chance = accepts[0] / ctx.unseenTotal;
  const fail = (1 - chance) * (1 - PROBABILITY.handEndRate);
  if (shanten <= 1) return chance * (1 - Math.pow(fail, draws)) / (1 - fail);
  const rest = accepts.slice(1);
  while (rest.length < shanten - 1) rest.push(priorAcceptFor(shanten - 1 - rest.length));
  let mass = 0;
  let factor = 1;
  for (let k = 1; k <= draws; k += 1) {
    mass += chance * factor * PROBABILITY.stepReliability * reachProbability(shanten - 1, rest, draws - k, ctx);
    factor *= fail;
  }
  return mass;
}

function winProbability(shanten, accepts, ctx, hasFlower) {
  const full = winMass(shanten, accepts, ctx.myDraws, ctx, 1);
  if (hasFlower) return full;
  // Without a flower a win only counts when the flower arrives before it.
  if (ctx.flowerRate <= 0) return 0;
  return Math.max(0, full - winMass(shanten, accepts, ctx.myDraws, ctx, 1 - ctx.flowerRate));
}

function isFlowerIndex(index) {
  return FLOWER_TILES.has(TILE_CODES[index]);
}

const ACCEPT_MARKS = new Uint8Array(TILE_CODES.length);

// Shanten and live-tile acceptance of a resting hand (13 logical tiles).
function handMetrics(counts, exposedMelds, ctx) {
  const shanten = calculateShanten(counts, exposedMelds);
  let accept = 0;
  const acceptIndices = [];
  ACCEPT_MARKS.fill(0);
  for (let index = 0; index < counts.length; index += 1) {
    if (counts[index] === 0) continue;
    ACCEPT_MARKS[index] = 1;
    if (!isSuitedIndex(index)) continue;
    const rank = index % 9;
    if (rank > 0) ACCEPT_MARKS[index - 1] = 1;
    if (rank > 1) ACCEPT_MARKS[index - 2] = 1;
    if (rank < 8) ACCEPT_MARKS[index + 1] = 1;
    if (rank < 7) ACCEPT_MARKS[index + 2] = 1;
  }
  for (let index = 0; index < counts.length; index += 1) {
    if (!ACCEPT_MARKS[index] || ctx.unseen[index] <= 0 || isFlowerIndex(index)) continue;
    counts[index] += 1;
    if (calculateShanten(counts, exposedMelds) < shanten) {
      accept += ctx.unseen[index];
      acceptIndices.push(index);
    }
    counts[index] -= 1;
  }
  return { shanten, accept, acceptIndices };
}

// Acceptance of every remaining step, using priors beyond the search depth.
function stepAccepts(shanten, accept) {
  const accepts = [];
  for (let step = shanten; step >= 0; step -= 1) accepts.push(step === shanten ? accept : priorAcceptFor(step));
  return accepts;
}

// Best acceptance reachable after drawing one tile and discarding.
function bestAcceptAfterDraw(counts, exposedMelds, ctx) {
  let bestShanten = 8;
  let candidates = [];
  for (let index = 0; index < counts.length; index += 1) {
    if (counts[index] <= 0 || isFlowerIndex(index)) continue;
    counts[index] -= 1;
    const shanten = calculateShanten(counts, exposedMelds);
    counts[index] += 1;
    if (shanten < bestShanten) {
      bestShanten = shanten;
      candidates = [index];
    } else if (shanten === bestShanten) {
      candidates.push(index);
    }
  }
  let best = 0;
  for (const index of candidates) {
    counts[index] -= 1;
    best = Math.max(best, handMetrics(counts, exposedMelds, ctx).accept);
    counts[index] += 1;
  }
  return best;
}

// Expected acceptance of the next step, looking at every improving draw.
function expectedNextAccept(counts, exposedMelds, ctx, metrics) {
  let total = 0;
  let weight = 0;
  for (const index of metrics.acceptIndices) {
    const live = ctx.unseen[index];
    counts[index] += 1;
    takeFromUnseen(ctx, index);
    total += live * bestAcceptAfterDraw(counts, exposedMelds, ctx);
    restoreToUnseen(ctx, index);
    counts[index] -= 1;
    weight += live;
  }
  return weight > 0 ? total / weight : priorAcceptFor(metrics.shanten - 1);
}

// For a 2-shanten hand: acceptance of the step to tenpai and the winning tiles
// reached after it, so that pair-heavy shapes with poor waits are not overrated.
function expectedTwoSteps(counts, exposedMelds, ctx, metrics) {
  let totalAccept = 0;
  let totalWin = 0;
  let weight = 0;
  for (const index of metrics.acceptIndices) {
    const live = ctx.unseen[index];
    counts[index] += 1;
    takeFromUnseen(ctx, index);
    let bestShanten = 8;
    let best = null;
    for (let discard = 0; discard < counts.length; discard += 1) {
      if (counts[discard] <= 0 || isFlowerIndex(discard)) continue;
      counts[discard] -= 1;
      const next = handMetrics(counts, exposedMelds, ctx);
      counts[discard] += 1;
      if (next.shanten < bestShanten || (next.shanten === bestShanten && best && next.accept > best.accept)) {
        bestShanten = next.shanten;
        best = { discard, next };
      }
    }
    if (best) {
      counts[best.discard] -= 1;
      totalAccept += live * best.next.accept;
      // The same 1-shanten hand recurs across candidates that differ only in
      // an isolated tile, so remember its value for this decision.
      const memo = ctx.memo || (ctx.memo = new Map());
      const key = index + '|' + counts.join('');
      let winning = memo.get(key);
      if (winning === undefined) {
        winning = expectedNextAccept(counts, exposedMelds, ctx, best.next);
        memo.set(key, winning);
      }
      totalWin += live * winning;
      counts[best.discard] += 1;
      weight += live;
    }
    restoreToUnseen(ctx, index);
    counts[index] -= 1;
  }
  return weight > 0
    ? { accept: totalAccept / weight, win: totalWin / weight }
    : { accept: priorAcceptFor(1), win: priorAcceptFor(0) };
}

// Win chance of a resting hand, optionally refined by searching the next
// improving draws.
function restingWinChance(counts, exposedMelds, ctx, hasFlower, deep) {
  const metrics = handMetrics(counts, exposedMelds, ctx);
  const accepts = stepAccepts(metrics.shanten, metrics.accept);
  // Only the step to tenpai is counted as "ways to reach tenpai"; one level
  // further the winning tiles are counted, which keeps poor waits honest.
  if (deep && metrics.shanten === 1) accepts[1] = expectedNextAccept(counts, exposedMelds, ctx, metrics);
  if (deep && metrics.shanten === 2 && PROBABILITY.searchShanten >= 2) {
    const two = expectedTwoSteps(counts, exposedMelds, ctx, metrics);
    accepts[1] = two.accept;
    accepts[2] = two.win;
  }
  return { metrics, accepts, win: winProbability(metrics.shanten, accepts, ctx, hasFlower) };
}

// Live tiles that can still join a tile, i.e. its value as a lone tile.
function connectionCount(index, ctx) {
  let count = ctx.unseen[index];
  if (!isSuitedIndex(index)) return count;
  const rank = index % 9;
  for (const offset of [-2, -1, 1, 2]) {
    if (rank + offset >= 0 && rank + offset <= 8) count += ctx.unseen[index + offset];
  }
  return count;
}

// Utility of discarding `tile` from a 14-logical-tile hand.
function discardUtility(counts, exposedMelds, ctx, hasFlower, index, deep) {
  counts[index] -= 1;
  const resting = restingWinChance(counts, exposedMelds, ctx, hasFlower, deep);
  counts[index] += 1;
  return {
    ...resting,
    dealIn: dealInProbability(TILE_CODES[index], ctx),
    keep: PROBABILITY.connectivityWeight * Math.log1p(connectionCount(index, ctx))
  };
}

function utilityOf(result) {
  return result.win - PROBABILITY.dealInPenalty * result.dealIn - result.keep;
}

// Best utility reachable by discarding from a 14-logical-tile hand. Only the
// discards that keep the best shanten, plus the safest tile, are examined.
function bestDiscardUtility(counts, exposedMelds, ctx, hasFlower) {
  let bestShanten = 8;
  const candidates = [];
  let safest = -1;
  let safestDealIn = Infinity;
  for (let index = 0; index < counts.length; index += 1) {
    if (counts[index] <= 0 || isFlowerIndex(index)) continue;
    counts[index] -= 1;
    const shanten = calculateShanten(counts, exposedMelds);
    counts[index] += 1;
    if (shanten < bestShanten) {
      bestShanten = shanten;
      candidates.length = 0;
    }
    if (shanten === bestShanten) candidates.push(index);
    const dealIn = dealInProbability(TILE_CODES[index], ctx);
    if (dealIn < safestDealIn) {
      safestDealIn = dealIn;
      safest = index;
    }
  }
  if (!candidates.includes(safest)) candidates.push(safest);

  let best = -Infinity;
  for (const index of candidates) {
    best = Math.max(best, utilityOf(discardUtility(counts, exposedMelds, ctx, hasFlower, index, false)));
  }
  return best;
}

// A tile we pretend to draw is no longer unseen while we judge the result.
function takeFromUnseen(ctx, index) {
  ctx.unseen[index] = Math.max(0, ctx.unseen[index] - 1);
  ctx.unseenTotal -= 1;
}

function restoreToUnseen(ctx, index) {
  ctx.unseen[index] += 1;
  ctx.unseenTotal += 1;
}

// Expected best utility of a resting hand after our next draw.
function expectedAfterDraw(counts, exposedMelds, ctx, hasFlower) {
  let total = 0;
  let weight = 0;
  for (let index = 0; index < counts.length; index += 1) {
    const live = ctx.unseen[index];
    if (live <= 0) continue;
    let value;
    if (isFlowerIndex(index)) {
      value = restingWinChance(counts, exposedMelds, ctx, true, false).win;
    } else {
      counts[index] += 1;
      takeFromUnseen(ctx, index);
      // A draw that completes the hand is an immediate win, not a discard choice.
      value = hasFlower && calculateShanten(counts, exposedMelds) < 0
        ? 1
        : bestDiscardUtility(counts, exposedMelds, ctx, hasFlower);
      restoreToUnseen(ctx, index);
      counts[index] -= 1;
    }
    total += live * value;
    weight += live;
  }
  return weight > 0 ? total / weight : 0;
}

function handSetup(state) {
  const hand = state.hand.filter((tile) => !FLOWER_TILES.has(tile));
  return {
    counts: toCounts(hand),
    exposedMelds: getMeldCount(state, state.me),
    hasFlower: getFlowerCount(state, state.me) > 0,
    ctx: createContext(state)
  };
}

function rankDiscards(state) {
  assertState(state);
  const { counts, exposedMelds, hasFlower, ctx } = handSetup(state);
  const nobodyThreatens = ctx.opponents.every((opponent) => opponent.tenpai < 0.15);

  const shallow = [];
  let bestShanten = 8;
  for (let index = 0; index < counts.length; index += 1) {
    if (counts[index] <= 0 || isFlowerIndex(index)) continue;
    const result = discardUtility(counts, exposedMelds, ctx, hasFlower, index, false);
    shallow.push({ index, result });
    bestShanten = Math.min(bestShanten, result.metrics.shanten);
  }

  // Shanten first: the discards that stay as close to tenpai as possible get
  // the 2-ply search, and a wider hand further away must be clearly better
  // (for its safety or its shape) to be preferred.
  const evaluations = shallow.map((entry) => {
    const onBestShanten = entry.result.metrics.shanten === bestShanten;
    const result = onBestShanten
      ? discardUtility(counts, exposedMelds, ctx, hasFlower, entry.index, true)
      : entry.result;
    return {
      tile: TILE_CODES[entry.index],
      shanten: result.metrics.shanten,
      improvingOuts: result.metrics.accept,
      winningOuts: result.metrics.shanten === 0 ? result.metrics.accept : 0,
      readyProbability: result.metrics.shanten === 0 ? 1 : reachProbability(result.metrics.shanten, result.accepts, ctx.myDraws, ctx),
      winProbability: result.win,
      danger: result.dealIn,
      utility: utilityOf(result) - (onBestShanten ? 0 : PROBABILITY.backstepMargin)
    };
  });

  evaluations.sort((a, b) =>
    b.utility - a.utility ||
    (nobodyThreatens ? b.danger - a.danger : a.danger - b.danger) ||
    a.tile - b.tile);
  const probabilities = softmax(evaluations.map((item) => item.utility), PROBABILITY.softmaxTemperature);
  return evaluations.map((item, index) => ({ ...item, selectionProbability: probabilities[index] }));
}

// Pong/chi/kong only when they beat the value of simply waiting for a draw.
function evaluateCall(setup, response, passUtility) {
  const { counts, exposedMelds, hasFlower, ctx } = setup;
  let callUtility;

  if (response.action === 'kong') {
    // The meld removes three tiles, grants a flower and a replacement draw.
    const index = TILE_INDEX.get(response.tile);
    counts[index] -= 3;
    callUtility = expectedAfterDraw(counts, exposedMelds + 1, ctx, true);
    counts[index] += 3;
  } else {
    for (const tile of response.usedTiles) counts[TILE_INDEX.get(tile)] -= 1;
    callUtility = bestDiscardUtility(counts, exposedMelds + 1, ctx, hasFlower);
    for (const tile of response.usedTiles) counts[TILE_INDEX.get(tile)] += 1;
  }

  return {
    ...response,
    utility: callUtility,
    worthwhile: callUtility >= passUtility + PROBABILITY.callMargin
  };
}

function respondToDiscard(state) {
  const tile = getDiscardTile(state.lastTile);
  if (tile === null || !TILE_INDEX.has(tile) || FLOWER_TILES.has(tile)) return null;
  const discarder = getDiscarder(state);
  if (discarder === state.me) return null;

  const setup = handSetup(state);
  const hand = state.hand.filter((item) => !FLOWER_TILES.has(item));
  if (setup.hasFlower && isWinningHand(hand.concat(tile), setup.exposedMelds)) {
    return { action: 'win', method: 'discard', tile, from: discarder };
  }

  const sameTiles = hand.filter((handTile) => handTile === tile).length;
  const candidates = [];
  if (sameTiles >= 3) {
    candidates.push({ action: 'kong', type: 'open', tile, from: discarder });
  }
  if (sameTiles >= 2) {
    candidates.push({ action: 'pong', tile, usedTiles: [tile, tile], from: discarder });
  }

  const chiCounts = Array.isArray(state.chiCount) ? state.chiCount : [];
  const chiLimitReached = (Number.isFinite(chiCounts[state.me]) ? chiCounts[state.me] : 0) >= 3;
  if (!chiLimitReached && state.me === getNextSeat(state, discarder)) {
    for (const sequence of chiOptions(hand, tile)) {
      candidates.push({
        action: 'chi',
        tile,
        sequence,
        usedTiles: sequence.filter((item) => item !== tile),
        from: discarder
      });
    }
  }

  if (candidates.length === 0) return null;
  const passUtility = expectedAfterDraw(setup.counts, setup.exposedMelds, setup.ctx, setup.hasFlower);
  const evaluated = candidates
    .map((candidate) => evaluateCall(setup, candidate, passUtility))
    .sort((a, b) => b.utility - a.utility);

  const best = evaluated[0];
  if (!best || !best.worthwhile) return null;

  if (best.action === 'kong') {
    return kongAction('open', tile, { from: discarder });
  }
  if (best.action === 'pong') {
    return { action: 'pong', tile, tiles: [tile, tile, tile], from: discarder };
  }
  const ranking = evaluated.filter((item) => item.action === 'chi');
  return {
    action: 'chi',
    tile,
    sequence: ranking[0].sequence,
    // All legal sequences, best first, for callers that let a human choose.
    sequences: ranking.map((item) => item.sequence),
    from: discarder
  };
}

/**
 * Choose the next action. Set responseWindow/phase='response' only while a
 * discard can still be claimed; lastTile may be a tile code or { tile, player }.
 * Seat order defaults to +1 and can be overridden with nextPlayer or turnDirection.
 * A discard decision expects 14 effective tiles, accounting for exposed melds.
 */
function decide(state) {
  assertState(state);
  const responseWindow = state.responseWindow === true || state.phase === 'response';
  if (responseWindow || state.current !== state.me) {
    const response = respondToDiscard(state);
    return response || { action: 'wait', reason: 'not_your_turn_or_no_legal_response' };
  }

  const flowersInHand = state.hand.filter((item) => FLOWER_TILES.has(item));
  if (flowersInHand.length > 0) {
    return {
      action: 'expose_flowers',
      tiles: flowersInHand,
      replacementDraws: flowersInHand.length,
      reason: 'flowers_must_be_exposed_and_replaced'
    };
  }

  const setup = handSetup(state);
  if (state.hand.length < 14 - 3 * setup.exposedMelds) {
    return { action: 'wait', reason: 'waiting_for_draw_or_state_update' };
  }

  if (setup.hasFlower && isWinningHand(state.hand, setup.exposedMelds)) {
    return { action: 'win', method: 'self draw' };
  }

  // A concealed kong locks four tiles into a meld; only take it when the
  // flower plus replacement draw is worth more than the best plain discard.
  const kongTiles = concealedKongTiles(state.hand);
  if (kongTiles.length > 0) {
    const { counts, exposedMelds, hasFlower, ctx } = setup;
    const discardUtilityBest = bestDiscardUtility(counts, exposedMelds, ctx, hasFlower);
    let bestKong = null;
    for (const tile of kongTiles) {
      const index = TILE_INDEX.get(tile);
      counts[index] -= 4;
      const value = expectedAfterDraw(counts, exposedMelds + 1, ctx, true);
      counts[index] += 4;
      if (value >= discardUtilityBest + PROBABILITY.callMargin &&
          (bestKong === null || value > bestKong.value)) {
        bestKong = { tile, value };
      }
    }
    if (bestKong !== null) return kongAction('concealed', bestKong.tile);
  }

  const ranked = rankDiscards(state);
  if (ranked.length === 0) return { action: 'wait', reason: 'no_discard_candidates' };
  return {
    action: 'discard',
    tile: ranked[0].tile,
    probability: ranked[0].selectionProbability,
    ranking: ranked
  };
}

const api = {
  PROBABILITY,
  FLOWER_TILES,
  TILE_CODES,
  calculateShanten,
  isWinningHand,
  rankDiscards,
  decide
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else if (typeof globalThis !== 'undefined') {
  globalThis.MahjongAI = api;
}
