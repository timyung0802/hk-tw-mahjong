/**
 * js/game.js
 * Complete 16-tile Hong Kong Taiwanese Mahjong State Machine.
 * Supports:
 *  - Single-player offline mode (1 human + 3 AI)
 *  - Real-time online multiplayer (1 to 4 humans + automatic AI backfill)
 *  - Both Browser execution AND Node.js headless authoritative server execution!
 *
 * Handles dealing, sequential flower replacement (補花「請」), turns,
 * multi-human claim priority queue (食糊 > 碰/槓 > 上), 過水, 叮牌,
 * 搶槓, 花糊, 流局, dealer streaks (連莊), masked anti-cheat snapshots,
 * and 拉莊/踢半 ledger integration.
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});
  const T = HKMJ.Tiles;
  const E = HKMJ.Evaluator;
  const R = HKMJ.Rules;
  const AI = HKMJ.AI;

  const NOOP_SOUND = {
    playDiscard() {},
    playDraw() {},
    playSelect() {},
    playCall() {},
    playFlower() {},
    playDing() {},
    playWin() {},
    playShuffle() {},
    speak() {}
  };

  const DEFAULT_PROFILES = [
    { name: '你（雀神）', avatar: '🀄', pitch: 1.0 },
    { name: '旺角阿強',   avatar: '😎', pitch: 0.92 },
    { name: '雀聖發哥',   avatar: '👴', pitch: 0.85 },
    { name: '十三姨',     avatar: '👩', pitch: 1.18 }
  ];

  // Dead wall reserve: 16 tiles (8 stacks) remain untouched -> 流局
  const DEAD_WALL_COUNT = 16;

  class MahjongGame {
    constructor(opts) {
      this.headless = !!(opts && opts.headless);
      this.sound = (!this.headless && HKMJ.Sound) ? HKMJ.Sound : NOOP_SOUND;
      this.rules = (opts && opts.rules) ? Object.assign({}, R.DEFAULT_RULES, opts.rules) : R.loadRules();
      this.ledger = new R.LaTiLedger();
      this.listeners = {};

      this.roundWind = 0;       // 0..3 (東/南/西/北圈)
      this.dealerSeat = 0;      // 0..3
      this.dealerStreak = 0;    // 連莊次數
      this.roundNumber = 1;

      this.players = DEFAULT_PROFILES.map((p, idx) => ({
        seat: idx,
        isHuman: idx === 0,
        name: p.name,
        avatar: p.avatar,
        pitch: p.pitch,
        score: this.rules.startingScore,
        seatWind: idx,
        hand: [],         // Tile objects { id, code }
        melds: [],        // { type: 'chi'|'pong'|'kong'|'ankan', tiles: string[], fromSeat }
        flowers: [],      // string[]
        discards: [],     // { id, code, isDingDiscard }
        isDing: false,
        dingTurnCount: 0,
        passedRon: false,
        turnsTaken: 0
      }));

      this.wall = [];
      this.phase = 'idle'; // 'idle'|'dealing'|'flowers'|'turn_human'|'turn_ai'|'claim_human'|'round_over'
      this.currentTurn = 0;
      this.lastDiscard = null;
      this.lastDrawnTileIds = [null, null, null, null];
      this.lastDrawnTileId = null; // convenience mirror for seat 0 (single-player compat)

      this.pendingSelfBySeat = {};   // { [seat]: { canZimo, selfKongs, tenpaiMap, canDing } }
      this.pendingHumanSelf = null;  // compat mirror for seat 0
      this.pendingClaims = null;     // { discardSeat, code, isRobKong, allOptions, waitingSeats: Set, decisions: {} }
      this.pendingHumanClaim = null; // compat mirror for seat 0
      this.pendingDingMode = false;  // local UI flag for single-player
      this.turnFlags = {};
      this.totalDiscards = 0;
      this.timers = [];
      this.lastRoundOver = null;
    }

    on(event, fn) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(fn);
    }

    emit(event, payload) {
      const fns = this.listeners[event] || [];
      for (const fn of fns) fn(payload);
    }

    clearTimers() {
      for (const id of this.timers) clearTimeout(id);
      this.timers = [];
    }

    schedule(fn, ms) {
      const speedMult = this.rules.aiSpeed === 'fast' ? 0.55 : (this.rules.aiSpeed === 'slow' ? 1.45 : 1.0);
      const id = setTimeout(() => {
        this.timers = this.timers.filter(t => t !== id);
        fn();
      }, Math.max(40, Math.round(ms * speedMult)));
      this.timers.push(id);
    }

    /**
     * Configure seats for single-player or 1-4 player multiplayer.
     * seatConfigs: [{ isHuman, name, avatar }, ...] (length 4)
     */
    configureSeats(seatConfigs) {
      for (let i = 0; i < 4; i++) {
        const cfg = seatConfigs[i] || {};
        const def = DEFAULT_PROFILES[i];
        this.players[i].isHuman = cfg.isHuman !== undefined ? !!cfg.isHuman : (i === 0);
        this.players[i].name = cfg.name || def.name;
        this.players[i].avatar = cfg.avatar || def.avatar;
      }
    }

    getPlayableWallCount() {
      return Math.max(0, this.wall.length - DEAD_WALL_COUNT);
    }

    getVisibleCounts(viewerSeat) {
      const counts = {};
      const add = c => { counts[c] = (counts[c] || 0) + 1; };
      for (const p of this.players) {
        for (const d of p.discards) add(d.code);
        for (const m of p.melds) {
          if (m.type === 'ankan' && p.seat !== viewerSeat) continue;
          for (const c of m.tiles) add(c);
        }
        if (p.seat === viewerSeat) {
          for (const t of p.hand) add(t.code);
        }
      }
      return counts;
    }

    _syncCompatMirrors() {
      this.lastDrawnTileId = this.lastDrawnTileIds[0];
      this.pendingHumanSelf = this.pendingSelfBySeat[0] || null;
      if (this.pendingClaims && this.pendingClaims.waitingSeats.has(0)) {
        this.pendingHumanClaim = {
          discardSeat: this.pendingClaims.discardSeat,
          code: this.pendingClaims.code,
          isRobKong: this.pendingClaims.isRobKong,
          options: this.pendingClaims.allOptions[0]
        };
      } else {
        this.pendingHumanClaim = null;
      }
    }

    _emitState() {
      this._syncCompatMirrors();
      this.emit('state', this);
    }

    /**
     * Build a clean, anti-cheat masked state snapshot specifically for `viewerSeat`.
     * Other players' concealed hands are stripped down to `handCount` only!
     */
    getMaskedSnapshot(viewerSeat) {
      this._syncCompatMirrors();
      const claimForViewer = (this.pendingClaims && this.pendingClaims.waitingSeats.has(viewerSeat))
        ? {
            discardSeat: this.pendingClaims.discardSeat,
            code: this.pendingClaims.code,
            isRobKong: this.pendingClaims.isRobKong,
            options: this.pendingClaims.allOptions[viewerSeat]
          }
        : null;

      return {
        viewerSeat,
        phase: this.phase,
        roundWind: this.roundWind,
        dealerSeat: this.dealerSeat,
        dealerStreak: this.dealerStreak,
        roundNumber: this.roundNumber,
        wallRemain: this.getPlayableWallCount(),
        currentTurn: this.currentTurn,
        lastDiscard: this.lastDiscard ? { seat: this.lastDiscard.seat, code: this.lastDiscard.code } : null,
        lastDrawnTileId: this.lastDrawnTileIds[viewerSeat] || null,
        pendingSelf: this.pendingSelfBySeat[viewerSeat] || null,
        pendingClaim: claimForViewer,
        rules: Object.assign({}, this.rules),
        ledgerDebts: this.ledger.getAllActiveDebts(),
        players: this.players.map(p => ({
          seat: p.seat,
          isHuman: p.isHuman,
          name: p.name,
          avatar: p.avatar,
          score: p.score,
          seatWind: p.seatWind,
          hand: p.seat === viewerSeat ? p.hand.slice() : [],
          handCount: p.hand.length,
          melds: p.melds.map(m => ({
            type: m.type,
            tiles: (m.type === 'ankan' && p.seat !== viewerSeat)
              ? ['back', 'back', 'back', 'back']
              : m.tiles.slice(),
            fromSeat: m.fromSeat
          })),
          flowers: p.flowers.slice(),
          discards: p.discards.slice(),
          isDing: p.isDing
        }))
      };
    }

    startNewMatch() {
      this.clearTimers();
      this.ledger.reset();
      this.roundWind = 0;
      this.dealerSeat = 0;
      this.dealerStreak = 0;
      this.roundNumber = 1;
      for (const p of this.players) {
        p.score = this.rules.startingScore;
      }
      this.startRound();
    }

    startRound() {
      this.clearTimers();
      this.sound.playShuffle();

      this.wall = T.shuffleDeck(T.createFullDeck());
      this.lastDiscard = null;
      this.lastDrawnTileIds = [null, null, null, null];
      this.pendingSelfBySeat = {};
      this.pendingClaims = null;
      this.pendingDingMode = false;
      this.turnFlags = {};
      this.totalDiscards = 0;
      this.lastRoundOver = null;
      this.phase = 'dealing';

      for (let i = 0; i < 4; i++) {
        const p = this.players[i];
        p.seatWind = (i - this.dealerSeat + 4) % 4;
        p.hand = [];
        p.melds = [];
        p.flowers = [];
        p.discards = [];
        p.isDing = false;
        p.dingTurnCount = 0;
        p.passedRon = false;
        p.turnsTaken = 0;
      }

      // Deal 16 tiles each + 17th for dealer
      for (let round = 0; round < 4; round++) {
        for (let offset = 0; offset < 4; offset++) {
          const seat = (this.dealerSeat + offset) % 4;
          for (let k = 0; k < 4; k++) {
            this.players[seat].hand.push(this.wall.shift());
          }
        }
      }
      const openTile = this.wall.shift();
      this.players[this.dealerSeat].hand.push(openTile);
      this.lastDrawnTileIds[this.dealerSeat] = openTile.id;

      for (const p of this.players) {
        p.hand.sort(T.compareTiles);
      }

      this.currentTurn = this.dealerSeat;
      this._emitState();
      this.emit('toast', `${T.WIND_NAMES[this.roundWind]}風圈 · ${this.players[this.dealerSeat].name} 做莊${this.dealerStreak > 0 ? `（連${this.dealerStreak}）` : ''}`);

      this.schedule(() => this.runInitialFlowers(0), 550);
    }

    runInitialFlowers(offset) {
      if (offset >= 4) {
        if (this.checkFlowerWin(this.dealerSeat)) return;
        this.currentTurn = this.dealerSeat;
        this.turnFlags = { isOpeningDealer: true };
        this.beginPostDrawPhase(this.dealerSeat);
        return;
      }

      this.phase = 'flowers';
      const seat = (this.dealerSeat + offset) % 4;
      const p = this.players[seat];
      let replaced = 0;

      while (true) {
        const fIdx = p.hand.findIndex(t => T.isFlower(t.code));
        if (fIdx === -1) break;
        const fl = p.hand.splice(fIdx, 1)[0];
        p.flowers.push(fl.code);
        replaced++;
        const rep = this.wall.pop();
        if (rep) {
          p.hand.push(rep);
          this.lastDrawnTileIds[seat] = rep.id;
        }
      }

      if (replaced > 0) {
        p.hand.sort(T.compareTiles);
        this.sound.playFlower();
        this.emit('callout', { seat, text: `補花 ×${replaced}`, sub: '請！', kind: 'flower', voice: '補花，請' });
        this.sound.speak('補花，請', p.pitch);
        this._emitState();
        if (this.checkFlowerWin(seat)) return;
        this.schedule(() => this.runInitialFlowers(offset + 1), 650);
      } else {
        this.runInitialFlowers(offset + 1);
      }
    }

    checkFlowerWin(seat) {
      if (!this.rules.enableFlowerWin) return false;
      const p = this.players[seat];
      if (p.flowers.length === 8) {
        this.finishFlowerWin(seat, 'eight_flowers', null);
        return true;
      }
      if (p.flowers.length === 7) {
        const holder = this.players.find(o => o.seat !== seat && o.flowers.length === 1);
        if (holder) {
          this.finishFlowerWin(seat, 'seven_steal_one', holder.seat);
          return true;
        }
      }
      return false;
    }

    drawTileFor(seat, fromTail, flags) {
      if (this.getPlayableWallCount() <= 0) {
        this.finishDrawGame();
        return;
      }

      this.currentTurn = seat;
      const p = this.players[seat];
      p.passedRon = false;
      this.turnFlags = Object.assign({ fromKong: false, fromFlower: false }, flags || {});

      let tile = fromTail ? this.wall.pop() : this.wall.shift();
      let replacedFlower = false;

      while (tile && T.isFlower(tile.code)) {
        p.flowers.push(tile.code);
        replacedFlower = true;
        this.sound.playFlower();
        this.emit('callout', { seat, text: '補花', sub: T.tileName(tile.code), kind: 'flower', voice: '補花' });
        if (this.checkFlowerWin(seat)) return;
        if (this.getPlayableWallCount() <= 0) {
          this.finishDrawGame();
          return;
        }
        tile = this.wall.pop();
      }

      if (!tile) {
        this.finishDrawGame();
        return;
      }

      if (replacedFlower) this.turnFlags.fromFlower = true;

      p.hand.push(tile);
      this.lastDrawnTileIds = [null, null, null, null];
      this.lastDrawnTileIds[seat] = tile.id;
      this.sound.playDraw();
      this._emitState();

      this.beginPostDrawPhase(seat);
    }

    getSelfKongs(player) {
      if (player.isDing || this.getPlayableWallCount() <= 0) return [];
      const kongs = [];
      const counts = {};
      for (const t of player.hand) counts[t.code] = (counts[t.code] || 0) + 1;

      for (const code of Object.keys(counts)) {
        if (counts[code] === 4) {
          kongs.push({ type: 'ankan', code });
        }
      }
      for (const m of player.melds) {
        if (m.type === 'pong' && counts[m.tiles[0]] >= 1) {
          kongs.push({ type: 'addkong', code: m.tiles[0] });
        }
      }
      return kongs;
    }

    beginPostDrawPhase(seat) {
      const p = this.players[seat];
      const codes = p.hand.map(t => t.code);
      const canZimo = E.canWin(codes, p.melds, this.rules);
      const selfKongs = this.getSelfKongs(p);
      const tenpaiMap = (!p.isDing && this.rules.enableDing)
        ? E.getDiscardTenpaiMap(codes, p.melds, this.rules)
        : {};
      const canDing = !p.isDing && this.rules.enableDing && Object.keys(tenpaiMap).length > 0;

      this.pendingSelfBySeat = {};

      if (p.isHuman) {
        this.phase = 'turn_human';
        this.pendingDingMode = false;
        this.pendingSelfBySeat[seat] = { canZimo, selfKongs, tenpaiMap, canDing };
        this._emitState();

        // If this human player already declared 叮 and CANNOT 自摸, auto-discard drawn tile
        if (p.isDing && !canZimo) {
          this.emit('toast', `${p.name} 已叮牌，自動打出摸返嚟嘅牌...`);
          this.schedule(() => {
            if (this.phase !== 'turn_human' || this.currentTurn !== seat) return;
            const drawnId = this.lastDrawnTileIds[seat];
            const drawnIdx = p.hand.findIndex(t => t.id === drawnId);
            this.executeDiscard(seat, drawnIdx !== -1 ? drawnIdx : p.hand.length - 1, false);
          }, 720);
        }
      } else {
        this.phase = 'turn_ai';
        this._emitState();
        this.schedule(() => this.runAITurn(seat, canZimo, selfKongs), 550);
      }
    }

    runAITurn(seat, canZimo, selfKongs) {
      const p = this.players[seat];
      if (canZimo) {
        const winTile = p.hand[p.hand.length - 1].code;
        this.finishWin([seat], {
          isSelfDraw: true,
          winTile,
          loserSeat: null
        });
        return;
      }

      if (p.isDing) {
        this.executeDiscard(seat, p.hand.length - 1, false);
        return;
      }

      const kongChoice = AI.decideSelfKong(p, selfKongs);
      if (kongChoice) {
        this.executeSelfKong(seat, kongChoice);
        return;
      }

      const decision = AI.chooseDiscard(p, this);
      this.executeDiscard(seat, decision.tileIndex, decision.shouldDing);
    }

    executeSelfKong(seat, kongInfo) {
      const p = this.players[seat];
      const code = kongInfo.code;

      if (kongInfo.type === 'ankan') {
        let removed = 0;
        for (let i = p.hand.length - 1; i >= 0 && removed < 4; i--) {
          if (p.hand[i].code === code) {
            p.hand.splice(i, 1);
            removed++;
          }
        }
        p.melds.push({ type: 'ankan', tiles: [code, code, code, code], fromSeat: seat });
        this.sound.playCall();
        this.sound.speak('暗槓', p.pitch);
        this.emit('callout', { seat, text: '暗槓！', sub: T.tileName(code), kind: 'kong', voice: '暗槓' });
        this.pendingSelfBySeat = {};
        this._emitState();
        this.schedule(() => this.drawTileFor(seat, true, { fromKong: true }), 550);
        return;
      }

      // 加槓 (upgrading a 碰 into 明槓 -> check 搶槓!)
      const meld = p.melds.find(m => m.type === 'pong' && m.tiles[0] === code);
      const idx = p.hand.findIndex(t => t.code === code);
      if (!meld || idx === -1) return;
      p.hand.splice(idx, 1);
      meld.type = 'kong';
      meld.tiles.push(code);

      this.sound.playCall();
      this.sound.speak('槓', p.pitch);
      this.emit('callout', { seat, text: '加槓！', sub: T.tileName(code), kind: 'kong', voice: '槓' });
      this.pendingSelfBySeat = {};
      this._emitState();

      // Check 搶槓 across all 3 opponents
      const allOptions = {};
      const waitingSeats = new Set();
      const aiRobbers = [];

      for (let off = 1; off <= 3; off++) {
        const s = (seat + off) % 4;
        const op = this.players[s];
        const canRon = !op.passedRon && E.canWin(op.hand.map(t => t.code).concat([code]), op.melds, this.rules);
        allOptions[s] = { canRon, canPong: false, canKong: false, chiCombos: [] };
        if (canRon) {
          if (op.isHuman) waitingSeats.add(s);
          else aiRobbers.push(s);
        }
      }

      if (waitingSeats.size > 0) {
        this.phase = 'claim_human';
        this.pendingClaims = {
          discardSeat: seat,
          code,
          isRobKong: true,
          allOptions,
          waitingSeats,
          decisions: {}
        };
        this._emitState();
        return;
      }

      if (aiRobbers.length > 0) {
        this.schedule(() => {
          this.finishWin(aiRobbers, {
            isSelfDraw: false,
            winTile: code,
            loserSeat: seat,
            isRobKong: true
          });
        }, 500);
        return;
      }

      this.schedule(() => this.drawTileFor(seat, true, { fromKong: true }), 550);
    }

    executeDiscard(seat, tileIndex, declareDing) {
      const p = this.players[seat];
      if (tileIndex < 0 || tileIndex >= p.hand.length) return;

      const tile = p.hand.splice(tileIndex, 1)[0];
      p.hand.sort(T.compareTiles);
      p.turnsTaken++;
      this.totalDiscards++;

      if (p.isDing) {
        p.dingTurnCount++;
      }

      if (declareDing && !p.isDing && this.rules.enableDing) {
        p.isDing = true;
        p.dingTurnCount = 0;
        this.sound.playDing();
        this.sound.speak('叮！', p.pitch);
        this.emit('callout', { seat, text: '叮！', sub: '聽牌宣告', kind: 'ding', voice: '叮' });
      } else {
        this.sound.playDiscard();
        this.sound.speak(T.tileName(tile.code), p.pitch);
      }

      p.discards.push({ id: tile.id, code: tile.code, isDingDiscard: !!declareDing });
      this.lastDiscard = { seat, tile, code: tile.code };
      this.lastDrawnTileIds = [null, null, null, null];
      this.pendingSelfBySeat = {};
      this.pendingDingMode = false;

      this.emit('discard', { seat, code: tile.code });
      this._emitState();

      this.schedule(() => this.evaluateClaims(seat, tile.code), 240);
    }

    getChiCombos(player, discardCode) {
      if (player.isDing || !T.isSuit(discardCode)) return [];
      const s = T.suitOf(discardCode);
      const n = T.numOf(discardCode);
      const counts = {};
      for (const t of player.hand) counts[t.code] = (counts[t.code] || 0) + 1;

      const combos = [];
      const patterns = [[n - 2, n - 1], [n - 1, n + 1], [n + 1, n + 2]];
      for (const [a, b] of patterns) {
        if (a >= 1 && b <= 9) {
          const ca = s + a;
          const cb = s + b;
          if ((counts[ca] || 0) > 0 && (counts[cb] || 0) > 0) {
            const sorted = [ca, cb, discardCode].sort(T.compareCodes);
            combos.push({ use: [ca, cb], tiles: sorted });
          }
        }
      }
      return combos;
    }

    evaluateClaims(discardSeat, discardCode) {
      const nextSeat = (discardSeat + 1) % 4;
      const allOptions = {};
      const waitingSeats = new Set();

      for (let off = 1; off <= 3; off++) {
        const s = (discardSeat + off) % 4;
        const p = this.players[s];
        const codes = p.hand.map(t => t.code);
        const matchCount = codes.filter(c => c === discardCode).length;

        const canRon = !p.passedRon && E.canWin(codes.concat([discardCode]), p.melds, this.rules);
        const canPong = !p.isDing && matchCount >= 2;
        const canKong = !p.isDing && matchCount >= 3 && this.getPlayableWallCount() > 0;
        const chiCombos = (s === nextSeat && !p.isDing) ? this.getChiCombos(p, discardCode) : [];

        allOptions[s] = { canRon, canPong, canKong, chiCombos };
        if (p.isHuman && (canRon || canPong || canKong || chiCombos.length > 0)) {
          waitingSeats.add(s);
        }
      }

      if (waitingSeats.size > 0) {
        this.phase = 'claim_human';
        this.pendingClaims = {
          discardSeat,
          code: discardCode,
          isRobKong: false,
          allOptions,
          waitingSeats,
          decisions: {}
        };
        this._emitState();
        return;
      }

      this.resolveAllClaims(discardSeat, discardCode, allOptions, {}, false);
    }

    resolveAllClaims(discardSeat, discardCode, allOptions, humanDecisions, isRobKong) {
      const decisions = {};
      for (let off = 1; off <= 3; off++) {
        const s = (discardSeat + off) % 4;
        const p = this.players[s];
        if (p.isHuman) {
          decisions[s] = humanDecisions[s] || { action: 'pass' };
          if (allOptions[s] && allOptions[s].canRon && decisions[s].action !== 'ron') {
            p.passedRon = true; // 過水!
          }
        } else {
          decisions[s] = AI.decideClaim(p, allOptions[s], discardCode, this);
        }
      }

      // Priority 1: Ron (一炮多響)
      const ronSeats = [];
      for (let off = 1; off <= 3; off++) {
        const s = (discardSeat + off) % 4;
        if (decisions[s] && decisions[s].action === 'ron') {
          ronSeats.push(s);
        }
      }
      if (ronSeats.length > 0) {
        this.finishWin(ronSeats, {
          isSelfDraw: false,
          winTile: discardCode,
          loserSeat: discardSeat,
          isRobKong: !!isRobKong
        });
        return;
      }

      // If this was a 搶槓 check and nobody robbed, the kong player draws replacement tile!
      if (isRobKong) {
        this.schedule(() => this.drawTileFor(discardSeat, true, { fromKong: true }), 400);
        return;
      }

      // Priority 2: Kong / Pong
      for (let off = 1; off <= 3; off++) {
        const s = (discardSeat + off) % 4;
        const d = decisions[s];
        if (d && (d.action === 'kong' || d.action === 'pong')) {
          this.executeClaimMeld(s, discardSeat, discardCode, d.action, null);
          return;
        }
      }

      // Priority 3: Chi (next seat only)
      const nextSeat = (discardSeat + 1) % 4;
      const nextD = decisions[nextSeat];
      if (nextD && nextD.action === 'chi' && nextD.combo) {
        this.executeClaimMeld(nextSeat, discardSeat, discardCode, 'chi', nextD.combo);
        return;
      }

      // Priority 4: Next seat draws
      this.drawTileFor(nextSeat, false, {});
    }

    executeClaimMeld(seat, fromSeat, code, action, chiCombo) {
      const p = this.players[seat];
      const thrower = this.players[fromSeat];
      thrower.discards.pop();
      this.lastDiscard = null;
      this.pendingClaims = null;

      for (const op of this.players) {
        if (op.isDing) op.dingTurnCount = Math.max(op.dingTurnCount, 1);
      }

      if (action === 'pong') {
        let removed = 0;
        for (let i = p.hand.length - 1; i >= 0 && removed < 2; i--) {
          if (p.hand[i].code === code) {
            p.hand.splice(i, 1);
            removed++;
          }
        }
        p.melds.push({ type: 'pong', tiles: [code, code, code], fromSeat });
        this.sound.playCall();
        this.sound.speak('碰！', p.pitch);
        this.emit('callout', { seat, text: '碰！', sub: T.tileName(code), kind: 'pong', voice: '碰' });
      } else if (action === 'kong') {
        let removed = 0;
        for (let i = p.hand.length - 1; i >= 0 && removed < 3; i--) {
          if (p.hand[i].code === code) {
            p.hand.splice(i, 1);
            removed++;
          }
        }
        p.melds.push({ type: 'kong', tiles: [code, code, code, code], fromSeat });
        this.sound.playCall();
        this.sound.speak('槓！', p.pitch);
        this.emit('callout', { seat, text: '槓！', sub: T.tileName(code), kind: 'kong', voice: '槓' });
        this.currentTurn = seat;
        this._emitState();
        this.schedule(() => this.drawTileFor(seat, true, { fromKong: true }), 520);
        return;
      } else if (action === 'chi') {
        for (const useCode of chiCombo.use) {
          const idx = p.hand.findIndex(t => t.code === useCode);
          if (idx !== -1) p.hand.splice(idx, 1);
        }
        p.melds.push({ type: 'chi', tiles: chiCombo.tiles, fromSeat });
        this.sound.playCall();
        this.sound.speak('上！', p.pitch);
        this.emit('callout', { seat, text: '上！', sub: chiCombo.tiles.map(T.tileName).join(''), kind: 'chi', voice: '上' });
      }

      p.hand.sort(T.compareTiles);
      this.currentTurn = seat;
      this.turnFlags = {};
      this.pendingSelfBySeat = {};

      if (p.isHuman) {
        this.phase = 'turn_human';
        const codes = p.hand.map(t => t.code);
        const tenpaiMap = (!p.isDing && this.rules.enableDing)
          ? E.getDiscardTenpaiMap(codes, p.melds, this.rules)
          : {};
        this.pendingSelfBySeat[seat] = {
          canZimo: false,
          selfKongs: [],
          tenpaiMap,
          canDing: !p.isDing && this.rules.enableDing && Object.keys(tenpaiMap).length > 0
        };
        this._emitState();
      } else {
        this.phase = 'turn_ai';
        this._emitState();
        this.schedule(() => {
          const decision = AI.chooseDiscard(p, this);
          this.executeDiscard(seat, decision.tileIndex, decision.shouldDing);
        }, 560);
      }
    }

    // ==================== Seat-Parameterized Player Actions (Multiplayer & Single-player) ====================
    playerDiscard(seat, tileId, declareDing) {
      if (this.phase !== 'turn_human' || this.currentTurn !== seat) return false;
      const p = this.players[seat];
      if (!p.isHuman) return false;
      const idx = p.hand.findIndex(t => t.id === tileId);
      if (idx === -1) return false;

      if (declareDing) {
        const selfOpt = this.pendingSelfBySeat[seat];
        const code = p.hand[idx].code;
        if (!selfOpt || !selfOpt.tenpaiMap || !selfOpt.tenpaiMap[code]) {
          this.emit('toast', '呢隻牌打出去唔夠叫糊，請揀高亮標示嘅牌嚟叮！');
          return false;
        }
      }
      this.executeDiscard(seat, idx, !!declareDing);
      return true;
    }

    playerDeclareZimo(seat) {
      if (this.phase !== 'turn_human' || this.currentTurn !== seat) return false;
      const selfOpt = this.pendingSelfBySeat[seat];
      if (!selfOpt || !selfOpt.canZimo) return false;
      const p = this.players[seat];
      const drawn = p.hand.find(t => t.id === this.lastDrawnTileIds[seat]) || p.hand[p.hand.length - 1];
      this.finishWin([seat], {
        isSelfDraw: true,
        winTile: drawn.code,
        loserSeat: null
      });
      return true;
    }

    playerSelfKong(seat, kongInfo) {
      if (this.phase !== 'turn_human' || this.currentTurn !== seat) return false;
      const selfOpt = this.pendingSelfBySeat[seat];
      if (!selfOpt || !selfOpt.selfKongs) return false;
      const valid = selfOpt.selfKongs.find(k => k.type === kongInfo.type && k.code === kongInfo.code);
      if (!valid) return false;
      this.executeSelfKong(seat, valid);
      return true;
    }

    playerClaimAction(seat, action, chiCombo) {
      if (this.phase !== 'claim_human' || !this.pendingClaims) return false;
      if (!this.pendingClaims.waitingSeats.has(seat)) return false;

      this.pendingClaims.decisions[seat] = { action, combo: chiCombo || null };
      this.pendingClaims.waitingSeats.delete(seat);

      if (this.pendingClaims.waitingSeats.size > 0) {
        // Still waiting for another human seat to decide
        this._emitState();
        return true;
      }

      const pc = this.pendingClaims;
      this.pendingClaims = null;
      this.resolveAllClaims(pc.discardSeat, pc.code, pc.allOptions, pc.decisions, pc.isRobKong);
      return true;
    }

    // ==================== Seat-0 Compatibility Wrappers (Offline Single-Player) ====================
    humanDiscard(tileId) {
      return this.playerDiscard(0, tileId, this.pendingDingMode);
    }

    humanToggleDingMode() {
      if (this.phase !== 'turn_human' || !this.pendingSelfBySeat[0] || !this.pendingSelfBySeat[0].canDing) return;
      this.pendingDingMode = !this.pendingDingMode;
      this.emit('toast', this.pendingDingMode ? '🔔 請揀一隻高亮標示嘅牌打出嚟「叮牌」' : '已取消叮牌選擇');
      this._emitState();
    }

    humanDeclareZimo() {
      return this.playerDeclareZimo(0);
    }

    humanSelfKong(kongInfo) {
      return this.playerSelfKong(0, kongInfo);
    }

    humanClaimAction(action, chiCombo) {
      return this.playerClaimAction(0, action, chiCombo);
    }

    // ==================== Round Settlement ====================
    finishWin(winnerSeats, info) {
      this.clearTimers();
      this.phase = 'round_over';
      this.pendingSelfBySeat = {};
      this.pendingClaims = null;

      const primaryWinner = winnerSeats[0];
      const wp = this.players[primaryWinner];

      this.sound.playWin();
      this.sound.speak(info.isSelfDraw ? '自摸食糊！' : '食糊！', wp.pitch);
      this.emit('callout', {
        seat: primaryWinner,
        text: info.isSelfDraw ? '自摸！' : (info.isRobKong ? '搶槓食糊！' : '食糊！'),
        sub: winnerSeats.length > 1 ? `一炮${winnerSeats.length}響` : T.tileName(info.winTile),
        kind: 'win',
        voice: info.isSelfDraw ? '自摸食糊' : '食糊'
      });

      const summaries = [];
      const totalPointDeltas = [0, 0, 0, 0];
      const allLedgerEvents = [];

      for (const wSeat of winnerSeats) {
        const player = this.players[wSeat];
        const concealedCodes = player.hand.map(t => t.code);
        if (!info.isSelfDraw) concealedCodes.push(info.winTile);

        const isHeavenly = info.isSelfDraw && wSeat === this.dealerSeat && this.totalDiscards === 0 && player.melds.length === 0;
        const isEarthly = info.isSelfDraw && wSeat !== this.dealerSeat && player.turnsTaken === 0 && this.totalDiscards <= 3 && player.melds.length === 0;
        const isHumanly = !info.isSelfDraw && player.turnsTaken === 0 && this.totalDiscards <= 4 && player.melds.length === 0;

        const losers = info.isSelfDraw
          ? [0, 1, 2, 3].filter(s => s !== wSeat)
          : [info.loserSeat];

        const baseEvalCtx = {
          winTile: info.winTile,
          isSelfDraw: info.isSelfDraw,
          flowers: player.flowers,
          seatWind: player.seatWind,
          roundWind: this.roundWind,
          dealerExtra: wSeat === this.dealerSeat || (!info.isSelfDraw && info.loserSeat === this.dealerSeat),
          dealerStreak: this.dealerStreak,
          isDing: player.isDing,
          isIppatsu: player.isDing && player.dingTurnCount === 0,
          isLastTile: this.getPlayableWallCount() === 0,
          isKongWin: !!(info.isSelfDraw && this.turnFlags.fromKong),
          isRobKong: !!info.isRobKong,
          isFlowerDrawWin: !!(info.isSelfDraw && this.turnFlags.fromFlower),
          isHeavenly,
          isEarthly,
          isHumanly
        };

        const displayEval = E.evaluateWin(concealedCodes, player.melds, baseEvalCtx, this.rules);

        const loserPayments = losers.map(lSeat => {
          const involvesDealer = (wSeat === this.dealerSeat || lSeat === this.dealerSeat);
          const ctxForLoser = Object.assign({}, baseEvalCtx, { dealerExtra: involvesDealer });
          const ev = E.evaluateWin(concealedCodes, player.melds, ctxForLoser, this.rules);
          return { seat: lSeat, fans: ev ? ev.totalFan : (this.rules.baseFan || 5) };
        });

        const ledgerRes = this.ledger.recordWin(wSeat, loserPayments, this.rules);
        for (let i = 0; i < 4; i++) totalPointDeltas[i] += ledgerRes.pointDeltas[i];
        allLedgerEvents.push(...ledgerRes.events);

        summaries.push({
          winnerSeat: wSeat,
          winTile: info.winTile,
          isSelfDraw: info.isSelfDraw,
          loserSeat: info.loserSeat,
          concealedCodes: concealedCodes.slice().sort(T.compareCodes),
          melds: player.melds.map(m => ({ type: m.type, tiles: m.tiles.slice(), fromSeat: m.fromSeat })),
          flowers: player.flowers.slice(),
          evaluation: displayEval,
          loserPayments
        });
      }

      for (let i = 0; i < 4; i++) {
        this.players[i].score += totalPointDeltas[i];
      }

      if (allLedgerEvents.some(ev => ev.type === 'kick')) {
        this.schedule(() => {
          this.emit('callout', { seat: primaryWinner, text: '踢半！', sub: '舊帳斬半找數', kind: 'kick', voice: '踢半' });
        }, 550);
      }

      const dealerWon = winnerSeats.includes(this.dealerSeat);
      this._pendingNextDealer = dealerWon
        ? { dealerSeat: this.dealerSeat, dealerStreak: this.dealerStreak + 1, advanceWind: false }
        : { dealerSeat: (this.dealerSeat + 1) % 4, dealerStreak: 0, advanceWind: (this.dealerSeat + 1) % 4 === 0 };

      this.lastRoundOver = {
        type: 'win',
        summaries,
        pointDeltas: totalPointDeltas,
        ledgerEvents: allLedgerEvents,
        dealerWon,
        scores: this.players.map(p => ({ seat: p.seat, name: p.name, score: p.score }))
      };

      this._emitState();
      this.schedule(() => {
        this.emit('round_over', this.lastRoundOver);
      }, 950);
    }

    finishFlowerWin(winnerSeat, flowerWinType, victimSeat) {
      this.clearTimers();
      this.phase = 'round_over';
      this.pendingSelfBySeat = {};
      this.pendingClaims = null;
      const wp = this.players[winnerSeat];

      this.sound.playWin();
      this.sound.speak(flowerWinType === 'eight_flowers' ? '八仙過海！花糊！' : '七搶一！花糊！', wp.pitch);
      this.emit('callout', {
        seat: winnerSeat,
        text: flowerWinType === 'eight_flowers' ? '八仙過海！' : '七搶一！',
        sub: '花糊即食',
        kind: 'win',
        voice: flowerWinType === 'eight_flowers' ? '八仙過海' : '七搶一'
      });

      const losers = victimSeat !== null ? [victimSeat] : [0, 1, 2, 3].filter(s => s !== winnerSeat);
      const displayEval = E.evaluateFlowerWin(flowerWinType, {
        dealerExtra: winnerSeat === this.dealerSeat || victimSeat === this.dealerSeat,
        dealerStreak: this.dealerStreak
      }, this.rules);

      const loserPayments = losers.map(lSeat => {
        const ev = E.evaluateFlowerWin(flowerWinType, {
          dealerExtra: winnerSeat === this.dealerSeat || lSeat === this.dealerSeat,
          dealerStreak: this.dealerStreak
        }, this.rules);
        return { seat: lSeat, fans: ev.totalFan };
      });

      const ledgerRes = this.ledger.recordWin(winnerSeat, loserPayments, this.rules);
      for (let i = 0; i < 4; i++) this.players[i].score += ledgerRes.pointDeltas[i];

      const dealerWon = winnerSeat === this.dealerSeat;
      this._pendingNextDealer = dealerWon
        ? { dealerSeat: this.dealerSeat, dealerStreak: this.dealerStreak + 1, advanceWind: false }
        : { dealerSeat: (this.dealerSeat + 1) % 4, dealerStreak: 0, advanceWind: (this.dealerSeat + 1) % 4 === 0 };

      this.lastRoundOver = {
        type: 'win',
        summaries: [{
          winnerSeat,
          winTile: wp.flowers[wp.flowers.length - 1],
          isSelfDraw: victimSeat === null,
          loserSeat: victimSeat,
          concealedCodes: wp.hand.map(t => t.code).sort(T.compareCodes),
          melds: wp.melds.map(m => ({ type: m.type, tiles: m.tiles.slice(), fromSeat: m.fromSeat })),
          flowers: wp.flowers.slice(),
          evaluation: displayEval,
          loserPayments
        }],
        pointDeltas: ledgerRes.pointDeltas,
        ledgerEvents: ledgerRes.events,
        dealerWon,
        scores: this.players.map(p => ({ seat: p.seat, name: p.name, score: p.score }))
      };

      this._emitState();
      this.schedule(() => {
        this.emit('round_over', this.lastRoundOver);
      }, 900);
    }

    finishDrawGame() {
      this.clearTimers();
      this.phase = 'round_over';
      this.pendingSelfBySeat = {};
      this.pendingClaims = null;

      this.sound.speak('流局！', 1.0);
      this.emit('callout', { seat: 0, text: '流局', sub: '牌山已盡 · 莊家連莊', kind: 'draw', voice: '流局' });

      this._pendingNextDealer = {
        dealerSeat: this.dealerSeat,
        dealerStreak: this.dealerStreak + 1,
        advanceWind: false
      };

      this.lastRoundOver = {
        type: 'draw',
        summaries: [],
        pointDeltas: [0, 0, 0, 0],
        ledgerEvents: [],
        dealerWon: true,
        scores: this.players.map(p => ({ seat: p.seat, name: p.name, score: p.score }))
      };

      this._emitState();
      this.schedule(() => {
        this.emit('round_over', this.lastRoundOver);
      }, 900);
    }

    nextRound() {
      if (this._pendingNextDealer) {
        this.dealerSeat = this._pendingNextDealer.dealerSeat;
        this.dealerStreak = this._pendingNextDealer.dealerStreak;
        if (this._pendingNextDealer.advanceWind) {
          this.roundWind = (this.roundWind + 1) % 4;
        }
        this._pendingNextDealer = null;
      }
      this.roundNumber++;
      this.startRound();
    }

    cashOutDebt(creditor, debtor) {
      const res = this.ledger.cashOut(creditor, debtor, this.rules);
      if (!res) return null;
      this.players[res.creditor].score += res.points;
      this.players[res.debtor].score -= res.points;
      this.sound.playFlower();
      this.emit('toast', `💰 ${this.players[res.creditor].name} 向 ${this.players[res.debtor].name} 收數 ${res.fans}番（+${res.points}分）`);
      this._emitState();
      return res;
    }

    updateRules(newRules) {
      this.rules = Object.assign({}, this.rules, newRules);
      if (!this.headless) {
        R.saveRules(this.rules);
        if (HKMJ.Sound) HKMJ.Sound.setConfig(this.rules.soundEnabled, this.rules.voiceEnabled);
      }
      this._emitState();
    }
  }

  HKMJ.Game = MahjongGame;
})(typeof window !== 'undefined' ? window : global);
