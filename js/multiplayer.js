/**
 * js/multiplayer.js
 * Dual-transport Real-Time Online Multiplayer Client:
 *  1) Production Mode (Node.js server/server.js): native WebSocket (/ws) with server-authoritative game engine.
 *  2) Local LAN / Zero-Install Mode (start-phone-server.ps1): HTTP JSON Room Relay (/api/room/*)
 *     where Room Host (Seat 0) runs the authoritative HKMJ.Game and pushes per-seat masked snapshots!
 *
 * Exposes one clean event API to HKMJ.UI regardless of transport!
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});

  const SERVER_STORAGE_KEY = 'hkmj_mp_server_v1';
  const PROFILE_STORAGE_KEY = 'hkmj_mp_profile_v1';

  class MultiplayerClient {
    constructor() {
      this.listeners = {};
      this.mode = null; // 'ws' | 'http_relay' | null
      this.ws = null;
      this.pollTimer = null;
      this.pollSeq = 0;

      this.baseHttpUrl = this.loadServerUrl();
      this.clientId = 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      this.roomCode = null;
      this.mySeat = 0;
      this.isHost = false;
      this.roomState = null; // { code, status, hostClientId, seats: [4] }
      this.inMatch = false;

      // Host-authoritative local game instance (ONLY used when transport is 'http_relay' and this.isHost)
      this.hostGame = null;
    }

    on(event, fn) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(fn);
    }

    emit(event, payload) {
      const fns = this.listeners[event] || [];
      for (const fn of fns) fn(payload);
    }

    loadProfile() {
      try {
        const raw = global.localStorage && global.localStorage.getItem(PROFILE_STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      return { name: '香港雀神', avatar: '🀄' };
    }

    saveProfile(profile) {
      try {
        if (global.localStorage) {
          global.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
        }
      } catch (_) {}
    }

    loadServerUrl() {
      try {
        const saved = global.localStorage && global.localStorage.getItem(SERVER_STORAGE_KEY);
        if (saved) return saved;
      } catch (_) {}
      const configured = HKMJ.Config && HKMJ.Config.DEFAULT_ONLINE_SERVER_URL;
      if (configured) return configured.replace(/\/+$/, '');
      if (global.location && /^https?:/.test(global.location.protocol) && global.location.hostname !== 'localhost') {
        return global.location.origin;
      }
      if (global.location && /^https?:/.test(global.location.protocol) && !global.Capacitor) {
        return global.location.origin;
      }
      return 'http://localhost:8088';
    }

    saveServerUrl(url) {
      const clean = (url || '').trim().replace(/\/+$/, '');
      this.baseHttpUrl = clean;
      try {
        if (global.localStorage) global.localStorage.setItem(SERVER_STORAGE_KEY, clean);
      } catch (_) {}
    }

    _toWsUrl(httpUrl) {
      const u = httpUrl.replace(/\/+$/, '');
      if (u.startsWith('https://')) return 'wss://' + u.slice(8) + '/ws';
      if (u.startsWith('http://')) return 'ws://' + u.slice(7) + '/ws';
      if (u.startsWith('ws://') || u.startsWith('wss://')) return u;
      return 'ws://' + u + '/ws';
    }

    /**
     * Probe server capabilities (/api/health) to pick WebSocket authoritative mode vs HTTP relay mode.
     */
    async _detectServerMode(httpUrl) {
      const res = await fetch(`${httpUrl}/api/health`, { method: 'GET', cache: 'no-store' });
      if (!res.ok) throw new Error(`伺服器回應異常 (${res.status})`);
      return await res.json();
    }

    /**
     * Create a new online room.
     */
    async createRoom(serverUrl, profile, rules) {
      this.disconnect();
      this.saveServerUrl(serverUrl);
      this.saveProfile(profile);

      const health = await this._detectServerMode(this.baseHttpUrl);
      if (health.transport === 'ws') {
        await this._connectWsAndSend({
          type: 'create_room',
          clientId: this.clientId,
          name: profile.name,
          avatar: profile.avatar,
          rules
        });
      } else {
        await this._createRoomHttpRelay(profile, rules);
      }
    }

    /**
     * Join an existing 6-digit room.
     */
    async joinRoom(serverUrl, roomCode, profile) {
      this.disconnect();
      this.saveServerUrl(serverUrl);
      this.saveProfile(profile);

      const code = String(roomCode || '').trim().toUpperCase();
      if (!code) throw new Error('請輸入房號');

      const health = await this._detectServerMode(this.baseHttpUrl);
      if (health.transport === 'ws') {
        await this._connectWsAndSend({
          type: 'join_room',
          clientId: this.clientId,
          roomCode: code,
          name: profile.name,
          avatar: profile.avatar
        });
      } else {
        await this._joinRoomHttpRelay(code, profile);
      }
    }

    // ==================== Transport A: Native WebSocket (Node.js Authoritative Server) ====================
    _connectWsAndSend(initialPayload) {
      return new Promise((resolve, reject) => {
        const wsUrl = this._toWsUrl(this.baseHttpUrl);
        const ws = new WebSocket(wsUrl);
        this.ws = ws;
        this.mode = 'ws';
        let settled = false;

        const timeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            ws.close();
            reject(new Error('連線逾時，請檢查伺服器網址'));
          }
        }, 6000);

        ws.onopen = () => {
          ws.send(JSON.stringify(initialPayload));
        };

        ws.onerror = () => {
          if (!settled) {
            clearTimeout(timeout);
            settled = true;
            reject(new Error('無法連接 WebSocket 伺服器'));
          }
        };

        ws.onclose = () => {
          if (this.ws === ws) {
            this.ws = null;
            if (this.roomCode) {
              this.emit('disconnected', '已中斷與房間伺服器的連線');
            }
          }
        };

        ws.onmessage = ev => {
          let msg;
          try { msg = JSON.parse(ev.data); } catch (_) { return; }

          if (!settled) {
            if (msg.type === 'room_joined') {
              clearTimeout(timeout);
              settled = true;
              this.roomCode = msg.room.code;
              this.mySeat = msg.seat;
              this.isHost = msg.room.hostClientId === this.clientId;
              this.roomState = msg.room;
              this.emit('room_update', { room: msg.room, mySeat: this.mySeat, isHost: this.isHost });
              resolve(msg);
              return;
            }
            if (msg.type === 'error') {
              clearTimeout(timeout);
              settled = true;
              reject(new Error(msg.message || '操作失敗'));
              return;
            }
          }

          this._handleServerMessage(msg);
        };
      });
    }

    _handleServerMessage(msg) {
      switch (msg.type) {
        case 'room_update':
          this.roomState = msg.room;
          this.isHost = msg.room.hostClientId === this.clientId;
          this.emit('room_update', { room: msg.room, mySeat: this.mySeat, isHost: this.isHost });
          break;
        case 'match_started':
          this.inMatch = true;
          this.emit('match_started', { mySeat: this.mySeat, room: this.roomState });
          break;
        case 'game_snapshot':
          this.inMatch = true;
          this.emit('snapshot', msg.snapshot);
          break;
        case 'callout':
          this.emit('callout', msg.callout);
          break;
        case 'discard':
          this.emit('discard', msg.discard);
          break;
        case 'toast':
          this.emit('toast', msg.message);
          break;
        case 'round_over':
          this.emit('round_over', msg.data);
          break;
        case 'chat':
          this.emit('chat', msg.chat);
          break;
        case 'error':
          this.emit('toast', '⚠️ ' + (msg.message || '連線錯誤'));
          break;
      }
    }

    // ==================== Transport B: Local LAN HTTP Room Relay (PowerShell Zero-Install) ====================
    async _postJson(path, body) {
      const res = await fetch(`${this.baseHttpUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || `請求失敗 (${res.status})`);
      return data;
    }

    async _createRoomHttpRelay(profile, rules) {
      this.mode = 'http_relay';
      const data = await this._postJson('/api/room/create', {
        clientId: this.clientId,
        name: profile.name,
        avatar: profile.avatar,
        rules
      });
      this.roomCode = data.room.code;
      this.mySeat = data.seat;
      this.isHost = true;
      this.roomState = data.room;
      this.pollSeq = data.seq || 0;
      this.emit('room_update', { room: data.room, mySeat: this.mySeat, isHost: true });
      this._startPolling();
    }

    async _joinRoomHttpRelay(code, profile) {
      this.mode = 'http_relay';
      const data = await this._postJson('/api/room/join', {
        roomCode: code,
        clientId: this.clientId,
        name: profile.name,
        avatar: profile.avatar
      });
      this.roomCode = data.room.code;
      this.mySeat = data.seat;
      this.isHost = data.room.hostClientId === this.clientId;
      this.roomState = data.room;
      this.pollSeq = data.seq || 0;
      this.emit('room_update', { room: data.room, mySeat: this.mySeat, isHost: this.isHost });
      this._startPolling();
    }

    _startPolling() {
      this._stopPolling();
      const pollOnce = async () => {
        if (!this.roomCode || this.mode !== 'http_relay') return;
        try {
          const url = `${this.baseHttpUrl}/api/room/poll?room=${encodeURIComponent(this.roomCode)}&client=${encodeURIComponent(this.clientId)}&since=${this.pollSeq}`;
          const res = await fetch(url, { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (data.room) {
              const prevCount = this.roomState ? this.roomState.seats.filter(Boolean).length : 0;
              const nextCount = data.room.seats.filter(Boolean).length;
              this.roomState = data.room;
              this.isHost = data.room.hostClientId === this.clientId;
              if (prevCount !== nextCount) {
                this.emit('room_update', { room: data.room, mySeat: this.mySeat, isHost: this.isHost });
              }
            }
            if (Array.isArray(data.events) && data.events.length > 0) {
              for (const ev of data.events) {
                this.pollSeq = Math.max(this.pollSeq, ev.seq);
                this._handleRelayEvent(ev.payload);
              }
            }
          }
        } catch (_) {
          // Transient poll hiccup — will retry next tick
        }
        if (this.roomCode && this.mode === 'http_relay') {
          this.pollTimer = setTimeout(pollOnce, 220);
        }
      };
      this.pollTimer = setTimeout(pollOnce, 180);
    }

    _stopPolling() {
      if (this.pollTimer) {
        clearTimeout(this.pollTimer);
        this.pollTimer = null;
      }
    }

    async _relaySend(target, payload) {
      if (!this.roomCode) return;
      try {
        await this._postJson('/api/room/send', {
          roomCode: this.roomCode,
          clientId: this.clientId,
          target: target || 'all',
          payload
        });
      } catch (_) {}
    }

    _handleRelayEvent(msg) {
      if (!msg || !msg.type) return;

      // Host receives guest player actions and feeds them into authoritative this.hostGame
      if (this.isHost && msg.type === 'guest_action' && this.hostGame) {
        this._executeHostGameAction(msg.seat, msg.action, msg.data);
        return;
      }

      // Guest (or Host for broadcast chat/toast) handles standard server messages
      if (!this.isHost || msg.type === 'chat' || msg.type === 'room_update') {
        this._handleServerMessage(msg);
      }
    }

    _initHostAuthoritativeGame(rules) {
      if (this.hostGame) this.hostGame.clearTimers();
      const g = new HKMJ.Game({ rules: rules || HKMJ.Rules.loadRules() });
      this.hostGame = g;

      const aiDefaults = [
        { name: '你（雀神）', avatar: '🀄' },
        { name: '旺角阿強 (AI)', avatar: '😎' },
        { name: '雀聖發哥 (AI)', avatar: '👴' },
        { name: '十三姨 (AI)', avatar: '👩' }
      ];
      const seatConfigs = [];
      for (let i = 0; i < 4; i++) {
        const s = this.roomState && this.roomState.seats[i];
        if (s) {
          seatConfigs.push({ isHuman: true, name: s.name, avatar: s.avatar });
        } else {
          seatConfigs.push({ isHuman: false, name: aiDefaults[i].name, avatar: aiDefaults[i].avatar });
        }
      }
      g.configureSeats(seatConfigs);

      // Push masked snapshots to every human seat on every state change!
      g.on('state', () => {
        // Update host UI directly
        this.emit('snapshot', g.getMaskedSnapshot(this.mySeat));
        // Send each guest their own masked snapshot
        if (this.roomState) {
          for (let s = 0; s < 4; s++) {
            const seatInfo = this.roomState.seats[s];
            if (seatInfo && seatInfo.clientId !== this.clientId) {
              this._relaySend(seatInfo.clientId, {
                type: 'game_snapshot',
                snapshot: g.getMaskedSnapshot(s)
              });
            }
          }
        }
      });

      g.on('callout', c => {
        this.emit('callout', c);
        this._relaySend('others', { type: 'callout', callout: c });
      });

      g.on('discard', d => {
        this.emit('discard', d);
        this._relaySend('others', { type: 'discard', discard: d });
      });

      g.on('toast', msg => {
        this.emit('toast', msg);
        this._relaySend('others', { type: 'toast', message: msg });
      });

      g.on('round_over', data => {
        this.emit('round_over', data);
        this._relaySend('others', { type: 'round_over', data });
      });

      this.inMatch = true;
      this.emit('match_started', { mySeat: this.mySeat, room: this.roomState });
      this._relaySend('others', { type: 'match_started' });
      g.startNewMatch();
    }

    _executeHostGameAction(seat, action, data) {
      const g = this.hostGame;
      if (!g) return;
      switch (action) {
        case 'discard':
          g.playerDiscard(seat, data.tileId, !!data.declareDing);
          break;
        case 'zimo':
          g.playerDeclareZimo(seat);
          break;
        case 'self_kong':
          g.playerSelfKong(seat, data.kongInfo);
          break;
        case 'claim':
          g.playerClaimAction(seat, data.claimAction, data.chiCombo || null);
          break;
        case 'cashout':
          if (data.creditor === seat) g.cashOutDebt(data.creditor, data.debtor);
          break;
        case 'next_round':
          if (seat === 0) g.nextRound();
          break;
      }
    }

    // ==================== Unified Outbound Commands ====================
    startMatch(rules) {
      if (!this.isHost) return;
      if (this.mode === 'ws' && this.ws) {
        this.ws.send(JSON.stringify({ type: 'start_match', rules }));
      } else if (this.mode === 'http_relay') {
        this._initHostAuthoritativeGame(rules);
      }
    }

    sendAction(action, data) {
      if (this.mode === 'ws' && this.ws) {
        this.ws.send(JSON.stringify({ type: 'player_action', action, data: data || {} }));
      } else if (this.mode === 'http_relay') {
        if (this.isHost && this.hostGame) {
          this._executeHostGameAction(this.mySeat, action, data || {});
        } else {
          const hostId = this.roomState && this.roomState.hostClientId;
          if (hostId) {
            this._relaySend(hostId, {
              type: 'guest_action',
              seat: this.mySeat,
              action,
              data: data || {}
            });
          }
        }
      }
    }

    sendChat(text) {
      const clean = String(text || '').trim().slice(0, 60);
      if (!clean) return;
      const seatInfo = this.roomState && this.roomState.seats[this.mySeat];
      const chat = {
        seat: this.mySeat,
        name: seatInfo ? seatInfo.name : '玩家',
        text: clean,
        ts: Date.now()
      };
      if (this.mode === 'ws' && this.ws) {
        this.ws.send(JSON.stringify({ type: 'chat', text: clean }));
      } else if (this.mode === 'http_relay') {
        this.emit('chat', chat);
        this._relaySend('others', { type: 'chat', chat });
      }
    }

    disconnect() {
      this._stopPolling();
      if (this.hostGame) {
        this.hostGame.clearTimers();
        this.hostGame = null;
      }
      if (this.ws) {
        try { this.ws.close(); } catch (_) {}
        this.ws = null;
      }
      this.mode = null;
      this.roomCode = null;
      this.roomState = null;
      this.inMatch = false;
      this.isHost = false;
    }
  }

  // Native Capacitor Haptics wrapper (with browser vibration fallback)
  const Haptics = {
    tap() {
      try {
        const cap = global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.Haptics;
        if (cap && cap.impact) { cap.impact({ style: 'LIGHT' }); return; }
        if (global.navigator && global.navigator.vibrate) global.navigator.vibrate(12);
      } catch (_) {}
    },
    impact() {
      try {
        const cap = global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.Haptics;
        if (cap && cap.impact) { cap.impact({ style: 'MEDIUM' }); return; }
        if (global.navigator && global.navigator.vibrate) global.navigator.vibrate(28);
      } catch (_) {}
    },
    win() {
      try {
        const cap = global.Capacitor && global.Capacitor.Plugins && global.Capacitor.Plugins.Haptics;
        if (cap && cap.notification) { cap.notification({ type: 'SUCCESS' }); return; }
        if (global.navigator && global.navigator.vibrate) global.navigator.vibrate([40, 40, 80]);
      } catch (_) {}
    }
  };

  HKMJ.Multiplayer = MultiplayerClient;
  HKMJ.Haptics = Haptics;
})(window);
