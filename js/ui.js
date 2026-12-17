/**
 * js/ui.js
 * Responsive Mobile-First Mahjong Table Controller.
 * Unified View-Snapshot renderer supporting BOTH:
 *  - Offline Single-Player (1 human + 3 AI)
 *  - Real-Time Online Multiplayer (1-4 humans + AI backfill, full seat rotation, quick chat & native Haptics!)
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});
  const T = HKMJ.Tiles;
  const E = HKMJ.Evaluator;
  const R = HKMJ.Rules;
  const S = HKMJ.Sound;
  const H = HKMJ.Haptics;

  const $ = id => document.getElementById(id);

  const AVATAR_CHOICES = ['🀄', '😎', '👩', '👴', '🦊', '🐼'];
  const QUICK_CHATS = [
    '快啲打啦！⏱️',
    '唔好碰我呀！😅',
    '多謝老闆！🙏',
    '今舖大牌呀！🔥',
    '食糊啦！🎉',
    '踢半找數！⚡'
  ];

  class MahjongUI {
    constructor() {
      this.game = new HKMJ.Game();
      this.mp = new HKMJ.Multiplayer();
      this.isOnline = false;
      this.snapshot = null; // Current masked view snapshot (used for BOTH offline & online!)
      this.mySeat = 0;
      this.pendingDingMode = false;

      this.selectedTileId = null;
      this.toastTimer = null;
      this.discardBannerTimer = null;
      this.activeRulesTab = 'rules-basics';
      this.selectedAvatar = '🀄';
      this.mpTransportPref = 'p2p'; // 'p2p' (global free default) | 'server'

      S.setConfig(this.game.rules.soundEnabled, this.game.rules.voiceEnabled);

      this._initLobby();
      this._initOnlineControls();
      this._initChatControls();
      this._bindGlobalEvents();
      this._bindOfflineGameEvents();
      this._bindMultiplayerEvents();
      this._refreshLobbyChips();
      this._checkInviteLink();
    }

    // Map real table seat (0..3) -> visual slot (0=bottom/me, 1=right, 2=top, 3=left)
    seatToVisual(realSeat) {
      return (realSeat - this.mySeat + 4) % 4;
    }

    _initLobby() {
      const preview = $('lobby-preview-tiles');
      const showcase = ['z5', 'z6', 'm1', 'p1', 's1'];
      preview.innerHTML = showcase
        .map(c => `<div class="tile-card">${T.getTileSVG(c)}</div>`)
        .join('');
    }

    _initOnlineControls() {
      const profile = this.mp.loadProfile();
      this.selectedAvatar = profile.avatar || '🀄';
      $('mp-nickname').value = profile.name || '香港雀神';
      $('mp-server-url').value = this.mp.loadServerUrl();

      const picker = $('mp-avatar-picker');
      picker.innerHTML = AVATAR_CHOICES.map(av =>
        `<button type="button" class="avatar-opt${av === this.selectedAvatar ? ' selected' : ''}" data-av="${av}">${av}</button>`
      ).join('');
      picker.querySelectorAll('.avatar-opt').forEach(btn => {
        btn.addEventListener('click', () => {
          this.selectedAvatar = btn.getAttribute('data-av');
          picker.querySelectorAll('.avatar-opt').forEach(b => b.classList.remove('selected'));
          btn.classList.add('selected');
        });
      });

      document.querySelectorAll('[data-mp-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
          this.mpTransportPref = btn.getAttribute('data-mp-mode');
          document.querySelectorAll('[data-mp-mode]').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          $('mp-server-url-group').classList.toggle('hidden', this.mpTransportPref === 'p2p');
          $('mp-p2p-note').classList.toggle('hidden', this.mpTransportPref !== 'p2p');
        });
      });
    }

    _initChatControls() {
      const grid = $('quick-chat-grid');
      grid.innerHTML = QUICK_CHATS.map(txt =>
        `<button type="button" class="quick-chat-btn">${txt}</button>`
      ).join('');
      grid.querySelectorAll('.quick-chat-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this._sendChatText(btn.textContent);
          $('chat-modal').classList.add('hidden');
        });
      });

      $('btn-chat-send').addEventListener('click', () => {
        const inp = $('chat-custom-input');
        if (inp.value.trim()) {
          this._sendChatText(inp.value.trim());
          inp.value = '';
          $('chat-modal').classList.add('hidden');
        }
      });

      $('chat-custom-input').addEventListener('keydown', ev => {
        if (ev.key === 'Enter') $('btn-chat-send').click();
      });
    }

    _sendChatText(text) {
      if (this.isOnline) {
        this.mp.sendChat(text);
      } else {
        this.showChatBubble({ seat: 0, name: '你', text });
      }
      S.playSelect();
    }

    _checkInviteLink() {
      try {
        const params = new URLSearchParams(global.location.search);
        const room = params.get('room');
        if (room) {
          $('mp-room-code-input').value = room.toUpperCase().slice(0, 6);
          this.openOnlineModal();
        }
      } catch (_) {}
    }

    _refreshLobbyChips() {
      const r = this.game.rules;
      $('lobby-base-label').textContent = `${r.baseFan}番底`;
      $('lobby-la-label').textContent = r.enableLaTi ? `開啟 (${r.laMultiplier}倍)` : '關閉 (即時找數)';
      $('lobby-ding-label').textContent = r.enableDing ? '開啟 (+5番)' : '關閉';
      $('btn-sound').textContent = r.soundEnabled ? (r.voiceEnabled ? '🔊' : '🔈') : '🔇';
    }

    _bindGlobalEvents() {
      // Offline Single-Player Start
      $('btn-start-game').addEventListener('click', () => {
        S.playSelect();
        H.tap();
        this.mp.disconnect();
        this.isOnline = false;
        this.mySeat = 0;
        this.pendingDingMode = false;
        this.game.configureSeats([
          { isHuman: true, name: '你（雀神）', avatar: '🀄' },
          { isHuman: false, name: '旺角阿強', avatar: '😎' },
          { isHuman: false, name: '雀聖發哥', avatar: '👴' },
          { isHuman: false, name: '十三姨', avatar: '👩' }
        ]);
        $('btn-chat').classList.add('hidden');
        $('lobby-screen').classList.remove('active');
        $('game-screen').classList.add('active');
        this.game.startNewMatch();
      });

      // Online Lobby Trigger
      $('btn-online-lobby').addEventListener('click', () => {
        S.playSelect();
        this.openOnlineModal();
      });

      $('btn-close-online').addEventListener('click', () => {
        if (!this.mp.inMatch) this.mp.disconnect();
        $('online-modal').classList.add('hidden');
      });

      // Online Room Actions
      $('btn-mp-create').addEventListener('click', async () => {
        const btn = $('btn-mp-create');
        const err = $('mp-error-msg');
        err.classList.add('hidden');
        btn.disabled = true;
        btn.textContent = '⏳ 正在建立房間...';
        try {
          const profile = {
            name: $('mp-nickname').value.trim() || '香港雀神',
            avatar: this.selectedAvatar
          };
          const url = $('mp-server-url').value.trim() || this.mp.loadServerUrl();
          await this.mp.createRoom(this.mpTransportPref, url, profile, this.game.rules);
          S.playFlower();
        } catch (e) {
          err.textContent = '❌ ' + (e.message || '未能連線至伺服器');
          err.classList.remove('hidden');
        } finally {
          btn.disabled = false;
          btn.textContent = '🏠 開設私人房間（產生 6 位房號）';
        }
      });

      $('btn-mp-join').addEventListener('click', async () => {
        const btn = $('btn-mp-join');
        const err = $('mp-error-msg');
        err.classList.add('hidden');
        btn.disabled = true;
        try {
          const profile = {
            name: $('mp-nickname').value.trim() || '雀友',
            avatar: this.selectedAvatar
          };
          const url = $('mp-server-url').value.trim() || this.mp.loadServerUrl();
          const code = $('mp-room-code-input').value.trim();
          await this.mp.joinRoom(this.mpTransportPref, url, code, profile);
          S.playFlower();
        } catch (e) {
          err.textContent = '❌ ' + (e.message || '加入房間失敗');
          err.classList.remove('hidden');
        } finally {
          btn.disabled = false;
        }
      });

      $('btn-mp-start').addEventListener('click', () => {
        S.playSelect();
        H.impact();
        this.mp.startMatch(this.game.rules);
      });

      $('btn-mp-leave').addEventListener('click', () => {
        this.mp.disconnect();
        $('online-step-room').classList.add('hidden');
        $('online-step-entry').classList.remove('hidden');
      });

      $('btn-copy-room-code').addEventListener('click', () => {
        if (!this.mp.roomCode) return;
        this._copyText(this.mp.roomCode, `已複製房號：${this.mp.roomCode}`);
      });

      $('btn-copy-room-link').addEventListener('click', () => {
        if (!this.mp.roomCode) return;
        const base = (global.location && /^https?:/.test(global.location.protocol))
          ? (global.location.origin + global.location.pathname)
          : 'https://timyung0802.github.io/hk-tw-mahjong/';
        const link = `${base}?room=${this.mp.roomCode}`;
        this._copyText(link, '已複製邀請連結，發俾朋友一撳即入房！');
      });

      $('btn-home').addEventListener('click', () => {
        this.game.clearTimers();
        this.mp.disconnect();
        this.isOnline = false;
        $('game-screen').classList.remove('active');
        $('lobby-screen').classList.add('active');
        this._refreshLobbyChips();
      });

      $('btn-chat').addEventListener('click', () => {
        $('chat-modal').classList.remove('hidden');
      });

      $('btn-lobby-rules').addEventListener('click', () => this.openRulesModal('rules-basics'));
      $('btn-rules').addEventListener('click', () => this.openRulesModal('rules-fans'));
      $('btn-lobby-settings').addEventListener('click', () => this.openSettingsModal());
      $('btn-settings').addEventListener('click', () => this.openSettingsModal());
      $('btn-ledger').addEventListener('click', () => this.openLedgerModal());

      $('btn-sound').addEventListener('click', () => {
        const r = this.game.rules;
        if (r.soundEnabled && r.voiceEnabled) {
          this.game.updateRules({ soundEnabled: true, voiceEnabled: false });
          this.showToast('🔈 已保留麻雀音效，關閉廣東話配音');
        } else if (r.soundEnabled && !r.voiceEnabled) {
          this.game.updateRules({ soundEnabled: false, voiceEnabled: false });
          this.showToast('🔇 已靜音');
        } else {
          this.game.updateRules({ soundEnabled: true, voiceEnabled: true });
          S.playSelect();
          this.showToast('🔊 已開啟音效及廣東話配音');
        }
        this._refreshLobbyChips();
      });

      $('btn-sort-hand').addEventListener('click', () => {
        if (!this.isOnline) {
          this.game.players[0].hand.sort(T.compareTiles);
          this.snapshot = this.game.getMaskedSnapshot(0);
        } else if (this.snapshot && this.snapshot.players[this.mySeat]) {
          this.snapshot.players[this.mySeat].hand.sort(T.compareTiles);
        }
        S.playSelect();
        this.renderSnapshot();
      });

      $('btn-hint-tenpai').addEventListener('click', () => this._showQuickHint());

      $('btn-next-round').addEventListener('click', () => {
        $('settlement-modal').classList.add('hidden');
        this.selectedTileId = null;
        if (this.isOnline) {
          if (this.mp.isHost) {
            this.mp.sendAction('next_round', {});
          } else {
            this.showToast('⏳ 等待房主開下一局...');
          }
        } else {
          this.game.nextRound();
        }
      });

      $('btn-save-settings').addEventListener('click', () => this._saveSettingsFromModal());

      document.querySelectorAll('[data-close]').forEach(btn => {
        btn.addEventListener('click', () => {
          $(btn.getAttribute('data-close')).classList.add('hidden');
        });
      });

      document.querySelectorAll('.rules-tabs .tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.activeRulesTab = btn.getAttribute('data-tab');
          document.querySelectorAll('.rules-tabs .tab-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          this._renderRulesTab();
        });
      });
    }

    _copyText(text, okMsg) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => this.showToast('✅ ' + okMsg)).catch(() => this.showToast(text));
      } else {
        this.showToast(text);
      }
    }

    _bindOfflineGameEvents() {
      this.game.on('state', () => {
        if (this.isOnline) return;
        this.snapshot = this.game.getMaskedSnapshot(0);
        this.renderSnapshot();
      });
      this.game.on('toast', msg => { if (!this.isOnline) this.showToast(msg); });
      this.game.on('callout', info => { if (!this.isOnline) this.showCallout(info); });
      this.game.on('discard', info => { if (!this.isOnline) this.showDiscardBanner(info); });
      this.game.on('round_over', data => { if (!this.isOnline) this.openSettlementModal(data); });
    }

    _bindMultiplayerEvents() {
      this.mp.on('room_update', ({ room, mySeat, isHost }) => {
        this.mySeat = mySeat;
        this._renderRoomLobby(room, mySeat, isHost);
      });

      this.mp.on('match_started', ({ mySeat }) => {
        this.isOnline = true;
        this.mySeat = mySeat;
        this.pendingDingMode = false;
        this.selectedTileId = null;
        $('online-modal').classList.add('hidden');
        $('lobby-screen').classList.remove('active');
        $('game-screen').classList.add('active');
        $('btn-chat').classList.remove('hidden');
      });

      this.mp.on('snapshot', snap => {
        this.isOnline = true;
        this.mySeat = snap.viewerSeat;
        this.snapshot = snap;
        $('settlement-modal').classList.add('hidden');
        if ($('game-screen').classList.contains('active') === false) {
          $('online-modal').classList.add('hidden');
          $('lobby-screen').classList.remove('active');
          $('game-screen').classList.add('active');
          $('btn-chat').classList.remove('hidden');
        }
        this.renderSnapshot();
      });

      this.mp.on('callout', info => {
        if (!this.isOnline) return;
        if (info.kind === 'win') { S.playWin(); H.win(); }
        else if (info.kind === 'ding') { S.playDing(); H.impact(); }
        else if (info.kind === 'flower') { S.playFlower(); }
        else { S.playCall(); H.impact(); }
        if (info.voice) S.speak(info.voice, 1.0);
        this.showCallout(info);
      });

      this.mp.on('discard', info => {
        if (!this.isOnline) return;
        S.playDiscard();
        if (info.code) S.speak(T.tileName(info.code), 1.0);
        this.showDiscardBanner(info);
      });

      this.mp.on('toast', msg => { if (this.isOnline) this.showToast(msg); });
      this.mp.on('round_over', data => { if (this.isOnline) this.openSettlementModal(data); });
      this.mp.on('chat', chat => this.showChatBubble(chat));
      this.mp.on('disconnected', msg => {
        this.showToast('⚠️ ' + msg);
      });
    }

    openOnlineModal() {
      $('mp-error-msg').classList.add('hidden');
      if (this.mp.roomCode && this.mp.roomState) {
        this._renderRoomLobby(this.mp.roomState, this.mp.mySeat, this.mp.isHost);
      } else {
        $('online-step-room').classList.add('hidden');
        $('online-step-entry').classList.remove('hidden');
      }
      $('online-modal').classList.remove('hidden');
    }

    _renderRoomLobby(room, mySeat, isHost) {
      $('online-step-entry').classList.add('hidden');
      $('online-step-room').classList.remove('hidden');
      $('mp-room-code-display').textContent = room.code;

      const winds = ['東位 (房主)', '南位', '西位', '北位'];
      const grid = $('mp-room-seats');
      grid.innerHTML = [0, 1, 2, 3].map(s => {
        const occ = room.seats[s];
        if (occ) {
          const isMe = s === mySeat;
          return `
            <div class="room-seat-card occupied">
              <div class="room-seat-avatar">${occ.avatar || '🀄'}</div>
              <div class="room-seat-info">
                <div class="room-seat-name">${occ.name}${isMe ? ' (你)' : ''}</div>
                <div class="room-seat-tag">${winds[s]} · 已準備</div>
              </div>
            </div>
          `;
        }
        return `
          <div class="room-seat-card">
            <div class="room-seat-avatar">🤖</div>
            <div class="room-seat-info">
              <div class="room-seat-name">等待雀友加入...</div>
              <div class="room-seat-tag">${winds[s]} · 開局由電腦補位</div>
            </div>
          </div>
        `;
      }).join('');

      const startBtn = $('btn-mp-start');
      if (isHost) {
        startBtn.classList.remove('hidden');
        const humanCount = room.seats.filter(Boolean).length;
        startBtn.textContent = humanCount >= 4
          ? '🀄 齊人！房主立即開局'
          : `🀄 房主立即開局（${humanCount}真人 + ${4 - humanCount}電腦）`;
      } else {
        startBtn.classList.add('hidden');
        $('mp-room-hint').textContent = '⏳ 已成功入房！正等待房主撳「開局」...';
      }
    }

    // ==================== Unified Snapshot Renderer (Seat-Rotated!) ====================
    renderSnapshot() {
      const snap = this.snapshot;
      if (!snap) return;

      // Top HUD
      const windStr = `${T.WIND_NAMES[snap.roundWind]}風${T.WIND_NAMES[snap.dealerSeat]}局`;
      const roomPrefix = this.isOnline && this.mp.roomCode ? `房 ${this.mp.roomCode} · ` : '';
      $('round-wind-text').textContent = roomPrefix + (snap.dealerStreak > 0 ? `${windStr} 連${snap.dealerStreak}` : windStr);
      $('wall-remain-text').textContent = `餘 ${snap.wallRemain} 隻`;

      // Center Compass
      $('compass-round').textContent = `${T.WIND_NAMES[snap.roundWind]}圈`;
      $('compass-remain').textContent = snap.wallRemain;
      const streakEl = $('compass-streak');
      if (snap.dealerStreak > 0) {
        streakEl.textContent = `連${snap.dealerStreak}`;
        streakEl.classList.remove('hidden');
      } else {
        streakEl.classList.add('hidden');
      }

      // Ledger active indicator
      const activeDebts = snap.ledgerDebts || [];
      $('ledger-dot').classList.toggle('hidden', activeDebts.length === 0);

      // Render all 4 seats rotated so `mySeat` is ALWAYS visual slot 0 (bottom)!
      for (let realSeat = 0; realSeat < 4; realSeat++) {
        const vis = this.seatToVisual(realSeat);
        const p = snap.players[realSeat];
        const plate = $(`plate-${vis}`);
        plate.classList.toggle('active-turn', snap.currentTurn === realSeat && snap.phase !== 'round_over');
        plate.querySelector('.avatar').textContent = p.avatar || '🀄';

        $(`wind-${vis}`).textContent = T.WIND_NAMES[p.seatWind];
        $(`name-${vis}`).textContent = p.name;
        $(`score-${vis}`).textContent = p.score;
        $(`dealer-${vis}`).classList.toggle('hidden', snap.dealerSeat !== realSeat);
        $(`ding-${vis}`).classList.toggle('hidden', !p.isDing);

        const cw = $(`cw-${vis}`);
        cw.textContent = T.WIND_NAMES[p.seatWind];
        cw.classList.toggle('active', snap.currentTurn === realSeat && snap.phase !== 'round_over');

        // 拉莊 tag relative to mySeat
        const laEl = $(`la-${vis}`);
        if (realSeat !== this.mySeat) {
          const iPullThem = activeDebts.find(d => d.creditor === this.mySeat && d.debtor === realSeat);
          const theyPullMe = activeDebts.find(d => d.creditor === realSeat && d.debtor === this.mySeat);
          if (iPullThem) {
            laEl.textContent = `拉${iPullThem.count}:${iPullThem.fans}番`;
            laEl.className = 'la-tag creditor';
          } else if (theyPullMe) {
            laEl.textContent = `欠拉${theyPullMe.count}:${theyPullMe.fans}番`;
            laEl.className = 'la-tag';
          } else {
            laEl.className = 'la-tag hidden';
          }
        } else {
          const myDebts = activeDebts.filter(d => d.creditor === this.mySeat || d.debtor === this.mySeat);
          if (myDebts.length > 0) {
            const totalCredit = myDebts.filter(d => d.creditor === this.mySeat).reduce((a, b) => a + b.fans, 0);
            const totalOwed = myDebts.filter(d => d.debtor === this.mySeat).reduce((a, b) => a + b.fans, 0);
            laEl.textContent = totalCredit >= totalOwed ? `拉+${totalCredit}番` : `欠-${totalOwed}番`;
            laEl.className = totalCredit >= totalOwed ? 'la-tag creditor' : 'la-tag';
          } else {
            laEl.className = 'la-tag hidden';
          }
        }

        this._renderFlowers($(`flowers-${vis}`), p.flowers);
        this._renderMelds($(`melds-${vis}`), p.melds, realSeat === this.mySeat);
        this._renderRiver($(`river-${vis}`), p.discards, realSeat, snap.lastDiscard);

        if (vis !== 0) {
          this._renderAIHand($(`hand-${vis}`), p.handCount);
        }
      }

      this._renderHumanHand();
      this._renderActionBar();
      this._renderTenpaiBar();
    }

    _renderFlowers(container, flowers) {
      if (!flowers || flowers.length === 0) {
        container.innerHTML = '';
        return;
      }
      container.innerHTML = flowers
        .map(f => `<div class="tile-card tile-mini" title="${T.tileName(f)}">${T.getTileSVG(f)}</div>`)
        .join('');
    }

    _renderMelds(container, melds, isMine) {
      if (!melds || melds.length === 0) {
        container.innerHTML = '';
        return;
      }
      container.innerHTML = melds
        .map(m => {
          const tilesHtml = m.tiles
            .map((code, idx) => {
              if (code === 'back' || (m.type === 'ankan' && !isMine && (idx === 0 || idx === 3))) {
                return `<div class="tile-card tile-mini tile-back-mini"></div>`;
              }
              if (m.type === 'ankan' && isMine && idx === 0) {
                return `<div class="tile-card tile-mini tile-back-mini"></div>`;
              }
              return `<div class="tile-card tile-mini">${T.getTileSVG(code)}</div>`;
            })
            .join('');
          return `<div class="meld-group">${tilesHtml}</div>`;
        })
        .join('');
    }

    _renderRiver(container, discards, realSeat, lastDiscard) {
      container.innerHTML = discards
        .map((d, idx) => {
          const isLatest = lastDiscard && lastDiscard.seat === realSeat && idx === discards.length - 1;
          const cls = `tile-card tile-river${isLatest ? ' is-latest' : ''}${d.isDingDiscard ? ' is-ding' : ''}`;
          return `<div class="${cls}" title="${T.tileName(d.code)}">${T.getTileSVG(d.code)}</div>`;
        })
        .join('');
    }

    _renderAIHand(container, count) {
      let html = '';
      for (let i = 0; i < count; i++) html += '<span class="tile-back"></span>';
      container.innerHTML = html;
    }

    _getSnapshotVisibleCounts() {
      const counts = {};
      const add = c => { if (c && c !== 'back') counts[c] = (counts[c] || 0) + 1; };
      if (!this.snapshot) return counts;
      for (const p of this.snapshot.players) {
        for (const d of p.discards) add(d.code);
        for (const m of p.melds) {
          for (const c of m.tiles) add(c);
        }
        if (p.seat === this.mySeat) {
          for (const t of p.hand) add(t.code);
        }
      }
      return counts;
    }

    _renderHumanHand() {
      const snap = this.snapshot;
      if (!snap) return;
      const p = snap.players[this.mySeat];
      const container = $('hand-0');
      const isMyTurn = snap.phase === 'turn_human' && snap.currentTurn === this.mySeat && !p.isDing;

      let tenpaiMap = {};
      if (isMyTurn && (this.pendingDingMode || snap.rules.showTenpaiHint)) {
        if (snap.pendingSelf && snap.pendingSelf.tenpaiMap && Object.keys(snap.pendingSelf.tenpaiMap).length > 0) {
          tenpaiMap = snap.pendingSelf.tenpaiMap;
        } else if (p.hand.length % 3 === 2) {
          tenpaiMap = E.getDiscardTenpaiMap(p.hand.map(t => t.code), p.melds, snap.rules);
        }
      }

      const ordered = p.hand.slice();
      if (snap.lastDrawnTileId !== null) {
        const idx = ordered.findIndex(t => t.id === snap.lastDrawnTileId);
        if (idx !== -1 && idx !== ordered.length - 1) {
          const [drawn] = ordered.splice(idx, 1);
          ordered.push(drawn);
        }
      }

      if (this.selectedTileId !== null && !ordered.some(t => t.id === this.selectedTileId)) {
        this.selectedTileId = null;
      }

      container.innerHTML = '';
      for (const tile of ordered) {
        const el = document.createElement('div');
        const isDrawn = tile.id === snap.lastDrawnTileId;
        const isSelected = tile.id === this.selectedTileId;
        const isTenpaiDiscard = !!tenpaiMap[tile.code];
        const isDimmed = this.pendingDingMode && !isTenpaiDiscard;

        el.className = 'tile-card tile-hand' +
          (isDrawn ? ' is-drawn' : '') +
          (isSelected ? ' selected' : '') +
          (isTenpaiDiscard ? ' tenpai-discard' : '') +
          (isDimmed ? ' ding-dimmed' : '');
        el.dataset.id = tile.id;
        el.dataset.code = tile.code;
        el.innerHTML = T.getTileSVG(tile.code);

        el.addEventListener('click', () => this._onHumanTileTap(tile));

        let touchStartY = null;
        el.addEventListener('touchstart', ev => {
          if (ev.touches.length === 1) touchStartY = ev.touches[0].clientY;
        }, { passive: true });
        el.addEventListener('touchend', ev => {
          if (touchStartY === null) return;
          const dy = ev.changedTouches[0].clientY - touchStartY;
          touchStartY = null;
          if (dy < -36 && isMyTurn) {
            this.selectedTileId = null;
            this._dispatchDiscard(tile.id);
          }
        }, { passive: true });

        container.appendChild(el);
      }
    }

    _onHumanTileTap(tile) {
      const snap = this.snapshot;
      if (!snap) return;
      const p = snap.players[this.mySeat];
      const isMyTurn = snap.phase === 'turn_human' && snap.currentTurn === this.mySeat && !p.isDing;

      if (!isMyTurn) {
        this.selectedTileId = this.selectedTileId === tile.id ? null : tile.id;
        S.playSelect();
        H.tap();
        this._renderHumanHand();
        return;
      }

      if (this.selectedTileId === tile.id) {
        this.selectedTileId = null;
        this._dispatchDiscard(tile.id);
      } else {
        this.selectedTileId = tile.id;
        S.playSelect();
        H.tap();
        this._renderHumanHand();
        this._renderTenpaiBar();
      }
    }

    _dispatchDiscard(tileId) {
      const snap = this.snapshot;
      if (this.pendingDingMode) {
        const p = snap.players[this.mySeat];
        const t = p.hand.find(x => x.id === tileId);
        const tm = snap.pendingSelf && snap.pendingSelf.tenpaiMap;
        if (!t || !tm || !tm[t.code]) {
          this.showToast('呢隻牌打出去唔夠叫糊，請揀高亮標示嘅牌嚟叮！');
          return;
        }
      }

      const declareDing = this.pendingDingMode;
      this.pendingDingMode = false;
      H.impact();

      if (this.isOnline) {
        this.mp.sendAction('discard', { tileId, declareDing });
      } else {
        this.game.playerDiscard(0, tileId, declareDing);
      }
    }

    _renderActionBar() {
      const snap = this.snapshot;
      const bar = $('action-bar');
      bar.innerHTML = '';
      if (!snap) { bar.classList.add('hidden'); return; }

      const buttons = [];

      // Self turn actions
      if (snap.phase === 'turn_human' && snap.currentTurn === this.mySeat && snap.pendingSelf) {
        const s = snap.pendingSelf;
        if (s.canZimo) {
          buttons.push({
            label: '🀄 自摸！',
            cls: 'act-win',
            onClick: () => {
              H.win();
              if (this.isOnline) this.mp.sendAction('zimo', {});
              else this.game.playerDeclareZimo(0);
            }
          });
        }
        if (s.selfKongs && s.selfKongs.length > 0) {
          for (const k of s.selfKongs) {
            const label = k.type === 'ankan' ? `暗槓 ${T.tileName(k.code)}` : `加槓 ${T.tileName(k.code)}`;
            buttons.push({
              label,
              cls: 'act-kong',
              onClick: () => {
                H.impact();
                if (this.isOnline) this.mp.sendAction('self_kong', { kongInfo: k });
                else this.game.playerSelfKong(0, k);
              }
            });
          }
        }
        if (s.canDing) {
          buttons.push({
            label: this.pendingDingMode ? '取消叮' : '🔔 叮牌！',
            cls: 'act-ding',
            onClick: () => {
              this.pendingDingMode = !this.pendingDingMode;
              this.showToast(this.pendingDingMode ? '🔔 請揀一隻高亮標示嘅牌打出嚟「叮牌」' : '已取消叮牌選擇');
              this._renderHumanHand();
              this._renderActionBar();
            }
          });
        }
      }

      // Claim actions
      if (snap.phase === 'claim_human' && snap.pendingClaim) {
        const c = snap.pendingClaim;
        const opt = c.options;
        const tName = T.tileName(c.code);

        const sendClaim = (claimAction, chiCombo) => {
          H.impact();
          if (this.isOnline) this.mp.sendAction('claim', { claimAction, chiCombo: chiCombo || null });
          else this.game.playerClaimAction(0, claimAction, chiCombo || null);
        };

        if (opt.canRon) {
          buttons.push({
            label: c.isRobKong ? `🔥 搶槓食糊 (${tName})` : `🔥 食糊 (${tName})`,
            cls: 'act-win',
            onClick: () => { H.win(); sendClaim('ron'); }
          });
        }
        if (opt.canKong) {
          buttons.push({ label: `槓 (${tName})`, cls: 'act-kong', onClick: () => sendClaim('kong') });
        }
        if (opt.canPong) {
          buttons.push({ label: `碰 (${tName})`, cls: 'act-pong', onClick: () => sendClaim('pong') });
        }
        if (opt.chiCombos && opt.chiCombos.length > 0) {
          buttons.push({
            label: `上 (${tName})`,
            cls: 'act-chi',
            onClick: () => {
              if (opt.chiCombos.length === 1) sendClaim('chi', opt.chiCombos[0]);
              else this.openChiModal(opt.chiCombos, combo => sendClaim('chi', combo));
            }
          });
        }
        buttons.push({ label: '過', cls: 'act-pass', onClick: () => sendClaim('pass') });
      }

      if (buttons.length === 0) {
        bar.classList.add('hidden');
        return;
      }

      for (const b of buttons) {
        const btn = document.createElement('button');
        btn.className = `act-btn ${b.cls}`;
        btn.textContent = b.label;
        btn.addEventListener('click', b.onClick);
        bar.appendChild(btn);
      }
      bar.classList.remove('hidden');
    }

    _renderTenpaiBar() {
      const snap = this.snapshot;
      const bar = $('tenpai-bar');
      const tilesDiv = $('tenpai-tiles');
      if (!snap) { bar.classList.add('hidden'); return; }
      const p = snap.players[this.mySeat];

      if (!snap.rules.showTenpaiHint && !p.isDing) {
        bar.classList.add('hidden');
        return;
      }

      let waits = [];
      let labelText = '🎯 叫糊';

      if (snap.phase === 'turn_human' && snap.currentTurn === this.mySeat && this.selectedTileId !== null && p.hand.length % 3 === 2) {
        const sel = p.hand.find(t => t.id === this.selectedTileId);
        if (sel) {
          const after = p.hand.filter(t => t.id !== sel.id).map(t => t.code);
          waits = E.getWaitingTiles(after, p.melds, snap.rules);
          labelText = `打 ${T.tileName(sel.code)} 叫糊`;
        }
      } else if (p.hand.length % 3 === 1) {
        waits = E.getWaitingTiles(p.hand.map(t => t.code), p.melds, snap.rules);
        labelText = p.isDing ? '🔔 已叮 · 叫糊' : '🎯 已叫糊';
      }

      if (!waits || waits.length === 0) {
        bar.classList.add('hidden');
        return;
      }

      const visible = this._getSnapshotVisibleCounts();
      bar.querySelector('.tenpai-label').textContent = labelText;
      tilesDiv.innerHTML = waits
        .map(w => {
          const left = Math.max(0, 4 - (visible[w] || 0));
          return `<span class="tenpai-chip"><span class="tile-card tile-mini">${T.getTileSVG(w)}</span><span>餘${left}</span></span>`;
        })
        .join('');
      bar.classList.remove('hidden');
    }

    _showQuickHint() {
      const snap = this.snapshot;
      if (!snap) return;
      const p = snap.players[this.mySeat];
      if (snap.phase === 'turn_human' && snap.currentTurn === this.mySeat && p.hand.length % 3 === 2) {
        const map = E.getDiscardTenpaiMap(p.hand.map(t => t.code), p.melds, snap.rules);
        const keys = Object.keys(map);
        if (keys.length > 0) {
          const msg = keys.slice(0, 3).map(k => `打${T.tileName(k)}叫${map[k].map(T.tileName).join('/')}`).join('；');
          this.showToast(`💡 ${msg}`);
          return;
        }
        const fakeState = {
          rules: snap.rules,
          roundWind: snap.roundWind,
          wall: { length: snap.wallRemain + 16 },
          players: snap.players,
          getVisibleCounts: () => this._getSnapshotVisibleCounts()
        };
        const rec = HKMJ.AI.chooseDiscard(p, fakeState);
        const t = p.hand[rec.tileIndex];
        if (t) {
          this.selectedTileId = t.id;
          this._renderHumanHand();
          this.showToast(`💡 建議可考慮打出：${T.tileName(t.code)}`);
          return;
        }
      }
      const waits = p.hand.length % 3 === 1 ? E.getWaitingTiles(p.hand.map(t => t.code), p.melds, snap.rules) : [];
      if (waits.length > 0) {
        this.showToast(`🎯 你而家叫緊：${waits.map(T.tileName).join('、')}`);
      } else {
        this.showToast('🀄 未叫糊，繼續湊順子或刻子（目標 5 組 + 1 對眼）');
      }
    }

    // ==================== Overlays, Toasts, Chat & Banners ====================
    showToast(msg) {
      const el = $('status-toast');
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
    }

    showCallout({ seat, text, sub, kind }) {
      const vis = this.seatToVisual(seat);
      const layer = $('callout-layer');
      const stamp = document.createElement('div');
      stamp.className = `callout-stamp callout-seat-${vis} kind-${kind || 'normal'}`;
      stamp.innerHTML = `<div class="callout-main">${text}</div>${sub ? `<div class="callout-sub">${sub}</div>` : ''}`;
      layer.appendChild(stamp);
      setTimeout(() => stamp.remove(), 1200);
    }

    showChatBubble({ seat, name, text }) {
      const vis = this.seatToVisual(seat);
      const layer = $('chat-bubble-layer');
      const bubble = document.createElement('div');
      bubble.className = `chat-bubble bubble-vis-${vis}`;
      bubble.textContent = `${name}：${text}`;
      layer.appendChild(bubble);
      setTimeout(() => bubble.remove(), 3300);
    }

    showDiscardBanner({ seat, code }) {
      const banner = $('last-discard-banner');
      const players = this.snapshot ? this.snapshot.players : this.game.players;
      const who = players[seat] ? players[seat].name : '';
      banner.innerHTML = `
        <div class="banner-who">${who} 打出 ${T.tileName(code)}</div>
        <div class="tile-card tile-md">${T.getTileSVG(code)}</div>
      `;
      banner.classList.remove('hidden');
      clearTimeout(this.discardBannerTimer);
      this.discardBannerTimer = setTimeout(() => banner.classList.add('hidden'), 950);
    }

    // ==================== Modals ====================
    openChiModal(combos, onSelect) {
      const body = $('chi-options-body');
      body.innerHTML = '';
      for (const combo of combos) {
        const btn = document.createElement('button');
        btn.className = 'chi-option-btn';
        btn.innerHTML = combo.tiles
          .map(c => `<div class="tile-card tile-md">${T.getTileSVG(c)}</div>`)
          .join('');
        btn.addEventListener('click', () => {
          $('chi-modal').classList.add('hidden');
          onSelect(combo);
        });
        body.appendChild(btn);
      }
      $('chi-modal').classList.remove('hidden');
    }

    openSettlementModal(data) {
      const players = (this.snapshot && this.snapshot.players) || this.game.players;
      const modal = $('settlement-modal');

      if (data.type === 'draw') {
        $('settle-kicker').textContent = '牌山已盡';
        $('settle-title').textContent = '本局流局（莊家連莊）';
        $('settle-total-badge').textContent = '和局';
        $('settle-flowers').innerHTML = '';
        $('settle-hand').innerHTML = '<div style="padding:10px;color:#b6d1c2;font-size:13px;">剩餘最後 16 張海底牌無人食糊，莊家自動連莊。</div>';
        $('settle-fan-list').innerHTML = '';
        $('settle-ledger-box').innerHTML = '📒 本局無輸贏，原有拉莊帳目維持不變。';
      } else {
        const main = data.summaries[0];
        const loserName = main.loserSeat !== null && players[main.loserSeat] ? players[main.loserSeat].name : '';

        $('settle-kicker').textContent = main.isSelfDraw
          ? '🎉 自摸食糊（三家賠）'
          : (data.summaries.length > 1 ? `💥 一炮${data.summaries.length}響（${loserName} 出銃）` : `💥 食出銃（${loserName} 出銃）`);
        $('settle-title').textContent = data.summaries.map(s => players[s.winnerSeat].name).join('、') + ' 食糊！';
        $('settle-total-badge').textContent = `${main.evaluation ? main.evaluation.totalFan : 0} 番`;

        $('settle-flowers').innerHTML = main.flowers.length > 0
          ? '<span style="font-size:12px;color:#f5cc66;font-weight:800;margin-right:4px;">花牌</span>' +
            main.flowers.map(f => `<div class="tile-card tile-mini">${T.getTileSVG(f)}</div>`).join('')
          : '<span style="font-size:12px;color:#b6d1c2;">無花牌</span>';

        let handHtml = '';
        for (const m of main.melds) {
          handHtml += '<div class="meld-group">' +
            m.tiles.map(c => `<div class="tile-card tile-mini">${T.getTileSVG(c)}</div>`).join('') +
            '</div>';
        }
        handHtml += '<div style="display:inline-flex;flex-wrap:wrap;gap:2px;margin-left:4px;">' +
          main.concealedCodes.map(c => `<div class="tile-card tile-river">${T.getTileSVG(c)}</div>`).join('') +
          '</div>';
        $('settle-hand').innerHTML = handHtml;

        const fanItems = main.evaluation ? main.evaluation.items : [];
        $('settle-fan-list').innerHTML = fanItems
          .map(it => `<div class="fan-row"><span>${it.name}</span><span class="fan-row-val">+${it.fan} 番</span></div>`)
          .join('');

        if (data.ledgerEvents && data.ledgerEvents.length > 0) {
          $('settle-ledger-box').innerHTML =
            '<div style="font-weight:800;color:#f5cc66;margin-bottom:4px;">📒 結算與拉莊踢半記錄</div>' +
            data.ledgerEvents.map(ev => {
              let who = '';
              if (ev.type === 'kick') who = `${players[ev.kicker].name} 踢 ${players[ev.target].name}：`;
              else if (ev.type === 'direct') who = `${players[ev.loser].name} ➔ ${players[ev.winner].name}：`;
              else who = `${players[ev.creditor].name} 拉 ${players[ev.debtor].name}：`;
              return `<div class="ledger-ev-line">• <strong>${who}</strong>${ev.text}</div>`;
            }).join('');
        } else {
          $('settle-ledger-box').innerHTML = '';
        }
      }

      const scoreList = data.scores || players;
      $('settle-scores-row').innerHTML = scoreList
        .map((p, idx) => {
          const delta = data.pointDeltas[idx] || 0;
          const dClass = delta > 0 ? 'pos' : (delta < 0 ? 'neg' : '');
          const dText = delta > 0 ? `+${delta}` : (delta < 0 ? `${delta}` : '記帳/±0');
          return `
            <div class="settle-score-card">
              <div class="sc-name">${p.name}</div>
              <div class="sc-total">${p.score}</div>
              <div class="sc-delta ${dClass}">${dText}</div>
            </div>
          `;
        })
        .join('');

      const nextBtn = $('btn-next-round');
      nextBtn.textContent = (this.isOnline && !this.mp.isHost) ? '等待房主開下一局...' : '繼續下一局 ➔';

      modal.classList.remove('hidden');
    }

    openLedgerModal() {
      const snap = this.snapshot;
      const body = $('ledger-modal-body');
      const debts = snap ? (snap.ledgerDebts || []) : this.game.ledger.getAllActiveDebts();
      const players = snap ? snap.players : this.game.players;
      const rules = snap ? snap.rules : this.game.rules;

      if (debts.length === 0) {
        body.innerHTML = `
          <div class="ledger-empty">
            目前檯面暫無未結算嘅拉莊記帳。<br><br>
            <small>💡 贏家食糊後會「拉」輸家（記帳暫不找數）；若下局再贏同一家，舊帳會自動 <strong>×${rules.laMultiplier} 倍</strong> 加上新番！若輸家反勝即觸發<strong>「踢半」</strong>斬半找數。</small>
          </div>
        `;
      } else {
        body.innerHTML = debts
          .map(d => {
            const cName = players[d.creditor].name;
            const dName = players[d.debtor].name;
            const pts = d.fans * (rules.pointPerFan || 2);
            const canCashOut = d.creditor === this.mySeat;
            return `
              <div class="ledger-row">
                <div>
                  <div><strong>${cName}</strong> 拉 <strong>${dName}</strong>（拉 ${d.count}）</div>
                  <div style="font-size:12px;color:#b6d1c2;">累積記帳：<strong style="color:#f5cc66;">${d.fans} 番</strong>（約 ${pts} 分）</div>
                </div>
                ${canCashOut
                  ? `<button class="btn btn-primary" style="padding:7px 12px;font-size:12px;" data-cashout="${d.creditor}-${d.debtor}">💰 收數</button>`
                  : `<span style="font-size:11px;color:#b6d1c2;">記帳滾存中</span>`
                }
              </div>
            `;
          })
          .join('');

        body.querySelectorAll('[data-cashout]').forEach(btn => {
          btn.addEventListener('click', () => {
            const [c, d] = btn.getAttribute('data-cashout').split('-').map(Number);
            if (this.isOnline) {
              this.mp.sendAction('cashout', { creditor: c, debtor: d });
              $('ledger-modal').classList.add('hidden');
            } else {
              this.game.cashOutDebt(c, d);
              this.openLedgerModal();
            }
          });
        });
      }

      $('ledger-modal').classList.remove('hidden');
    }

    openRulesModal(tab) {
      this.activeRulesTab = tab || 'rules-basics';
      document.querySelectorAll('.rules-tabs .tab-btn').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-tab') === this.activeRulesTab);
      });
      this._renderRulesTab();
      $('rules-modal').classList.remove('hidden');
    }

    _renderRulesTab() {
      const body = $('rules-modal-body');

      if (this.activeRulesTab === 'rules-basics') {
        body.innerHTML = `
          <div class="rules-section">
            <h4>🀄 一、港式台灣牌基本玩法</h4>
            <ul>
              <li><strong>144 隻全副牌：</strong>萬、筒、索各 36 隻 + 東南西北中發白 28 隻 + 春夏秋冬梅蘭菊竹 8 隻花牌。</li>
              <li><strong>16 張起手：</strong>閒家取 16 隻牌，莊家開門取 17 隻牌；胡牌時須湊成 <strong>5 組（順子或刻子/槓）+ 1 對眼</strong>，或特殊牌型（嚦咕嚦咕、十六不搭、花糊）。</li>
              <li><strong>莊家補花「請」：</strong>開局由莊家先從尾墩補花，補完叫「請」再輪到下家順序補花。</li>
              <li><strong>加法計番：</strong>同廣東牌「翻倍」唔同，港式台牌係<strong>純加法計番</strong>（符合咩牌型就全部加埋 + 底數），所以可以輕易打出 30 番、80 番甚至過百番！</li>
              <li><strong>過水規則：</strong>有人打出你食得嘅牌而你揀「過」，喺自己下次摸牌之前唔可以再食出銃。</li>
            </ul>
          </div>
          <div class="rules-section">
            <h4>🔔 二、特色機制：「叮牌」</h4>
            <p>當手牌只差一隻即食糊（聽牌）時，可以宣告<strong>「叮」</strong>（額外 <strong>+5 番</strong>）。叮牌後手牌鎖死唔可以改牌或上碰槓；如果叮牌後一巡內即刻食糊，再額外計<strong>「即食／一發 +5 番」</strong>！</p>
          </div>
          <div class="rules-section">
            <h4>📒 三、靈魂玩法：「拉莊」與「踢半」</h4>
            <ul>
              <li><strong>拉莊（拉1、拉2…）：</strong>玩家 B 贏咗玩家 A（不論出銃或自摸），當局暫不找數，將番數記落帳簿叫<strong>「拉1」</strong>。如果下一局 B 再贏 A，舊帳自動 <strong>×1.5 倍</strong> 再加上新一局番數成為<strong>「拉2」</strong>，如雪球越滾越大！</li>
              <li><strong>踢半：</strong>如果原本被拉嘅 A 反擊贏返 B（食 B 出銃或自摸），A 就可以<strong>「踢半」</strong>——將舊帳斬一半找清，即時止蝕並反客為主！</li>
              <li><strong>收數：</strong>你隨時可以撳右上角<strong>「📒 拉踢」</strong>向欠你拉帳嘅對手即時「收數」入袋。</li>
            </ul>
          </div>
        `;
      } else if (this.activeRulesTab === 'rules-fans') {
        body.innerHTML = R.FAN_CATALOG.map(cat => `
          <div class="rules-section">
            <h4>${cat.category}</h4>
            <table class="fan-table">
              <thead><tr><th>牌型名稱</th><th>番數</th><th>說明</th></tr></thead>
              <tbody>
                ${cat.items.map(it => `
                  <tr>
                    <td><strong>${it.name}</strong></td>
                    <td class="col-fan">${it.fan}</td>
                    <td>${it.desc}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `).join('');
      } else {
        body.innerHTML = `
          <div class="rules-section">
            <h4>📱 手機操作與真人在線聯機</h4>
            <ul>
              <li><strong>選牌與聽牌預覽：</strong>輕點一隻手牌會彈起；若打出該牌可以叫糊，上方會即時顯示<strong>「🎯 叫糊牌及剩餘張數」</strong>。</li>
              <li><strong>出牌：</strong>再輕點已彈起嘅牌，或者直接<strong>向上滑動（Swipe Up）</strong>，即可乾脆打牌！</li>
              <li><strong>真人在線聯機：</strong>喺大廳撳「🌐 真人在線聯機對戰」開房取得 6 位房號，分享俾朋友入房即刻對戰（支援 2–4 人，空位自動由 AI 補上）。</li>
              <li><strong>牌檯吹水：</strong>聯機對戰時撳右上角「💬」即可發送廣東話快捷語音文字氣泡！</li>
            </ul>
          </div>
        `;
      }
    }

    openSettingsModal() {
      const r = this.game.rules;
      const body = $('settings-modal-body');
      body.innerHTML = `
        <div class="setting-item">
          <div>
            <div class="setting-label">底數（每局基本番）</div>
            <div class="setting-desc">港式台牌常見為 5 番底</div>
          </div>
          <select id="set-baseFan" class="setting-select">
            <option value="3" ${r.baseFan === 3 ? 'selected' : ''}>3 番底</option>
            <option value="5" ${r.baseFan === 5 ? 'selected' : ''}>5 番底 (正宗)</option>
            <option value="10" ${r.baseFan === 10 ? 'selected' : ''}>10 番底</option>
          </select>
        </div>
        <div class="setting-item">
          <div>
            <div class="setting-label">每番籌碼分</div>
            <div class="setting-desc">計分換算：總分 = 番數 × 每番分</div>
          </div>
          <select id="set-pointPerFan" class="setting-select">
            <option value="1" ${r.pointPerFan === 1 ? 'selected' : ''}>1 分 / 番</option>
            <option value="2" ${r.pointPerFan === 2 ? 'selected' : ''}>2 分 / 番</option>
            <option value="5" ${r.pointPerFan === 5 ? 'selected' : ''}>5 分 / 番</option>
            <option value="10" ${r.pointPerFan === 10 ? 'selected' : ''}>10 分 / 番</option>
          </select>
        </div>
        <div class="setting-item">
          <div>
            <div class="setting-label">最高番數封頂</div>
            <div class="setting-desc">港式台牌預設無限番</div>
          </div>
          <select id="set-maxFanCap" class="setting-select">
            <option value="0" ${r.maxFanCap === 0 ? 'selected' : ''}>無上限（無限番）</option>
            <option value="50" ${r.maxFanCap === 50 ? 'selected' : ''}>50 番封頂</option>
            <option value="100" ${r.maxFanCap === 100 ? 'selected' : ''}>100 番封頂</option>
          </select>
        </div>
        <div class="setting-item">
          <div>
            <div class="setting-label">啟用「拉莊與踢半」</div>
            <div class="setting-desc">連贏 1.5 倍記帳滾雪球，反勝即踢半</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-enableLaTi" ${r.enableLaTi ? 'checked' : ''}><span class="slider"></span></label>
        </div>
        <div class="setting-item">
          <div>
            <div class="setting-label">啟用「叮牌」</div>
            <div class="setting-desc">聽牌宣告 +5 番，一巡即食再 +5 番</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-enableDing" ${r.enableDing ? 'checked' : ''}><span class="slider"></span></label>
        </div>
        <div class="setting-item">
          <div>
            <div class="setting-label">嚦咕嚦咕 & 十六不搭</div>
            <div class="setting-desc">啟用港式台牌經典特殊大牌（各 40 番）</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-enableSpecial" ${r.enableLiku ? 'checked' : ''}><span class="slider"></span></label>
        </div>
        <div class="setting-item">
          <div>
            <div class="setting-label">出牌聽牌提示</div>
            <div class="setting-desc">標示「聽」字及即時顯示叫糊剩餘張數</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-showTenpaiHint" ${r.showTenpaiHint ? 'checked' : ''}><span class="slider"></span></label>
        </div>
        <div class="setting-item">
          <div>
            <div class="setting-label">廣東話叫牌配音</div>
            <div class="setting-desc">打牌、上碰槓、補花及食糊廣東話語音</div>
          </div>
          <label class="switch"><input type="checkbox" id="set-voiceEnabled" ${r.voiceEnabled ? 'checked' : ''}><span class="slider"></span></label>
        </div>
        <div class="setting-item">
          <div>
            <div class="setting-label">電腦出牌節奏</div>
            <div class="setting-desc">調整電腦 AI 嘅打牌速度</div>
          </div>
          <select id="set-aiSpeed" class="setting-select">
            <option value="fast" ${r.aiSpeed === 'fast' ? 'selected' : ''}>快手爽打</option>
            <option value="normal" ${r.aiSpeed === 'normal' ? 'selected' : ''}>正常節奏</option>
            <option value="slow" ${r.aiSpeed === 'slow' ? 'selected' : ''}>慢速休閒</option>
          </select>
        </div>
      `;
      $('settings-modal').classList.remove('hidden');
    }

    _saveSettingsFromModal() {
      const enableSpecial = $('set-enableSpecial').checked;
      this.game.updateRules({
        baseFan: Number($('set-baseFan').value),
        pointPerFan: Number($('set-pointPerFan').value),
        maxFanCap: Number($('set-maxFanCap').value),
        enableLaTi: $('set-enableLaTi').checked,
        enableDing: $('set-enableDing').checked,
        enableLiku: enableSpecial,
        enable16Odd: enableSpecial,
        showTenpaiHint: $('set-showTenpaiHint').checked,
        voiceEnabled: $('set-voiceEnabled').checked,
        aiSpeed: $('set-aiSpeed').value
      });
      this._refreshLobbyChips();
      $('settings-modal').classList.add('hidden');
      this.showToast('✅ 屋規設定已儲存');
    }
  }

  global.addEventListener('DOMContentLoaded', () => {
    HKMJ.ui = new MahjongUI();
  });
})(window);
