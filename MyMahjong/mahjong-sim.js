'use strict';

(() => {
  const AI = window.MahjongAI;
  if (!AI) throw new Error('MahjongAI 未加载');

  const FLOWERS = AI.FLOWER_TILES;
  const TILE_CODES = AI.TILE_CODES;
  const PLAYER_NAMES = ['ORDYLAN', 'AI-1', 'AI-2', 'AI-3'];
  const MIN_RESPONSE_MS = 4500;
  const IMMERSIVE_STORAGE_KEY = 'ON_MyMahjong_Immersive';
  const $ = (id) => document.getElementById(id);
  let immersiveMode = false;
  let ignoreNextTileClick = false;
  let nextTileZIndex = 20;
  const game = {
    players: [], wall: [], dealer: 0, current: 0, phase: 'idle', selected: new Set(),
    pending: null, ended: false, log: [], sequence: 0, chiCount: [0, 0, 0, 0],
    mode: 'human', responseTimer: null, responseInterval: null, responseDeadline: 0, discardOrder: 0,
    adviceCacheKey: null, adviceCache: null, userMessageTimer: null, tilePositions: []
  };

  function tileToEmoji(t) {
    const suit = Math.floor(t / 10), num = t % 10;
    if (suit === 1) return String.fromCodePoint(0x1F007 + num - 1);
    if (suit === 2) return String.fromCodePoint(0x1F019 + num - 1);
    if (suit === 3) return String.fromCodePoint(0x1F010 + num - 1);
    return {41:'🀀',42:'🀁',43:'🀂',44:'🀃',50:'🀄',60:'🀅',70:'🀆'}[t] || String(t);
  }

  function tileName(tile) {
    const suit = Math.floor(tile / 10), num = tile % 10;
    if (suit === 1) return `${num}万`;
    if (suit === 2) return `${num}筒`;
    if (suit === 3) return `${num}条`;
    return ({41:'东',42:'南',43:'西',44:'北',50:'中',60:'发',70:'白'})[tile] || String(tile);
  }

  function tileLabel(tile) { return `${tileToEmoji(tile)}${tileName(tile)}`; }
  function sortHand(hand) { hand.sort((a, b) => a - b); }
  function sortPlayerHand(seat) {
    const hand = game.players[seat].hand;
    if (seat === 0 && immersiveMode) return;
    sortHand(hand);
    if (seat === 0) game.tilePositions = [];
  }
  function nextSeat(player) { return (player + 1) % 4; }
  function secureRandomInt(maxExclusive) {
    if (!Number.isInteger(maxExclusive) || maxExclusive < 1 || maxExclusive > 0x100000000) {
      throw new RangeError('secureRandomInt 需要 1 到 2^32 范围内的整数上限');
    }
    if (!window.crypto?.getRandomValues) {
      throw new Error('浏览器不支持 Web Crypto 安全随机数, 无法开始随机牌局.');
    }
    const range = 0x100000000;
    const limit = Math.floor(range / maxExclusive) * maxExclusive;
    const sample = new Uint32Array(1);
    do {
      window.crypto.getRandomValues(sample);
    } while (sample[0] >= limit);
    return sample[0] % maxExclusive;
  }

  function note(message) {
    game.log.push(`${String(++game.sequence).padStart(3, '0')}. ${message}`);
    render();
  }

  function userNote(message) {
    if (game.userMessageTimer) clearTimeout(game.userMessageTimer);
    game.userMessage = message;
    note(message);
    game.userMessageTimer = setTimeout(() => {
      if (game.userMessage !== message) return;
      game.userMessage = '';
      game.userMessageTimer = null;
      render();
    }, 1800);
  }

  function makeDeck() {
    return TILE_CODES.flatMap((tile) => Array(4).fill(tile));
  }

  function shuffle(items) {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = secureRandomInt(i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function newGame(mode = 'human') {
    $('win-overlay').hidden = true;
    if (game.responseTimer) clearTimeout(game.responseTimer);
    if (game.responseInterval) clearInterval(game.responseInterval);
    game.responseTimer = null;
    game.responseInterval = null;
    game.responseDeadline = 0;
    game.mode = mode;
    game.players = Array.from({ length: 4 }, () => ({ hand: [], flowers: [], melds: [], river: [], winningTile: null }));
    game.tilePositions = [];
    game.wall = [];
    game.dealer = secureRandomInt(4);
    game.current = game.dealer;
    game.phase = 'idle';
    game.selected.clear();
    game.pending = null;
    game.ended = false;
    game.log = [];
    game.sequence = 0;
    game.userMessage = '';
    if (game.userMessageTimer) clearTimeout(game.userMessageTimer);
    game.userMessageTimer = null;
    game.chiCount = [0, 0, 0, 0];
    game.discardOrder = 0;
    game.adviceCacheKey = null;
    game.adviceCache = null;
    note(`${mode === 'ai' ? '四 AI 对战测试' : '玩家对战 AI'}新局准备完成, 随机庄家: ${PLAYER_NAMES[game.dealer]}.`);
  }

  function startGame() {
    if (game.phase !== 'idle') return;
    const dice = [1 + secureRandomInt(6), 1 + secureRandomInt(6)];
    const deck = shuffle(makeDeck());
    const breakSeat = (game.dealer + dice[0] + dice[1]) % 4;
    const cut = (breakSeat * 34 + Math.max(...dice) * 2) % deck.length;
    game.wall = deck.slice(cut).concat(deck.slice(0, cut));
    note(`掷骰 ${dice[0]} + ${dice[1]}; 骰子和确定开门方: ${PLAYER_NAMES[breakSeat]}, 从其墙段按较大骰子切墙(模拟墙序偏移 ${cut}).庄家为 ${PLAYER_NAMES[game.dealer]}.`);

    for (let round = 0; round < 3; round += 1) {
      for (let seatOffset = 0; seatOffset < 4; seatOffset += 1) {
        const seat = (game.dealer + seatOffset) % 4;
        for (let count = 0; count < 4; count += 1) game.players[seat].hand.push(drawFront());
      }
      note(`发牌第 ${round + 1} 轮: 每家取 4 张.`);
    }
    for (let seatOffset = 0; seatOffset < 4; seatOffset += 1) {
      const seat = (game.dealer + seatOffset) % 4;
      game.players[seat].hand.push(drawFront());
    }
    note('发牌第 4 轮: 每家取 1 张, 四家各 13 张.');
    sortAllHands();
    note('========== 起手牌局明细==========');
    game.players.forEach((player, seat) => {
      note(`${PLAYER_NAMES[seat]}${seat === game.dealer ? '(庄)' : ''}起手 13 张: ${player.hand.map(tileName).join(', ')}.`);
    });
    note(`起手牌明细结束; 牌墙剩余 ${game.wall.length} 张.`);
    game.current = game.dealer;
    game.phase = 'draw';
    drawForTurn();
  }

  function drawFront() { return game.wall.shift(); }
  function drawTail() { return game.wall.pop(); }
  function sortAllHands() { game.players.forEach((_, seat) => sortPlayerHand(seat)); }

  function drawForTurn(replacement = false, userConfirmed = false) {
    if (game.ended) return;
    if (game.mode === 'human' && game.current === 0 && !replacement && !userConfirmed) {
      game.phase = 'draw';
      render();
      return;
    }
    if (!replacement && game.players[game.current].hand.some((tile) => FLOWERS.has(tile))) {
      exposeFlowers(game.current, 'draw');
      if (game.ended) return;
    }
    if (!game.wall.length) return endGame('牌墙已空, 流局.');
    const tile = replacement ? drawTail() : drawFront();
    if (tile === undefined) return endGame('牌墙已空, 流局.');
    const hand = game.players[game.current].hand;
    hand.push(tile);
    if (game.current === 0 && immersiveMode) game.tilePositions.push(null);
    sortPlayerHand(game.current);
    note(`${PLAYER_NAMES[game.current]}${replacement ? '从牌墙末尾补牌' : '摸牌'}: ${tileLabel(tile)}.`);
    exposeFlowers(game.current);
  }

  function exposeFlowers(seat, nextPhase = 'action') {
    const player = game.players[seat];
    while (true) {
      const flowerIndex = player.hand.findIndex((tile) => FLOWERS.has(tile));
      if (flowerIndex < 0) break;
      const [tile] = player.hand.splice(flowerIndex, 1);
      if (seat === 0 && immersiveMode) game.tilePositions.splice(flowerIndex, 1);
      player.flowers.push(tile);
      note(`${PLAYER_NAMES[seat]}亮出花牌 ${tileLabel(tile)}(抽奖).`);
      if (!game.wall.length) return endGame('亮花后牌墙无补牌, 流局.');
      const bonus = drawTail();
      if (bonus === undefined) return endGame('亮花后牌墙无补牌, 流局.');
      player.hand.push(bonus);
      if (seat === 0 && immersiveMode) game.tilePositions.push(null);
      sortPlayerHand(seat);
      note(`${PLAYER_NAMES[seat]}从牌墙末尾补牌: ${tileLabel(bonus)}.`);
    }
    game.phase = nextPhase;
    game.current = seat;
    game.selected.clear();
    if (nextPhase === 'action') continueTurn();
  }

  function continueTurn() {
    if (game.ended || game.phase !== 'action') return;
    if (game.mode === 'human' && game.current === 0) {
      render();
      return;
    }
    setTimeout(runAiTurn, 0);
  }

  function aiState(seat, response = false) {
    return {
      hand: game.players[seat].hand.slice(), me: seat, current: seat,
      flowers: game.players.map((player) => player.flowers),
      melds: game.players.map((player) => player.melds.map((meld) => ({ tiles: meld.tiles.slice() }))),
      discards: game.players.map((player) => player.river.map((entry) => ({ tile: entry.tile }))),
      chiCount: game.chiCount.slice(), phase: response ? 'response' : 'action',
      responseWindow: response,
      lastTile: game.pending ? { tile: game.pending.tile, player: game.pending.from } : null,
      lastTilePlayer: game.pending ? game.pending.from : undefined,
      turnDirection: 1
    };
  }

  function runAiTurn() {
    if (game.ended || game.phase !== 'action' || (game.mode === 'human' && game.current === 0)) return;
    const seat = game.current;
    const action = AI.decide(aiState(seat));
    if (action.action === 'expose_flowers') {
      exposeFlowers(seat);
      return;
    }
    if (action.action === 'wait') {
      note(`${PLAYER_NAMES[seat]}暂时无法行动; 执行摸牌.`);
      game.phase = 'draw';
      drawForTurn();
      return;
    }
    if (action.action === 'win') return finishWin(seat, '自摸');
    if (action.action === 'kong') {
      performKong(seat, action.tile, action.type === 'concealed' ? '暗杠' : '明杠', null);
      return;
    }
    if (action.action === 'discard') {
      discard(seat, action.tile, true);
      return;
    }
    note(`${PLAYER_NAMES[seat]}无法识别操作 ${action.action}, 跳过并摸牌.`);
    game.phase = 'draw';
    drawForTurn();
  }

  function removeTiles(hand, tiles, preferredIndices = null) {
    if (preferredIndices && hand === game.players[0]?.hand) {
      const selectedTiles = preferredIndices.map((index) => hand[index]);
      const expected = tiles.slice().sort((a, b) => a - b);
      if (selectedTiles.some((tile) => tile === undefined) || selectedTiles.slice().sort((a, b) => a - b).some((tile, index) => tile !== expected[index])) return false;
      preferredIndices.slice().sort((a, b) => b - a).forEach((index) => {
        hand.splice(index, 1);
        if (immersiveMode) game.tilePositions.splice(index, 1);
      });
      return true;
    }
    for (const tile of tiles) {
      const index = hand.indexOf(tile);
      if (index < 0) return false;
      hand.splice(index, 1);
      if (hand === game.players[0]?.hand && immersiveMode) game.tilePositions.splice(index, 1);
    }
    return true;
  }

  function discard(seat, tile, automatic = false, preferredIndex = null) {
    const player = game.players[seat];
    const index = preferredIndex !== null && player.hand[preferredIndex] === tile
      ? preferredIndex
      : player.hand.indexOf(tile);
    if (game.phase !== 'action' || seat !== game.current || index < 0) return;
    player.hand.splice(index, 1);
    if (seat === 0 && immersiveMode) game.tilePositions.splice(index, 1);
    player.river.push({ tile, claimed: false, order: ++game.discardOrder });
    game.selected.clear();
    game.pending = { tile, from: seat, riverIndex: player.river.length - 1, candidates: [], userOptions: [], userIntent: null };
    game.phase = 'response';
    if (seat === 0 && game.mode === 'human') userNote(`你打出 ${tileLabel(tile)}.响应窗口开启.`);
    else note(`${PLAYER_NAMES[seat]}打出 ${tileLabel(tile)}.响应窗口开启.`);
    gatherResponses();
  }

  function chiOptions(hand, tile) {
    const suit = Math.floor(tile / 10);
    const rank = tile % 10;
    if (suit < 1 || suit > 3) return [];
    const options = [];
    for (let start = Math.max(1, rank - 2); start <= Math.min(7, rank); start += 1) {
      const seq = [suit * 10 + start, suit * 10 + start + 1, suit * 10 + start + 2];
      const needed = seq.filter((item) => item !== tile);
      if (needed.every((item) => hand.includes(item))) options.push({ tiles: needed, sequence: seq });
    }
    return options;
  }

  function userResponseOptions() {
    const tile = game.pending.tile;
    const player = game.players[0];
    const options = [];
    if (player.flowers.length && AI.isWinningHand(player.hand.concat(tile), player.melds.length)) {
      options.push({ action: 'win', tiles: [] });
    }
    const same = player.hand.filter((item) => item === tile).length;
    if (same >= 3) options.push({ action: 'kong', tiles: [tile, tile, tile] });
    if (same >= 2) options.push({ action: 'pong', tiles: [tile, tile] });
    if (nextSeat(game.pending.from) === 0 && game.chiCount[0] < 3) {
      chiOptions(player.hand, tile).forEach((choice) => options.push({ action: 'chi', tiles: choice.tiles, sequence: choice.sequence }));
    }
    return options;
  }

  function gatherResponses() {
    const pending = game.pending;
    for (let seat = 0; seat < 4; seat += 1) {
      if (seat === pending.from || (game.mode === 'human' && seat === 0)) continue;
      const result = AI.decide(aiState(seat, true));
      if (result.action !== 'wait') {
        const sequence = result.sequence || result.sequences?.[0];
        const option = result.action === 'chi' && sequence
          ? { tiles: sequence.filter((tile) => tile !== pending.tile), sequence }
          : result;
        const randomPriority = 10 + secureRandomInt(90);
        pending.candidates.push({ seat, action: result.action, result, option, order: (seat - pending.from + 4) % 4, time: ++game.sequence, randomPriority });
        note(`${PLAYER_NAMES[seat]}提出${actionName(result.action)}响应; 测试随机值=${randomPriority}.`);
      }
    }
    pending.userOptions = game.mode === 'human' ? userResponseOptions() : [];
    if (game.mode === 'human') {
      game.responseDeadline = Date.now() + MIN_RESPONSE_MS;
      note('响应; 之后下家摸牌或有人成功响应时结算.');
      game.responseInterval = setInterval(() => {
        updateStatus();
        renderAdvice();
      }, 1000);
      game.responseTimer = setTimeout(() => {
        if (game.pending !== pending) return;
        clearInterval(game.responseInterval);
        game.responseInterval = null;
        game.responseTimer = null;
        game.responseDeadline = 0;
        const hasClaim = Boolean(pending.userIntent || pending.candidates.length);
        const nextPlayer = nextSeat(pending.from);
        if (hasClaim || nextPlayer !== 0 || game.mode !== 'human') {
          resolveResponses();
        } else {
          game.current = nextPlayer;
          note('响应时间已满; 下家是玩家, 响应仍开放, 玩家点击摸牌后继续.');
          render();
        }
      }, MIN_RESPONSE_MS);
      render();
    } else {
      resolveResponses();
    }
  }

  function actionRank(action) { return action === 'win' ? 4 : (action === 'kong' || action === 'pong') ? 3 : action === 'chi' ? 2 : 0; }
  function actionName(action) { return ({ win: '胡', kong: '杠', pong: '碰', chi: '吃' })[action] || action; }

  function resolveResponses(drawForHumanNextSeat = false) {
    if (!game.pending) return;
    if (game.responseTimer) clearTimeout(game.responseTimer);
    if (game.responseInterval) clearInterval(game.responseInterval);
    game.responseTimer = null;
    game.responseInterval = null;
    game.responseDeadline = 0;
    const candidates = game.pending.candidates.slice();
    const userIntent = game.pending.userIntent;
    candidates.sort((a, b) => actionRank(b.action) - actionRank(a.action) || a.order - b.order || (b.randomPriority ?? -1) - (a.randomPriority ?? -1) || a.time - b.time);
    const winner = userIntent || candidates[0];
    const pending = game.pending;
    game.players[pending.from].river[pending.riverIndex].claimed = Boolean(winner);
    game.pending = null;
    game.selected.clear();
    if (!winner) {
      note('无人响应, 轮到下一家摸牌.');
      game.current = nextSeat(pending.from);
      game.phase = 'draw';
      drawForTurn(false, drawForHumanNextSeat && game.mode === 'human' && game.current === 0);
      return;
    }
    note(userIntent
      ? `响应结算: 玩家操作优先, 执行${actionName(winner.action)}.`
      : winner.randomPriority !== undefined
        ? `响应结算: 先按胡>碰/杠>吃, 再按距出牌者的座次顺序判定; 随机值仅作次级比较.${PLAYER_NAMES[winner.seat]}(随机值 ${winner.randomPriority})执行${actionName(winner.action)}.`
        : '响应窗口结束, 无人响应.');
    if (winner.action === 'win') {
      game.players[winner.seat].winningTile = { tile: pending.tile, from: pending.from };
      return finishWin(winner.seat, '荣和');
    }
    if (winner.action === 'kong') {
      performKong(winner.seat, pending.tile, '明杠', pending.from, userIntent?.selectedIndices);
      return;
    }
    const player = game.players[winner.seat];
    const option = winner.option || winner.result;
    const needed = winner.action === 'pong' ? [pending.tile, pending.tile] : option.tiles;
    if (!removeTiles(player.hand, needed, userIntent?.selectedIndices)) {
      note('响应牌状态不一致, 撤销响应并继续摸牌.');
      game.current = nextSeat(pending.from);
      game.phase = 'draw';
      drawForTurn();
      return;
    }
    player.melds.push({ type: winner.action, tiles: winner.action === 'chi' ? option.sequence : [pending.tile, pending.tile, pending.tile], from: pending.from });
    if (winner.action === 'chi') game.chiCount[winner.seat] += 1;
    sortPlayerHand(winner.seat);
    game.current = winner.seat;
    game.phase = 'action';
    note(`${PLAYER_NAMES[winner.seat]}${actionName(winner.action)}成功, 需打出一张牌.`);
    continueTurn();
  }

  function performKong(seat, tile, label, from, preferredIndices = null) {
    const player = game.players[seat];
    const count = player.hand.filter((item) => item === tile).length;
    const required = from === null ? 4 : 3;
    if (count < required) {
      note(`${PLAYER_NAMES[seat]}杠牌失败: 手牌数量不足.`);
      game.phase = 'draw';
      game.current = nextSeat(seat);
      drawForTurn();
      return;
    }
    removeTiles(player.hand, Array(required).fill(tile), preferredIndices);
    player.melds.push({ type: 'kong', tiles: [tile, tile, tile], from });
    player.flowers.push(tile);
    if (from !== null) {
      const river = game.players[from].river;
      if (river.length) river[river.length - 1].claimed = true;
    }
    note(`${PLAYER_NAMES[seat]}${label} ${tileLabel(tile)}: 按规则展示为刻子 + 1 张花牌, 立即从墙尾补牌.`);
    game.current = seat;
    game.phase = 'draw';
    drawForTurn(true);
  }

  function finishWin(seat, method) {
    game.ended = true;
    game.phase = 'ended';
    $('win-winner').textContent = `${PLAYER_NAMES[seat]} 胡牌`;
    $('win-method').textContent = method === '自摸' ? '自摸 ! 牌局胜利' : '荣和 ! 牌局胜利';
    $('win-overlay').hidden = false;
    note(`${PLAYER_NAMES[seat]}${method}!本局结束.`);
    addFinalDetails(`胜者: ${PLAYER_NAMES[seat]}(${method})`);
  }

  function endGame(message) {
    game.ended = true;
    game.phase = 'ended';
    note(message);
    addFinalDetails('结果: 流局');
  }

  function addFinalDetails(result) {
    note(`========== 对局最终报告: ${result} ==========`);
    game.players.forEach((player, seat) => {
      const melds = player.melds.map((meld) => `${meld.type}[${meld.tiles.map(tileName).join(', ')}]`).join('; ') || '无';
      const river = player.river.filter((entry) => !entry.claimed).map((entry) => tileName(entry.tile)).join(', ') || '无';
      const winningTile = player.winningTile ? `; 荣和牌: ${tileName(player.winningTile.tile)}(来自${PLAYER_NAMES[player.winningTile.from]})` : '';
      note(`${PLAYER_NAMES[seat]}最终手牌: ${player.hand.map(tileName).join(', ') || '无'}; 花牌: ${player.flowers.map(tileName).join(', ') || '无'}; 副露: ${melds}; 牌河: ${river}${winningTile}.`);
    });
    note(`牌墙剩余 ${game.wall.length} 张; 对局步骤已完整记录.`);
  }

  function selectTile(index) {
    if (game.mode !== 'human' || !((game.phase === 'action' && game.current === 0) ||
          (game.phase === 'response' && game.pending))) return;
    if (game.selected.has(index)) game.selected.delete(index);
    else game.selected.add(index);
    render();
  }

  function selectedTiles() {
    return [...game.selected].map((index) => game.players[0].hand[index]).filter((tile) => tile !== undefined);
  }

  function doDiscard() {
    if (game.mode !== 'human' || game.phase !== 'action' || game.current !== 0 || game.selected.size !== 1) {
      userNote('不能打出所选牌: 需要轮到你行动, 并且恰好选择一张牌.');
      return;
    }
    const index = [...game.selected][0];
    const tile = game.players[0].hand[index];
    discard(0, tile, false, index);
  }

  function doSelfKong() {
    if (game.phase === 'response') {
      doClaim('kong');
      return;
    }
    const tile = selectedTiles()[0];
    if (game.mode !== 'human' || game.phase !== 'action' || game.current !== 0 || !tile || selectedTiles().some((item) => item !== tile) || game.players[0].hand.filter((item) => item === tile).length !== 4) {
      userNote('不能杠: 行动阶段请选中四张相同手牌, 响应阶段请选中所需的三张牌.');
      return;
    }
    performKong(0, tile, '暗杠', null);
  }

  function doSelfWin() {
    const player = game.players[0];
    if (game.phase === 'response' && game.pending) {
      const option = game.pending.userOptions.find((item) => item.action === 'win');
      if (option) return chooseResponse(option);
      userNote('不能荣和: 当前牌型不满足胡牌条件.');
      return;
    }
    if (game.selected.size) {
      userNote('胡牌不需要选中手牌; 请先取消选择再尝试.');
      return;
    }
    if (game.mode === 'human' && game.phase === 'action' && game.current === 0 && player.flowers.length && AI.isWinningHand(player.hand, player.melds.length)) {
      finishWin(0, '自摸');
      return;
    }
    userNote('当前不能胡牌: 需在自己的行动阶段满足自摸牌型, 或在响应阶段荣和.');
  }

  function doDraw() {
    if (game.mode === 'human' && game.phase === 'response' && game.pending) {
      if (game.responseDeadline && Date.now() < game.responseDeadline) {
        userNote('响应; 请稍候, 期间可以继续选择响应操作.');
        return;
      }
      resolveResponses(true);
      return;
    }
    if (game.selected.size) {
      userNote('不能摸牌: 摸牌操作不能带有选中的手牌, 请先取消选择.');
      return;
    }
    if (game.mode !== 'human' || game.phase !== 'draw' || game.current !== 0) {
      userNote('现在不能摸牌: 尚未轮到你摸牌.');
      return;
    }
    drawForTurn(false, true);
  }

  function doClaim(action) {
    if (game.phase !== 'response' || !game.pending) {
      userNote(`现在不能${actionName(action)}: 没有可响应的牌.`);
      return;
    }
    const chosen = selectedTiles().slice().sort((a, b) => a - b);
    const option = game.pending.userOptions.find((item) => {
      if (item.action !== action) return false;
      const required = item.tiles.slice().sort((a, b) => a - b);
      return required.length === chosen.length && required.every((tile, index) => tile === chosen[index]);
    });
    if (!option) {
      userNote(`不能${actionName(action)}: 所选牌不符合当前可响应组合, 或当前没有该操作机会.`);
      return;
    }
    chooseResponse(option);
  }

  function doExposeFlowers() {
    const player = game.players[0];
    if (game.mode !== 'human' || !['draw', 'action'].includes(game.phase) || game.current !== 0) {
      userNote('现在不能出花: 必须轮到你行动.');
      return;
    }
    if (!player.hand.some((tile) => FLOWERS.has(tile))) {
      userNote('手牌中没有可亮出的花牌.');
      return;
    }
    game.selected.clear();
    exposeFlowers(0, game.phase);
  }

  function chooseResponse(option) {
    if (game.phase !== 'response' || !game.pending) return;
    if (option.action === 'win') {
      game.pending.userIntent = { action: 'win', seat: 0, order: (4 - game.pending.from) % 4, time: ++game.sequence };
      userNote('你已提交胡牌响应; 响应窗口仍可继续操作.');
      if (!game.responseDeadline) resolveResponses();
      render();
      return;
    }
    const selected = selectedTiles().sort((a, b) => a - b);
    const needed = option.tiles.slice().sort((a, b) => a - b);
    if (selected.length !== needed.length || selected.some((tile, index) => tile !== needed[index])) {
      userNote(`请先选择 ${needed.map(tileLabel).join(', ')}, 再点击${actionName(option.action)}.`);
      return;
    }
    const previousAction = game.pending.userIntent?.action;
    game.pending.userIntent = {
      action: option.action, seat: 0, option, selectedIndices: [...game.selected],
      order: (4 - game.pending.from) % 4, time: ++game.sequence
    };
    userNote(`你${previousAction ? '将响应操作更新为' : '已提交'}${actionName(option.action)}; 响应窗口仍可继续操作.`);
    if (!game.responseDeadline) resolveResponses();
    render();
  }

  function updateStatus() {
    const responseSeconds = game.phase === 'response' && game.responseDeadline
      ? Math.max(0, Math.ceil((game.responseDeadline - Date.now()) / 1000))
      : null;
    const activePlayer = game.phase === 'response' && game.pending
      ? `响应中; 下家: ${PLAYER_NAMES[nextSeat(game.pending.from)]}`
      : PLAYER_NAMES[game.current];
    $('status').textContent = `当前: ${({ idle: '未开始', draw: '摸牌', action: '行动', response: '响应', ended: '结束' })[game.phase]}${responseSeconds === null ? '' : `(剩余 ${responseSeconds} 秒)`} | 当前: ${activePlayer} | 庄家: ${PLAYER_NAMES[game.dealer]} | 牌墙: ${game.wall.length}`;
  }

  function getUserAdvice() {
    const player = game.players[0];
    const key = JSON.stringify({
      phase: game.phase,
      current: game.current,
      hand: player.hand,
      flowers: game.players.map((item) => item.flowers),
      melds: game.players.map((item) => item.melds.map((meld) => meld.tiles)),
      discards: game.players.map((item) => item.river.map((entry) => entry.tile)),
      chiCount: game.chiCount,
      wallCount: game.wall.length,
      responseSeconds: game.phase === 'response' && game.responseDeadline
        ? Math.max(0, Math.ceil((game.responseDeadline - Date.now()) / 1000))
        : null,
      selected: [...game.selected],
      pending: game.pending ? {
        tile: game.pending.tile,
        from: game.pending.from,
        userIntent: game.pending.userIntent?.action ?? null
      } : null
    });
    if (game.adviceCacheKey === key) return game.adviceCache;

    let result = null;
    if (game.mode === 'human') {
      if (game.phase === 'idle') {
        result = { action: 'wait', reason: '新局开始后会根据手牌和牌局实时更新建议' };
      } else if (game.phase === 'ended') {
        result = { action: 'wait', reason: '本局已结束' };
      } else if (game.phase === 'response' && game.pending) {
        result = AI.decide(aiState(0, true));
        if (result.action === 'wait' && game.pending.userOptions.length === 0) {
          const remaining = Math.max(0, Math.ceil((game.responseDeadline - Date.now()) / 1000));
          if (nextSeat(game.pending.from) !== 0) {
            result = { action: 'wait', reason: `暂无可响应操作; 下家是${PLAYER_NAMES[nextSeat(game.pending.from)]}, 玩家无操作` };
          } else if (remaining > 0) {
            result = { action: 'wait', reason: `暂无可响应操作; 等待响应窗口结束(${remaining} 秒)` };
          } else {
            result = { action: 'draw', reason: '轮到玩家摸牌' };
          }
        }
      } else if (game.phase === 'action' && game.current === 0) {
        result = AI.decide(aiState(0));
      } else if (game.phase === 'draw' && game.current === 0) {
        result = player.hand.some((tile) => FLOWERS.has(tile))
          ? AI.decide(aiState(0))
          : { action: 'draw' };
      } else {
        result = { action: 'wait', reason: `当前由${PLAYER_NAMES[game.current]}行动; 牌局变化后会自动刷新建议` };
      }
    }
    game.adviceCacheKey = key;
    game.adviceCache = result;
    return result;
  }

  function adviceReasonText(reason) {
    const messages = {
      flowers_must_be_exposed_and_replaced: '花牌需先亮出, 并从牌墙尾补牌',
      waiting_for_draw_or_state_update: '等待摸牌或牌局状态更新',
      not_your_turn_or_no_legal_response: '当前没有可执行的响应',
      no_discard_candidates: '当前没有可选弃牌'
    };
    return messages[reason] || reason;
  }

  function renderAdvice() {
    const panel = $('advice');
    panel.replaceChildren();
    const title = document.createElement('h3');
    title.textContent = 'AI建议';
    panel.append(title);

    const advice = getUserAdvice();
    if (!advice) {
      const message = document.createElement('p');
      message.textContent = '玩家行动或响应时显示建议.';
      panel.append(message);
      return;
    }

    const summary = document.createElement('p');
    if (advice.action === 'discard') {
      const best = advice.ranking[0];
      summary.textContent = `建议打出 ${tileLabel(best.tile)}(AI 选择概率 ${(best.selectionProbability * 100).toFixed(1)}%)`;
      panel.append(summary);
      const list = document.createElement('ol');
      advice.ranking.slice(0, 5).forEach((item) => {
        const row = document.createElement('li');
        row.textContent = `${tileLabel(item.tile)}: ${(item.selectionProbability * 100).toFixed(1)}%; 向听 ${item.shanten}, 有效进张 ${item.improvingOuts}, 危险度 ${(item.danger * 100).toFixed(1)}%`;
        list.append(row);
      });
      panel.append(list);
      return;
    }

    if (advice.action === 'chi' && (advice.sequences?.length || advice.sequence)) {
      const sequences = advice.sequences?.length ? advice.sequences : [advice.sequence];
      summary.textContent = `建议吃; 可选序列: ${sequences.map((sequence) => sequence.map(tileName).join(', ')).join(' / ')}`;
    } else if (advice.action === 'win') {
      summary.textContent = '建议胡牌.';
    } else if (advice.action === 'kong') {
      summary.textContent = `建议杠 ${tileLabel(advice.tile)}.`;
    } else if (advice.action === 'pong') {
      summary.textContent = `建议碰 ${tileLabel(advice.tile)}.`;
    } else if (advice.action === 'expose_flowers') {
      summary.textContent = `建议亮出花牌: ${advice.tiles.map(tileLabel).join(', ')}.`;
    } else if (advice.action === 'draw') {
      summary.textContent = advice.reason ? `建议摸牌(${adviceReasonText(advice.reason)}).` : '建议摸牌.';
    } else {
      summary.textContent = advice.reason ? `建议: 等待(${adviceReasonText(advice.reason)}).` : `建议操作: ${actionName(advice.action)}.`;
    }
    panel.append(summary);
  }

  function layoutImmersiveHand() {
    const hand = document.querySelector('.seat-0 .hand');
    if (!hand) return;
    const buttons = [...document.querySelectorAll('.tile.immersive-tile')];
    if (!buttons.length) return;
    while (game.tilePositions.length < buttons.length) game.tilePositions.push(null);
    game.tilePositions.length = buttons.length;

    const firstRect = buttons[0].getBoundingClientRect();
    const tileWidth = firstRect.width;
    const tileHeight = firstRect.height;
    const gap = Math.max(6, Number.parseFloat(getComputedStyle(hand).columnGap) || 0);
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const marginX = Math.max(16, viewportWidth * 0.06);
    const marginY = Math.max(42, viewportHeight * 0.1);
    const columns = Math.max(1, Math.floor((viewportWidth - marginX * 2 + gap) / (tileWidth + gap)));
    const visibleRows = Math.max(1, Math.floor((viewportHeight - tileHeight - marginY - 8) / (tileHeight + gap)) + 1);
    const rows = Math.max(Math.ceil(buttons.length / columns), visibleRows);
    const grid = [];
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        grid.push({
          x: Math.max(marginX, viewportWidth - marginX - tileWidth - column * (tileWidth + gap)),
          y: Math.max(8, viewportHeight - tileHeight - marginY - row * (tileHeight + gap))
        });
      }
    }
    buttons.forEach((button, index) => {
      let position = game.tilePositions[index];
      if (position) {
        position = {
          x: Math.max(8, Math.min(viewportWidth - tileWidth - 8, position.x)),
          y: Math.max(8, Math.min(viewportHeight - tileHeight - 8, position.y)),
          z: position.z || 20 + index
        };
      }
      if (!position) {
        const freeSpot = grid.find((candidate) => !game.tilePositions.some((occupied, occupiedIndex) => {
          if (occupiedIndex === index || !occupied) return false;
          return Math.abs(candidate.x - occupied.x) < tileWidth + gap
            && Math.abs(candidate.y - occupied.y) < tileHeight + gap;
        }));
        position = { ...(freeSpot || grid[index % grid.length]), z: 20 + index };
      }
      game.tilePositions[index] = position;
      button.style.left = `${position.x}px`;
      button.style.top = `${position.y}px`;
      button.style.zIndex = String(position.z);
    });
  }

  function beginTileDrag(event, index, button) {
    if (!immersiveMode || event.button !== 0) return;
    event.preventDefault();
    const pointerId = event.pointerId;
    const rect = button.getBoundingClientRect();
    const position = game.tilePositions[index] || {};
    nextTileZIndex = Math.max(nextTileZIndex + 1, ...game.tilePositions.map((item) => item?.z || 0));
    position.z = nextTileZIndex;
    game.tilePositions[index] = position;
    button.style.zIndex = String(position.z);
    const offsetX = event.clientX - rect.left;
    const offsetY = event.clientY - rect.top;
    let dragged = false;
    const moveTile = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (!dragged && Math.hypot(moveEvent.clientX - event.clientX, moveEvent.clientY - event.clientY) < 4) return;
      dragged = true;
      moveEvent.preventDefault();
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
      const x = Math.max(0, Math.min(viewportWidth - rect.width, moveEvent.clientX - offsetX));
      const y = Math.max(0, Math.min(viewportHeight - rect.height, moveEvent.clientY - offsetY));
      button.style.left = `${x}px`;
      button.style.top = `${y}px`;
      game.tilePositions[index] = { x, y, z: position.z };
    };
    const stopTileDrag = (upEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      document.removeEventListener('pointermove', moveTile);
      document.removeEventListener('pointerup', stopTileDrag);
      document.removeEventListener('pointercancel', stopTileDrag);
      if (button.hasPointerCapture?.(pointerId)) button.releasePointerCapture(pointerId);
      if (dragged) {
        ignoreNextTileClick = true;
        setTimeout(() => { ignoreNextTileClick = false; }, 0);
      }
    };
    try { button.setPointerCapture(pointerId); } catch { /* document listeners remain as fallback */ }
    document.addEventListener('pointermove', moveTile, { passive: false });
    document.addEventListener('pointerup', stopTileDrag);
    document.addEventListener('pointercancel', stopTileDrag);
  }

  function render() {
    updateStatus();
    document.querySelectorAll('.tile.immersive-tile').forEach((tile) => tile.remove());
    $('players').replaceChildren();
    const activeSeat = game.phase === 'response' && game.pending
      ? nextSeat(game.pending.from)
      : game.current;
    game.players.forEach((player, seat) => {
      const section = document.createElement('section');
      section.className = `seat seat-${seat}${seat === activeSeat && !game.ended ? ' active' : ''}`;
      const hand = document.createElement('div');
      hand.className = 'hand';
      player.hand.forEach((tile, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        const revealHand = seat === 0 || game.ended;
        button.className = `tile${seat > 0 ? (game.ended ? ' revealed-tile' : ' back') : ''}${seat === 0 && immersiveMode ? ' immersive-tile' : ''}`;
        button.textContent = revealHand ? tileToEmoji(tile) : '🀫';
        button.disabled = game.mode !== 'human' || seat !== 0;
        button.setAttribute('aria-pressed', String(game.selected.has(index)));
        button.setAttribute('aria-label', revealHand ? tileName(tile) : '暗牌');
        button.addEventListener('click', () => {
          if (ignoreNextTileClick) { ignoreNextTileClick = false; return; }
          selectTile(index);
        });
        if (seat === 0 && immersiveMode) button.addEventListener('pointerdown', (event) => beginTileDrag(event, index, button));
        hand.append(button);
      });
      const title = document.createElement('h3');
      title.textContent = `${PLAYER_NAMES[seat]}${seat === game.dealer ? '(庄)' : ''}${seat === 0 ? ' - ORDYLAN' : ''}`;

      const extras = document.createElement('div');
      extras.className = 'extras';
      const flowers = document.createElement('span');
      flowers.className = 'flowers';
      if (player.flowers.length) {
        flowers.setAttribute('aria-label', '花牌');
        flowers.textContent = `花 ${player.flowers.map(tileToEmoji).join('')}`;
      }
      const melds = document.createElement('span');
      melds.className = 'melds';
      player.melds.forEach((meld) => {
        const group = document.createElement('span');
        group.className = 'mini-tile';
        group.textContent = `${meld.type === 'chi' ? '吃' : meld.type === 'pong' ? '碰' : '杠'} ${meld.tiles.map(tileToEmoji).join('')}`;
        melds.append(group);
      });
      extras.append(flowers, melds);
      if (player.winningTile) {
        const winningTile = document.createElement('span');
        winningTile.className = 'mini-tile winning-tile';
        winningTile.textContent = `荣和 ${tileToEmoji(player.winningTile.tile)}`;
        winningTile.setAttribute('aria-label', `荣和牌 ${tileName(player.winningTile.tile)}, 来自${PLAYER_NAMES[player.winningTile.from]}`);
        extras.append(winningTile);
      }

      section.append(title, hand, extras);
      $('players').append(section);
    });
    if (immersiveMode) {
      document.querySelectorAll('.seat-0 .immersive-tile').forEach((tile) => document.body.append(tile));
      layoutImmersiveHand();
    }
    const sharedRiver = $('shared-river');
    sharedRiver.replaceChildren();
    game.players.flatMap((player) => player.river.filter((entry) => !entry.claimed))
      .sort((a, b) => a.order - b.order)
      .forEach((entry) => {
        const riverTile = document.createElement('span');
        riverTile.className = 'river-tile';
        riverTile.textContent = tileToEmoji(entry.tile);
        sharedRiver.append(riverTile);
      });
    $('start-game').hidden = game.phase !== 'idle';
    $('center-message').textContent = game.userMessage || '';
    const controls = $('controls');
    controls.replaceChildren();
    
    addButton(controls, '吃', () => doClaim('chi'));
    addButton(controls, '碰', () => doClaim('pong'));
    addButton(controls, '杠', doSelfKong);
    addButton(controls, '胡', doSelfWin);
    addButton(controls, '摸', doDraw);
    addButton(controls, '打!!', doDiscard);
    if (game.mode === 'human' && ['draw', 'action'].includes(game.phase) && game.current === 0 &&
        game.players[0].hand.some((tile) => FLOWERS.has(tile))) {
      addButton(controls, '一键出花', doExposeFlowers);
    }
    if (game.phase === 'ended') controls.append(document.createTextNode('本局已结束.'));
    //else if (game.current !== 0 || game.phase === 'draw') controls.append(document.createTextNode('当前操作若不符合阶段, 选牌或牌型要求, 将被拒绝并写入日志.'));
    if (game.mode === 'human' && game.phase === 'response' && game.pending) {
      const help = document.createElement('p');
      help.className = 'response-help';
      const actions = [...new Set(game.pending.userOptions.map((option) => option.action))];
      if (actions.length) {
        //help.textContent = `可响应: ${actions.map(actionName).join(', ')}.胡无需选牌; `;
      } else if (!game.players[0].flowers.length && AI.isWinningHand(game.players[0].hand.concat(game.pending.tile), game.players[0].melds.length)) {
        help.textContent = '这张牌已组成胡牌牌型, 但你没有花牌; ';
      } else {
        help.textContent = '';
      }
      controls.append(help);
    }
    renderAdvice();
    const log = $('log');
    log.replaceChildren();
    game.log.forEach((item) => { const li = document.createElement('li'); li.textContent = item; log.append(li); });
  }

  function addButton(parent, text, handler, disabled = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `control-button${text === 'Tip' ? ' tip-button' : ''}${text === '摸' ? ' draw-button' : ''}${text === '打!!' ? ' discard-button' : ''}`;
    button.textContent = text;
    button.disabled = disabled;
    button.addEventListener('click', handler);
    parent.append(button, document.createTextNode(' '));
  }

  function canUserSelfKong() {
    const tiles = selectedTiles();
    return game.phase !== 'action' || game.current !== 0 || tiles.length === 0 || tiles.some((tile) => tile !== tiles[0]) || game.players[0].hand.filter((tile) => tile === tiles[0]).length !== 4;
  }

  function canUserSelfWin() {
    const player = game.players[0];
    return game.phase !== 'action' || game.current !== 0 || !player.flowers.length || !AI.isWinningHand(player.hand, player.melds.length);
  }

  function setImmersiveMode(enabled) {
    immersiveMode = enabled;
    $('immersive-mode').checked = immersiveMode;
    try { localStorage.setItem(IMMERSIVE_STORAGE_KEY, immersiveMode ? 'true' : 'false'); } catch { /* storage may be unavailable */ }
    document.body.classList.toggle('immersive-mode', immersiveMode);
    game.selected.clear();
    if (immersiveMode) {
      game.tilePositions = Array(game.players[0]?.hand.length || 0).fill(null);
    } else {
      game.tilePositions = [];
      if (game.players[0]) sortHand(game.players[0].hand);
    }
    render();
  }

  function exportLog() {
    const text = game.log.join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mahjong-${game.mode}-log-${new Date().toISOString().replaceAll(':', '-')}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function keepHintInView() {
    const hint = $('hint-window');
    if (hint.hidden) return;
    const table = document.querySelector('.table');
    const tableRect = table.getBoundingClientRect();
    const hintRect = hint.getBoundingClientRect();
    const left = Math.max(0, Math.min(table.clientWidth - hint.offsetWidth, hintRect.left - tableRect.left));
    const top = Math.max(0, Math.min(table.clientHeight - hint.offsetHeight, hintRect.top - tableRect.top));
    hint.style.right = 'auto';
    hint.style.bottom = 'auto';
    hint.style.left = `${left}px`;
    hint.style.top = `${top}px`;
  }

  $('new-game').addEventListener('click', () => {
    $('settings-dialog').close();
    newGame('human');
    startGame();
  });
  $('settings-open').addEventListener('click', () => $('settings-dialog').showModal());
  $('tip-open').addEventListener('click', () => {
    $('hint-window').hidden = false;
    keepHintInView();
  });
  $('settings-close').addEventListener('click', () => $('settings-dialog').close());
  $('settings-dialog').addEventListener('click', (event) => {
    if (event.target === $('settings-dialog')) $('settings-dialog').close();
  });
  $('immersive-mode').addEventListener('change', (event) => setImmersiveMode(event.currentTarget.checked));
  $('start-game').addEventListener('click', () => {
    newGame('human');
    startGame();
  });
  $('hint-close').addEventListener('click', () => { $('hint-window').hidden = true; });
  $('hint-drag-handle').addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    event.preventDefault();
    const hint = $('hint-window');
    const handle = $('hint-drag-handle');
    const pointerId = event.pointerId;
    const table = document.querySelector('.table');
    const hintRect = hint.getBoundingClientRect();
    const tableRect = table.getBoundingClientRect();
    const offsetX = event.clientX - hintRect.left;
    const offsetY = event.clientY - hintRect.top;
    hint.style.left = `${hintRect.left - tableRect.left}px`;
    hint.style.top = `${hintRect.top - tableRect.top}px`;
    hint.style.right = 'auto';
    hint.style.bottom = 'auto';
    const moveHint = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();
      const left = Math.max(0, Math.min(table.clientWidth - hint.offsetWidth, moveEvent.clientX - tableRect.left - offsetX));
      const top = Math.max(0, Math.min(table.clientHeight - hint.offsetHeight, moveEvent.clientY - tableRect.top - offsetY));
      hint.style.left = `${left}px`;
      hint.style.top = `${top}px`;
    };
    const stopDragging = (upEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      document.removeEventListener('pointermove', moveHint);
      document.removeEventListener('pointerup', stopDragging);
      document.removeEventListener('pointercancel', stopDragging);
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    };
    try { handle.setPointerCapture(pointerId); } catch { /* document listeners remain as fallback */ }
    document.addEventListener('pointermove', moveHint, { passive: false });
    document.addEventListener('pointerup', stopDragging);
    document.addEventListener('pointercancel', stopDragging);
  });
  $('win-dismiss').addEventListener('click', () => { $('win-overlay').hidden = true; });
  $('win-overlay').addEventListener('click', (event) => {
    if (event.target === $('win-overlay')) $('win-overlay').hidden = true;
  });
  $('export-log').addEventListener('click', exportLog);
  window.addEventListener('resize', () => {
    if (immersiveMode) requestAnimationFrame(layoutImmersiveHand);
    requestAnimationFrame(keepHintInView);
  });
  window.visualViewport?.addEventListener('resize', () => {
    if (immersiveMode) requestAnimationFrame(layoutImmersiveHand);
    requestAnimationFrame(keepHintInView);
  });
  try { immersiveMode = localStorage.getItem(IMMERSIVE_STORAGE_KEY) === 'true'; } catch { immersiveMode = false; }
  $('immersive-mode').checked = immersiveMode;
  document.body.classList.toggle('immersive-mode', immersiveMode);
  render();
})();
