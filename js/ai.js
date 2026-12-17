/**
 * js/ai.js
 * Smart 16-tile HK-TW Mahjong AI for the 3 computer opponents.
 * Uses hand-structure efficiency scoring, Tenpai maximization, and basic defense when someone 叮'd.
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});
  const T = HKMJ.Tiles;
  const E = HKMJ.Evaluator;

  /**
   * Estimate how cohesive a 16-tile (or smaller) concealed hand is.
   * Higher score = closer to winning (fewer shanten, better waits, higher fan potential).
   */
  function scoreHandShape(codes, visibleCounts, seatWind, roundWind) {
    const counts = {};
    for (const c of codes) counts[c] = (counts[c] || 0) + 1;

    let score = 0;
    const suitTotals = { m: 0, p: 0, s: 0 };
    let honorTotal = 0;

    for (const c of codes) {
      if (T.isSuit(c)) suitTotals[T.suitOf(c)]++;
      else honorTotal++;
    }

    // Slight flush bonus if concentrated in 1 suit
    const maxSuit = Math.max(suitTotals.m, suitTotals.p, suitTotals.s);
    if (maxSuit >= 11) score += (maxSuit - 10) * 5;

    // Score triplets & pairs
    let pairCount = 0;
    for (const c of Object.keys(counts)) {
      const cnt = counts[c];
      const isValHonor = T.isDragon(c) || c === ('z' + (seatWind + 1)) || c === ('z' + (roundWind + 1));
      const rem = 4 - (visibleCounts[c] || 0) - cnt;

      if (cnt >= 3) {
        score += 36 + (isValHonor ? 12 : 0);
      } else if (cnt === 2) {
        pairCount++;
        score += 15 + (isValHonor ? 7 : 0) + (rem > 0 ? 3 : -4);
      } else if (T.isHonor(c)) {
        // Isolated honor is weak unless valued & live
        score += isValHonor && rem >= 2 ? 2 : -10;
      }
    }

    // Penalty for too many pairs unless near 嚦咕嚦咕
    if (pairCount >= 6) {
      score += pairCount * 6;
    } else if (pairCount > 2) {
      score -= (pairCount - 2) * 3;
    }

    // Score suit connectivity (sequences and protomelds)
    for (const s of T.SUITS) {
      const arr = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (let n = 1; n <= 9; n++) arr[n] = counts[s + n] || 0;

      // Greedy extract complete sequences first
      const tmp = arr.slice();
      for (let n = 1; n <= 7; n++) {
        while (tmp[n] > 0 && tmp[n + 1] > 0 && tmp[n + 2] > 0) {
          tmp[n]--;
          tmp[n + 1]--;
          tmp[n + 2]--;
          score += 34;
        }
      }

      // Score remaining protomelds (adjacent / gapped)
      for (let n = 1; n <= 9; n++) {
        if (tmp[n] <= 0) continue;
        // Center tiles (3-7) are more flexible
        if (n >= 3 && n <= 7) score += 2.5 * tmp[n];
        else if (n === 2 || n === 8) score += 1.2 * tmp[n];
        else score -= 1.5 * tmp[n];

        if (n <= 8 && tmp[n + 1] > 0) {
          // 兩面 (open-ended) vs 邊張 (edge)
          score += (n === 1 || n === 8) ? 9 : 14;
        }
        if (n <= 7 && tmp[n + 2] > 0) {
          // 嵌張 (middle wait)
          score += 8;
        }
      }
    }

    return score;
  }

  /**
   * Choose the best tile to discard from an AI player's concealed hand.
   * Returns { tileIndex, shouldDing }.
   */
  function chooseDiscard(player, gameState) {
    const hand = player.hand;
    const codes = hand.map(t => t.code);
    const rules = gameState.rules;
    const visible = gameState.getVisibleCounts(player.seat);
    const anyoneDing = gameState.players.some(p => p.seat !== player.seat && p.isDing);

    // 1. Check if any discard puts AI into Tenpai!
    const tenpaiMap = E.getDiscardTenpaiMap(codes, player.melds, rules);
    const tenpaiDiscards = Object.keys(tenpaiMap);
    if (tenpaiDiscards.length > 0) {
      let bestCode = tenpaiDiscards[0];
      let bestLiveWaits = -1;
      for (const dc of tenpaiDiscards) {
        const waits = tenpaiMap[dc];
        let live = 0;
        for (const w of waits) {
          const seen = visible[w] || 0;
          live += Math.max(0, 4 - seen);
        }
        if (live > bestLiveWaits) {
          bestLiveWaits = live;
          bestCode = dc;
        }
      }
      const idx = hand.findIndex(t => t.code === bestCode);
      // Declare 叮 if enabled, not already 叮, and decent live waits (>= 2)
      const shouldDing = !!(rules.enableDing && !player.isDing && bestLiveWaits >= 2 && gameState.wall.length > 24);
      return { tileIndex: idx, shouldDing };
    }

    // 2. Otherwise evaluate each unique discard by resulting hand shape + safety
    const tried = new Set();
    let bestIdx = hand.length - 1;
    let bestScore = -Infinity;

    // Collect tiles already discarded by opponents who 叮'd (safer tiles!)
    const safeSet = new Set();
    if (anyoneDing) {
      for (const p of gameState.players) {
        for (const dt of p.discards) safeSet.add(dt.code);
      }
    }

    for (let i = 0; i < hand.length; i++) {
      const c = hand[i].code;
      if (tried.has(c)) continue;
      tried.add(c);

      const sub = codes.slice(0, i).concat(codes.slice(i + 1));
      let sc = scoreHandShape(sub, visible, player.seatWind, gameState.roundWind);

      // Defense tweak if opponent declared 叮
      if (anyoneDing) {
        if (safeSet.has(c)) sc += 8;
        else if (T.isHonor(c) && (visible[c] || 0) >= 2) sc += 6;
      }

      // Small random tie-breaker so AI feels natural
      sc += Math.random() * 0.6;

      if (sc > bestScore) {
        bestScore = sc;
        bestIdx = i;
      }
    }

    return { tileIndex: bestIdx, shouldDing: false };
  }

  /**
   * Decide whether AI wants to claim a discarded tile (Pong / MingKong / Chi).
   * Note: AI ALWAYS takes Ron (食糊) when available!
   */
  function decideClaim(player, options, discardCode, gameState) {
    if (options.canRon) return { action: 'ron' };

    // If AI declared 叮, cannot call anything except Ron
    if (player.isDing) return { action: 'pass' };

    const codes = player.hand.map(t => t.code);
    const visible = gameState.getVisibleCounts(player.seat);
    const currentScore = scoreHandShape(codes, visible, player.seatWind, gameState.roundWind);

    // MingKong: almost always worth it unless trying to keep concealed
    if (options.canKong) {
      const isVal = T.isDragon(discardCode) ||
        discardCode === ('z' + (player.seatWind + 1)) ||
        discardCode === ('z' + (gameState.roundWind + 1));
      if (isVal || player.melds.length > 0 || Math.random() < 0.65) {
        return { action: 'kong' };
      }
    }

    // Pong
    if (options.canPong) {
      const isVal = T.isDragon(discardCode) ||
        discardCode === ('z' + (player.seatWind + 1)) ||
        discardCode === ('z' + (gameState.roundWind + 1));
      // Simulate removing 2 copies of discardCode
      const after = codes.slice();
      let removed = 0;
      for (let i = after.length - 1; i >= 0 && removed < 2; i--) {
        if (after[i] === discardCode) {
          after.splice(i, 1);
          removed++;
        }
      }
      const nextScore = scoreHandShape(after, visible, player.seatWind, gameState.roundWind) + 38;
      if (isVal || nextScore > currentScore + 6) {
        return { action: 'pong' };
      }
    }

    // Chi (only if already open or strongly improves shape)
    if (options.chiCombos && options.chiCombos.length > 0) {
      let bestCombo = null;
      let bestGain = -Infinity;
      for (const combo of options.chiCombos) {
        const after = codes.slice();
        for (const useCode of combo.use) {
          const idx = after.indexOf(useCode);
          if (idx !== -1) after.splice(idx, 1);
        }
        const nextScore = scoreHandShape(after, visible, player.seatWind, gameState.roundWind) + 35;
        const gain = nextScore - currentScore;
        if (gain > bestGain) {
          bestGain = gain;
          bestCombo = combo;
        }
      }
      const threshold = player.melds.length > 0 ? 4 : 12;
      if (bestCombo && bestGain > threshold) {
        return { action: 'chi', combo: bestCombo };
      }
    }

    return { action: 'pass' };
  }

  /**
   * Decide whether AI should declare Ankan (暗槓) or AddKong (加槓) on its own turn.
   */
  function decideSelfKong(player, selfKongs) {
    if (player.isDing || !selfKongs || selfKongs.length === 0) return null;
    // Prefer concealed kong first
    const ankan = selfKongs.find(k => k.type === 'ankan');
    if (ankan) return ankan;
    return selfKongs[0];
  }

  HKMJ.AI = {
    chooseDiscard,
    decideClaim,
    decideSelfKong
  };
})(typeof window !== 'undefined' ? window : global);
