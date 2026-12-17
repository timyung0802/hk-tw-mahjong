/**
 * js/evaluator.js
 * Complete 16-tile Hong Kong Taiwanese Mahjong Hand Evaluator,
 * Tenpai / Waiting Tile Analyzer, and Additive Fan Calculator.
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});
  const T = HKMJ.Tiles;

  // ==================== Count Helpers ====================
  function buildCounts(codes) {
    const counts = {};
    for (const c of codes) {
      counts[c] = (counts[c] || 0) + 1;
    }
    return counts;
  }

  function nextCode(code, delta) {
    if (!T.isSuit(code)) return null;
    const n = T.numOf(code) + delta;
    if (n < 1 || n > 9) return null;
    return T.suitOf(code) + n;
  }

  // ==================== Standard 5-Meld + 1-Pair Decomposition ====================
  /**
   * Fast boolean check: can `counts` (of size 3*meldsNeeded) be partitioned into `meldsNeeded` melds?
   */
  function canFormMelds(counts, meldsNeeded) {
    if (meldsNeeded === 0) return true;
    // Find first code with count > 0 in canonical order
    let first = null;
    for (const c of T.STANDARD_CODES) {
      if (counts[c] > 0) {
        first = c;
        break;
      }
    }
    if (!first) return false;

    // Try triplet
    if (counts[first] >= 3) {
      counts[first] -= 3;
      if (canFormMelds(counts, meldsNeeded - 1)) {
        counts[first] += 3;
        return true;
      }
      counts[first] += 3;
    }

    // Try sequence
    if (T.isSuit(first)) {
      const c2 = nextCode(first, 1);
      const c3 = nextCode(first, 2);
      if (c2 && c3 && counts[c2] > 0 && counts[c3] > 0) {
        counts[first]--;
        counts[c2]--;
        counts[c3]--;
        if (canFormMelds(counts, meldsNeeded - 1)) {
          counts[first]++;
          counts[c2]++;
          counts[c3]++;
          return true;
        }
        counts[first]++;
        counts[c2]++;
        counts[c3]++;
      }
    }

    return false;
  }

  /**
   * Fast check if concealedCodes (length = 2 + 3*meldsNeeded) forms a standard winning hand.
   */
  function isStandardWin(concealedCodes, meldsNeeded) {
    if (concealedCodes.length !== 2 + meldsNeeded * 3) return false;
    const counts = buildCounts(concealedCodes);
    for (const c of T.STANDARD_CODES) {
      if ((counts[c] || 0) >= 2) {
        counts[c] -= 2;
        const ok = canFormMelds(counts, meldsNeeded);
        counts[c] += 2;
        if (ok) return true;
      }
    }
    return false;
  }

  /**
   * Enumerate ALL unique decompositions of `concealedCodes` into { pair, melds[] }.
   * Each meld is { type: 'seq'|'tri', tiles: [c1,c2,c3], concealed: true }.
   */
  function findAllDecompositions(concealedCodes, meldsNeeded) {
    const results = [];
    const seenKeys = new Set();
    if (concealedCodes.length !== 2 + meldsNeeded * 3) return results;

    const counts = buildCounts(concealedCodes);

    function searchMelds(remaining, acc, pairCode) {
      if (remaining === 0) {
        const key = pairCode + '|' + acc.map(m => m.type + ':' + m.tiles.join(',')).sort().join(';');
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          results.push({ pair: pairCode, melds: acc.slice() });
        }
        return;
      }

      let first = null;
      for (const c of T.STANDARD_CODES) {
        if (counts[c] > 0) {
          first = c;
          break;
        }
      }
      if (!first) return;

      // Branch 1: Triplet
      if (counts[first] >= 3) {
        counts[first] -= 3;
        acc.push({ type: 'tri', tiles: [first, first, first], concealed: true });
        searchMelds(remaining - 1, acc, pairCode);
        acc.pop();
        counts[first] += 3;
      }

      // Branch 2: Sequence
      if (T.isSuit(first)) {
        const c2 = nextCode(first, 1);
        const c3 = nextCode(first, 2);
        if (c2 && c3 && counts[c2] > 0 && counts[c3] > 0) {
          counts[first]--;
          counts[c2]--;
          counts[c3]--;
          acc.push({ type: 'seq', tiles: [first, c2, c3], concealed: true });
          searchMelds(remaining - 1, acc, pairCode);
          acc.pop();
          counts[first]++;
          counts[c2]++;
          counts[c3]++;
        }
      }
    }

    for (const c of T.STANDARD_CODES) {
      if ((counts[c] || 0) >= 2) {
        counts[c] -= 2;
        searchMelds(meldsNeeded, [], c);
        counts[c] += 2;
      }
    }

    return results;
  }

  // ==================== Special Hands ====================
  /**
   * 嚦咕嚦咕 (Liku Liku):
   * Must be concealed (0 open melds), 17 tiles total:
   * 7 distinct pairs + 1 distinct triplet (8 distinct tile codes, counts: seven 2s and one 3).
   */
  function isLikuLiku(concealedCodes, openMelds) {
    if (openMelds && openMelds.length > 0) return false;
    if (concealedCodes.length !== 17) return false;
    const counts = buildCounts(concealedCodes);
    const vals = Object.values(counts);
    if (vals.length !== 8) return false;
    let twos = 0;
    let threes = 0;
    for (const v of vals) {
      if (v === 2) twos++;
      else if (v === 3) threes++;
      else return false;
    }
    return twos === 7 && threes === 1;
  }

  /**
   * 十六不搭 (16 Unrelated Tiles):
   * Must be concealed (0 open melds), 17 tiles total:
   * 16 distinct tile codes (one appears twice as the pair) where:
   * - All 7 honors appear at least once (so 7 distinct honors)
   * - Each suit has 3 numbers with pairwise gap >= 3 (e.g., 1-4-7, 1-5-9, 2-5-8, 3-6-9...)
   */
  function isSixteenOdds(concealedCodes, openMelds) {
    if (openMelds && openMelds.length > 0) return false;
    if (concealedCodes.length !== 17) return false;
    const counts = buildCounts(concealedCodes);
    const keys = Object.keys(counts);
    if (keys.length !== 16) return false;

    let pairCount = 0;
    const suitNums = { m: [], p: [], s: [] };
    let honorCount = 0;

    for (const k of keys) {
      if (counts[k] === 2) pairCount++;
      else if (counts[k] !== 1) return false;

      if (T.isHonor(k)) {
        honorCount++;
      } else if (T.isSuit(k)) {
        suitNums[T.suitOf(k)].push(T.numOf(k));
      } else {
        return false;
      }
    }

    if (pairCount !== 1 || honorCount !== 7) return false;
    for (const s of T.SUITS) {
      const arr = suitNums[s].sort((a, b) => a - b);
      if (arr.length !== 3) return false;
      if (arr[1] - arr[0] < 3 || arr[2] - arr[1] < 3) return false;
    }
    return true;
  }

  /**
   * Unified check if 17-tile hand (concealed + openMelds) is a valid win.
   */
  function canWin(concealedCodes, openMelds, rules) {
    const openCount = openMelds ? openMelds.length : 0;
    const meldsNeeded = 5 - openCount;
    if (isStandardWin(concealedCodes, meldsNeeded)) return true;
    if ((!rules || rules.enableLiku) && isLikuLiku(concealedCodes, openMelds)) return true;
    if ((!rules || rules.enable16Odd) && isSixteenOdds(concealedCodes, openMelds)) return true;
    return false;
  }

  /**
   * Find all tile codes (out of 34 standard codes) that complete a 16-tile hand (concealed + openMelds).
   */
  function getWaitingTiles(concealed16, openMelds, rules) {
    const waits = [];
    const counts = buildCounts(concealed16);
    // Also count tiles used in open melds so we don't wait on a 5th copy
    const used = Object.assign({}, counts);
    for (const m of (openMelds || [])) {
      for (const c of m.tiles) {
        used[c] = (used[c] || 0) + 1;
      }
    }

    for (const candidate of T.STANDARD_CODES) {
      if ((used[candidate] || 0) >= 4) continue;
      concealed16.push(candidate);
      const ok = canWin(concealed16, openMelds, rules);
      concealed16.pop();
      if (ok) waits.push(candidate);
    }
    return waits;
  }

  /**
   * Given a 17-tile hand (after draw, before discard), return map:
   *   discardCode -> waitingCodes[]
   * Useful for 叮牌 detection & player Tenpai hints!
   */
  function getDiscardTenpaiMap(concealed17, openMelds, rules) {
    const map = {};
    const tried = new Set();
    for (let i = 0; i < concealed17.length; i++) {
      const dc = concealed17[i];
      if (tried.has(dc)) continue;
      tried.add(dc);
      const sub = concealed17.slice(0, i).concat(concealed17.slice(i + 1));
      const waits = getWaitingTiles(sub, openMelds, rules);
      if (waits.length > 0) {
        map[dc] = waits;
      }
    }
    return map;
  }

  // ==================== Fan Calculation Engine ====================
  /**
   * Check whether a winning tile fits a 獨聽 (single wait) shape in a decomposition:
   *  - 單釣 (Single pair wait: winTile === pair)
   *  - 嵌張 (Middle wait: winTile is middle of a concealed sequence)
   *  - 偏章 (Edge wait: 12 waiting 3, or 89 waiting 7)
   */
  function hasSingleWaitShape(decomp, winTile) {
    if (decomp.pair === winTile) return true;
    for (const m of decomp.melds) {
      if (m.type === 'seq') {
        if (m.tiles[1] === winTile) return true; // 嵌張
        const n0 = T.numOf(m.tiles[0]);
        if (n0 === 1 && m.tiles[2] === winTile) return true; // 12 聽 3
        if (n0 === 7 && m.tiles[0] === winTile) return true; // 89 聽 7
      }
    }
    return false;
  }

  /**
   * Score flowers and return { items, hasNoFlower }.
   */
  function scoreFlowers(flowers, seatWind) {
    const items = [];
    if (!flowers || flowers.length === 0) {
      return { items, hasNoFlower: true };
    }
    const set = new Set(flowers);
    const hasSeasons = ['f1', 'f2', 'f3', 'f4'].every(f => set.has(f));
    const hasPlants = ['f5', 'f6', 'f7', 'f8'].every(f => set.has(f));

    if (hasSeasons) items.push({ name: '一台花（春夏秋冬）', fan: 10 });
    if (hasPlants) items.push({ name: '一台花（梅蘭菊竹）', fan: 10 });

    let goodCount = 0;
    let badCount = 0;
    for (const f of flowers) {
      const info = T.FLOWER_INFO[f];
      if (!info) continue;
      if (info.group === 'season' && hasSeasons) continue;
      if (info.group === 'plant' && hasPlants) continue;
      if (info.seat === seatWind) goodCount++;
      else badCount++;
    }

    if (goodCount > 0) {
      items.push({ name: goodCount > 1 ? `正花 ×${goodCount}` : '正花', fan: goodCount * 2 });
    }
    if (badCount > 0) {
      items.push({ name: badCount > 1 ? `爛花 ×${badCount}` : '爛花', fan: badCount * 1 });
    }
    return { items, hasNoFlower: false };
  }

  /**
   * Score contextual/situational fans shared across all winning patterns.
   */
  function scoreContextFans(ctx, rules, isMenQing) {
    const items = [];
    // Base fan
    const base = rules.baseFan ?? 5;
    if (base > 0) items.push({ name: '底數', fan: base });

    // Dealer & streak (applies whenever dealer is involved: either dealer wins or dealer pays)
    if (ctx.dealerExtra) {
      const streak = ctx.dealerStreak || 0;
      const dFan = 1 + streak * 2;
      items.push({
        name: streak > 0 ? `莊連${streak}` : '莊家',
        fan: dFan
      });
    }

    // 門前清 / 自摸 / 不求人
    if (isMenQing && ctx.isSelfDraw) {
      items.push({ name: '不求人（門清自摸）', fan: 5 });
    } else if (isMenQing && !ctx.isSelfDraw) {
      items.push({ name: '門前清', fan: 3 });
    } else if (!isMenQing && ctx.isSelfDraw) {
      items.push({ name: '自摸', fan: 1 });
    }

    // 叮牌 / 一發
    if (ctx.isDing) {
      items.push({ name: '叮牌', fan: 5 });
      if (ctx.isIppatsu) {
        items.push({ name: '即食（一發）', fan: 5 });
      }
    }

    // Special timing
    if (ctx.isHeavenly) items.push({ name: '天胡', fan: 100 });
    else if (ctx.isEarthly) items.push({ name: '地胡', fan: 80 });
    else if (ctx.isHumanly) items.push({ name: '人胡', fan: 60 });

    if (ctx.isLastTile) {
      items.push({ name: ctx.isSelfDraw ? '海底撈月' : '河底撈魚', fan: ctx.isSelfDraw ? 10 : 5 });
    }
    if (ctx.isKongWin) items.push({ name: '槓上自摸', fan: 5 });
    if (ctx.isRobKong) items.push({ name: '搶槓', fan: 5 });
    if (ctx.isFlowerDrawWin) items.push({ name: '花上食糊', fan: 1 });

    return items;
  }

  /**
   * Evaluate a single standard decomposition (5 melds + 1 pair).
   */
  function evaluateStandardDecomp(decomp, openMelds, allTiles, ctx, rules, waitCount) {
    const items = [];
    const flowers = ctx.flowers || [];
    const seatWind = ctx.seatWind ?? 0;   // 0..3
    const roundWind = ctx.roundWind ?? 0; // 0..3

    // Determine 門前清 (no exposed melds except concealed kongs)
    const exposedNonAnkan = (openMelds || []).filter(m => m.type !== 'ankan');
    const isMenQing = exposedNonAnkan.length === 0;

    // Combine all 5 melds: concealed melds from decomp + openMelds
    // Mark a concealed triplet completed by ron (出銃) as NOT a concealed triplet (for 暗刻)
    let ronUsedOnTriplet = false;
    const allMelds = [];
    for (const m of decomp.melds) {
      let isConcealedTriplet = m.type === 'tri';
      if (isConcealedTriplet && !ctx.isSelfDraw && !ronUsedOnTriplet && m.tiles[0] === ctx.winTile) {
        // Check if winTile could have completed a sequence or pair instead — here in THIS decomp,
        // if winTile is only in this triplet (not pair or another seq), it was completed by discard.
        // To be fair, we treat the first matching triplet as open on ron unless pair/seq also has it.
        const alsoInPairOrSeq = decomp.pair === ctx.winTile ||
          decomp.melds.some(om => om.type === 'seq' && om.tiles.includes(ctx.winTile));
        if (!alsoInPairOrSeq) {
          isConcealedTriplet = false;
          ronUsedOnTriplet = true;
        }
      }
      allMelds.push({
        type: m.type,
        tiles: m.tiles,
        concealed: m.type === 'tri' ? isConcealedTriplet : true
      });
    }
    for (const om of (openMelds || [])) {
      allMelds.push({
        type: om.type, // 'chi', 'pong', 'kong', 'ankan'
        tiles: om.tiles,
        concealed: om.type === 'ankan'
      });
    }

    // 1. Context fans
    items.push(...scoreContextFans(ctx, rules, isMenQing));

    // 2. Analyze suits, honors, terminals, melds
    const suitPresent = { m: false, p: false, s: false };
    let hasWind = false;
    let hasDragon = false;
    let hasHonor = false;
    let allTerminalsOrHonors = true;
    let allSimple = true;

    for (const c of allTiles) {
      if (T.isSuit(c)) {
        suitPresent[T.suitOf(c)] = true;
        if (!T.isTerminal(c)) allTerminalsOrHonors = false;
        if (T.isTerminal(c)) allSimple = false;
      } else if (T.isHonor(c)) {
        hasHonor = true;
        allSimple = false;
        if (T.isWind(c)) hasWind = true;
        if (T.isDragon(c)) hasDragon = true;
      }
    }
    const suitCount = (suitPresent.m ? 1 : 0) + (suitPresent.p ? 1 : 0) + (suitPresent.s ? 1 : 0);

    // Count meld categories
    const seqMelds = allMelds.filter(m => m.type === 'seq' || m.type === 'chi');
    const triOrKongMelds = allMelds.filter(m => m.type === 'tri' || m.type === 'pong' || m.type === 'kong' || m.type === 'ankan');
    const kongMelds = allMelds.filter(m => m.type === 'kong' || m.type === 'ankan');
    const mingKongCount = allMelds.filter(m => m.type === 'kong').length;
    const anKongCount = allMelds.filter(m => m.type === 'ankan').length;
    const concealedTripletCount = allMelds.filter(m =>
      (m.type === 'tri' && m.concealed) || m.type === 'ankan'
    ).length;

    // 3. Flowers & 無字 / 無花 / 平胡 / 無字花大平胡
    const flResult = scoreFlowers(flowers, seatWind);
    items.push(...flResult.items);

    const isNoHonor = !hasHonor;
    const isNoFlower = flResult.hasNoFlower;

    const pairIsValuedHonor = T.isDragon(decomp.pair) ||
      decomp.pair === ('z' + (seatWind + 1)) ||
      decomp.pair === ('z' + (roundWind + 1));
    const isPingHu = seqMelds.length === 5 && !pairIsValuedHonor;

    if (isPingHu && isNoHonor && isNoFlower) {
      items.push({ name: '無字花大平胡', fan: 15 });
    } else {
      if (isNoHonor && isNoFlower) {
        items.push({ name: '無字花', fan: 5 });
      } else {
        if (isNoHonor) items.push({ name: '無字', fan: 2 });
        if (isNoFlower) items.push({ name: '無花', fan: 2 });
      }
      if (isPingHu) {
        items.push({ name: '平胡', fan: 5 });
      }
    }

    // 4. Waiting shape (獨獨 / 假獨) & 將眼
    if (waitCount === 1 && hasSingleWaitShape(decomp, ctx.winTile)) {
      items.push({ name: '獨獨（真獨）', fan: 2 });
    } else if (waitCount > 1 && hasSingleWaitShape(decomp, ctx.winTile)) {
      items.push({ name: '假獨', fan: 1 });
    }

    if (T.is258(decomp.pair)) {
      items.push({ name: '將眼', fan: 1 });
    }

    // 5. 全求人 / 半求人
    if (exposedNonAnkan.length === 5) {
      if (!ctx.isSelfDraw) items.push({ name: '全求人', fan: 15 });
      else items.push({ name: '半求人', fan: 8 });
    }

    // 6. Kongs & 十八羅漢
    if (kongMelds.length === 4) {
      items.push({ name: '十八羅漢', fan: 80 });
    } else {
      if (mingKongCount > 0) items.push({ name: mingKongCount > 1 ? `明槓 ×${mingKongCount}` : '明槓', fan: mingKongCount * 2 });
      if (anKongCount > 0) items.push({ name: anKongCount > 1 ? `暗槓 ×${anKongCount}` : '暗槓', fan: anKongCount * 3 });
    }

    // 7. Dragons & Winds (三元 / 四喜 / 番子)
    const triCodes = triOrKongMelds.map(m => m.tiles[0]);
    const dragonTriCount = ['z5', 'z6', 'z7'].filter(d => triCodes.includes(d)).length;
    const dragonPair = T.isDragon(decomp.pair);
    const windTriCount = ['z1', 'z2', 'z3', 'z4'].filter(w => triCodes.includes(w)).length;
    const windPair = T.isWind(decomp.pair);

    let bigDragon = false;
    let bigWind = false;
    if (dragonTriCount === 3) {
      items.push({ name: '大三元', fan: 40 });
      bigDragon = true;
    } else if (dragonTriCount === 2 && dragonPair) {
      items.push({ name: '小三元', fan: 20 });
      bigDragon = true;
    }

    if (windTriCount === 4) {
      items.push({ name: '大四喜', fan: 80 });
      bigWind = true;
    } else if (windTriCount === 3 && windPair) {
      items.push({ name: '小四喜', fan: 60 });
      bigWind = true;
    }

    if (!bigDragon) {
      for (const d of ['z5', 'z6', 'z7']) {
        if (triCodes.includes(d)) {
          items.push({ name: `三元牌（${T.HONOR_NAMES[d]}）`, fan: 2 });
        }
      }
    }
    if (!bigWind) {
      const seatCode = 'z' + (seatWind + 1);
      const roundCode = 'z' + (roundWind + 1);
      if (triCodes.includes(seatCode) && seatCode === roundCode) {
        items.push({ name: `雙風（${T.HONOR_NAMES[seatCode]}）`, fan: 4 });
      } else {
        if (triCodes.includes(roundCode)) items.push({ name: `圈風（${T.HONOR_NAMES[roundCode]}）`, fan: 2 });
        if (triCodes.includes(seatCode)) items.push({ name: `門風（${T.HONOR_NAMES[seatCode]}）`, fan: 2 });
      }
    }

    // 8. All Triplets / Concealed Triplets / 坎坎胡 / 老頭 / 帶么 / 斷么
    const isAllTriplets = triOrKongMelds.length === 5;
    const isKanKanHu = isMenQing && concealedTripletCount === 5 && ctx.isSelfDraw;
    const isQingLaoTou = allTerminalsOrHonors && !hasHonor;
    const isHunLaoTou = allTerminalsOrHonors && hasHonor && suitCount > 0;
    const isZiYiSe = hasHonor && suitCount === 0;

    if (isKanKanHu) {
      items.push({ name: '坎坎胡', fan: 100 });
    } else {
      if (isQingLaoTou) {
        items.push({ name: '清老頭', fan: 100 });
      } else if (isAllTriplets) {
        items.push({ name: '對對糊', fan: 30 });
      }

      if (concealedTripletCount === 5) items.push({ name: '五暗刻', fan: 60 });
      else if (concealedTripletCount === 4) items.push({ name: '四暗刻', fan: 30 });
      else if (concealedTripletCount === 3) items.push({ name: '三暗刻', fan: 10 });
      else if (concealedTripletCount === 2) items.push({ name: '二暗刻', fan: 3 });
    }

    if (isHunLaoTou) {
      items.push({ name: '混老頭', fan: 50 });
    } else if (!isQingLaoTou && !isZiYiSe) {
      // Check 全帶么 / 混帶么
      const everyHasTermOrHonor = allMelds.every(m => m.tiles.some(T.isTerminalOrHonor)) &&
        T.isTerminalOrHonor(decomp.pair);
      if (everyHasTermOrHonor) {
        if (!hasHonor) items.push({ name: '全帶么', fan: 30 });
        else items.push({ name: '混帶么', fan: 15 });
      } else if (allSimple) {
        items.push({ name: '斷么九', fan: 5 });
      }
    }

    // 9. Suit structure (字一色 / 清一色 / 混一色 / 五門齊 / 缺一門)
    if (isZiYiSe) {
      items.push({ name: '字一色', fan: 100 });
    } else if (suitCount === 1 && !hasHonor) {
      items.push({ name: '清一色', fan: 80 });
    } else if (suitCount === 1 && hasHonor) {
      items.push({ name: '混一色', fan: 30 });
    } else {
      if (suitCount === 3 && hasWind && hasDragon) {
        items.push({ name: '五門齊', fan: 10 });
      } else if (suitCount === 2) {
        items.push({ name: '缺一門', fan: 5 });
      }
    }

    // 10. Sequence & Triplet Patterns (一般高 / 三般高 / 四般高 / 三相逢 / 清龍 / 雜龍 / 老少 / 三兄弟 / 四歸一)
    // Count identical sequences by first tile (e.g. 'm2' means 234萬)
    const seqCounts = {};
    const seqConcealed = {};
    for (const m of seqMelds) {
      const k = m.tiles[0];
      seqCounts[k] = (seqCounts[k] || 0) + 1;
      if (m.concealed) seqConcealed[k] = (seqConcealed[k] || 0) + 1;
    }

    let pairSeqCount = 0;
    for (const k of Object.keys(seqCounts)) {
      if (seqCounts[k] === 4) items.push({ name: '四般高', fan: 40 });
      else if (seqCounts[k] === 3) items.push({ name: '三般高', fan: 15 });
      else if (seqCounts[k] === 2) pairSeqCount++;
    }
    if (pairSeqCount === 2) items.push({ name: '兩般高', fan: 10 });
    else if (pairSeqCount === 1) items.push({ name: '一般高', fan: 3 });

    // 三相逢 (same start number across m, p, s)
    for (let n = 1; n <= 7; n++) {
      const km = 'm' + n, kp = 'p' + n, ks = 's' + n;
      if (seqCounts[km] && seqCounts[kp] && seqCounts[ks]) {
        const allC = (seqConcealed[km] || 0) > 0 && (seqConcealed[kp] || 0) > 0 && (seqConcealed[ks] || 0) > 0;
        items.push({ name: allC ? '暗三相逢' : '明三相逢', fan: allC ? 15 : 10 });
      }
    }

    // 清龍 (123 + 456 + 789 of same suit)
    const pureDragonSuits = new Set();
    for (const s of T.SUITS) {
      const k1 = s + '1', k4 = s + '4', k7 = s + '7';
      if (seqCounts[k1] && seqCounts[k4] && seqCounts[k7]) {
        pureDragonSuits.add(s);
        const allC = (seqConcealed[k1] || 0) > 0 && (seqConcealed[k4] || 0) > 0 && (seqConcealed[k7] || 0) > 0;
        items.push({ name: allC ? '暗清龍（一條龍）' : '明清龍（一條龍）', fan: allC ? 20 : 10 });
      }
    }

    // 雜龍 (123 + 456 + 789 across 3 distinct suits)
    if (pureDragonSuits.size === 0) {
      const perms = [
        ['m', 'p', 's'], ['m', 's', 'p'],
        ['p', 'm', 's'], ['p', 's', 'm'],
        ['s', 'm', 'p'], ['s', 'p', 'm']
      ];
      for (const [s1, s4, s7] of perms) {
        const k1 = s1 + '1', k4 = s4 + '4', k7 = s7 + '7';
        if (seqCounts[k1] && seqCounts[k4] && seqCounts[k7]) {
          const allC = (seqConcealed[k1] || 0) > 0 && (seqConcealed[k4] || 0) > 0 && (seqConcealed[k7] || 0) > 0;
          items.push({ name: allC ? '暗雜龍' : '明雜龍', fan: allC ? 12 : 8 });
          break;
        }
      }
    }

    // 老少 (123 + 789 in same suit, if not 清龍)
    for (const s of T.SUITS) {
      if (pureDragonSuits.has(s)) continue;
      if (seqCounts[s + '1'] && seqCounts[s + '7']) {
        items.push({ name: '老少', fan: 3 });
      }
    }

    // 三兄弟 (三同刻: same number triplet in m, p, s)
    for (let n = 1; n <= 9; n++) {
      if (triCodes.includes('m' + n) && triCodes.includes('p' + n) && triCodes.includes('s' + n)) {
        items.push({ name: '三兄弟（三同刻）', fan: 15 });
      }
    }

    // 四歸一 / 四歸二 (4 copies of a tile used WITHOUT being a Kong)
    const kongCodes = new Set(kongMelds.map(m => m.tiles[0]));
    const tileCountsAll = buildCounts(allTiles);
    for (const code of Object.keys(tileCountsAll)) {
      if (tileCountsAll[code] === 4 && !kongCodes.has(code)) {
        // Count how many distinct groups (melds + pair) contain this code
        let groupsWithCode = 0;
        let concealedGroups = true;
        if (decomp.pair === code) groupsWithCode++;
        for (const m of allMelds) {
          if (m.tiles.includes(code)) {
            groupsWithCode++;
            if (!m.concealed) concealedGroups = false;
          }
        }
        if (groupsWithCode >= 3) {
          items.push({ name: '四歸二', fan: 10 });
        } else {
          items.push({ name: concealedGroups ? '暗四歸一' : '明四歸一', fan: concealedGroups ? 10 : 5 });
        }
      }
    }

    let totalFan = items.reduce((s, x) => s + x.fan, 0);
    if (rules.maxFanCap && rules.maxFanCap > 0 && totalFan > rules.maxFanCap) {
      totalFan = rules.maxFanCap;
    }

    return {
      pattern: 'standard',
      decomp,
      items,
      totalFan
    };
  }

  /**
   * Evaluate Special Hand: 嚦咕嚦咕 or 十六不搭
   */
  function evaluateSpecialHand(type, allTiles, ctx, rules) {
    const items = [];
    const flowers = ctx.flowers || [];
    const seatWind = ctx.seatWind ?? 0;

    items.push(...scoreContextFans(ctx, rules, true));

    if (type === 'liku') {
      items.push({ name: '嚦咕嚦咕', fan: 40 });
    } else if (type === 'sixteen') {
      items.push({ name: '十六不搭', fan: 40 });
    }

    // Flowers
    const flResult = scoreFlowers(flowers, seatWind);
    items.push(...flResult.items);

    const suitPresent = { m: false, p: false, s: false };
    let hasHonor = false;
    let hasWind = false;
    let hasDragon = false;
    for (const c of allTiles) {
      if (T.isSuit(c)) suitPresent[T.suitOf(c)] = true;
      else if (T.isHonor(c)) {
        hasHonor = true;
        if (T.isWind(c)) hasWind = true;
        if (T.isDragon(c)) hasDragon = true;
      }
    }
    const suitCount = (suitPresent.m ? 1 : 0) + (suitPresent.p ? 1 : 0) + (suitPresent.s ? 1 : 0);

    if (!hasHonor && flResult.hasNoFlower) {
      items.push({ name: '無字花', fan: 5 });
    } else {
      if (!hasHonor) items.push({ name: '無字', fan: 2 });
      if (flResult.hasNoFlower) items.push({ name: '無花', fan: 2 });
    }

    if (type === 'liku') {
      if (hasHonor && suitCount === 0) items.push({ name: '字一色', fan: 100 });
      else if (suitCount === 1 && !hasHonor) items.push({ name: '清一色', fan: 80 });
      else if (suitCount === 1 && hasHonor) items.push({ name: '混一色', fan: 30 });
      else if (suitCount === 3 && hasWind && hasDragon) items.push({ name: '五門齊', fan: 10 });
      else if (suitCount === 2) items.push({ name: '缺一門', fan: 5 });
    }

    let totalFan = items.reduce((s, x) => s + x.fan, 0);
    if (rules.maxFanCap && rules.maxFanCap > 0 && totalFan > rules.maxFanCap) {
      totalFan = rules.maxFanCap;
    }

    return {
      pattern: type,
      decomp: null,
      items,
      totalFan
    };
  }

  /**
   * Evaluate Flower Win (八仙過海 / 七搶一)
   */
  function evaluateFlowerWin(flowerWinType, ctx, rules) {
    const items = [];
    const base = rules.baseFan ?? 5;
    if (base > 0) items.push({ name: '底數', fan: base });
    if (ctx.dealerExtra) {
      const streak = ctx.dealerStreak || 0;
      items.push({ name: streak > 0 ? `莊連${streak}` : '莊家', fan: 1 + streak * 2 });
    }
    if (flowerWinType === 'eight_flowers') {
      items.push({ name: '八仙過海（八隻花）', fan: 40 });
    } else {
      items.push({ name: '七搶一（花糊）', fan: 30 });
    }
    let totalFan = items.reduce((s, x) => s + x.fan, 0);
    if (rules.maxFanCap && rules.maxFanCap > 0 && totalFan > rules.maxFanCap) {
      totalFan = rules.maxFanCap;
    }
    return { pattern: flowerWinType, decomp: null, items, totalFan };
  }

  /**
   * Main Entry: Evaluate a winning hand and return the highest-scoring breakdown.
   *
   * @param {string[]} concealedCodes - 17 - 3*openMelds.length tile codes (INCLUDES winTile)
   * @param {Array} openMelds - [{ type: 'chi'|'pong'|'kong'|'ankan', tiles: string[] }]
   * @param {Object} ctx - { winTile, isSelfDraw, flowers, seatWind, roundWind, dealerExtra, dealerStreak, isDing, isIppatsu, isLastTile, isKongWin, isRobKong, isFlowerDrawWin, isHeavenly, isEarthly, isHumanly }
   * @param {Object} rules - HKMJ.Rules settings
   */
  function evaluateWin(concealedCodes, openMelds, ctx, rules) {
    const open = openMelds || [];
    const r = rules || HKMJ.Rules.DEFAULT_RULES;
    const allTiles = concealedCodes.slice();
    for (const m of open) {
      // For Kongs, include all 4 tiles so 四歸一 / counts work properly
      allTiles.push(...m.tiles);
    }

    // Compute number of waiting tiles before winTile arrived (for 獨獨 vs 假獨)
    const idx = concealedCodes.indexOf(ctx.winTile);
    let waitCount = 1;
    if (idx !== -1) {
      const before16 = concealedCodes.slice(0, idx).concat(concealedCodes.slice(idx + 1));
      waitCount = getWaitingTiles(before16, open, r).length || 1;
    }

    let best = null;

    // 1. Standard decompositions
    const meldsNeeded = 5 - open.length;
    const decomps = findAllDecompositions(concealedCodes, meldsNeeded);
    for (const d of decomps) {
      const res = evaluateStandardDecomp(d, open, allTiles, ctx, r, waitCount);
      if (!best || res.totalFan > best.totalFan) {
        best = res;
      }
    }

    // 2. 嚦咕嚦咕
    if (r.enableLiku && isLikuLiku(concealedCodes, open)) {
      const res = evaluateSpecialHand('liku', allTiles, ctx, r);
      if (!best || res.totalFan > best.totalFan) {
        best = res;
      }
    }

    // 3. 十六不搭
    if (r.enable16Odd && isSixteenOdds(concealedCodes, open)) {
      const res = evaluateSpecialHand('sixteen', allTiles, ctx, r);
      if (!best || res.totalFan > best.totalFan) {
        best = res;
      }
    }

    return best;
  }

  HKMJ.Evaluator = {
    isStandardWin,
    isLikuLiku,
    isSixteenOdds,
    canWin,
    getWaitingTiles,
    getDiscardTenpaiMap,
    findAllDecompositions,
    evaluateWin,
    evaluateFlowerWin
  };
})(typeof window !== 'undefined' ? window : global);
