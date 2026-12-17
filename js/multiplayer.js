/**
 * js/multiplayer.js
 * Tri-Transport Real-Time Online Multiplayer Client:
 *  1) Global P2P Mode (DEFAULT — WebRTC via PeerJS):
 *     ZERO server hosting, ZERO credit card, works across 4 players on different Wi-Fi / 4G / 5G networks
 *     on Android APK, iOS IPA, and Web! Room Host runs the authoritative HKMJ.Game engine and sends
 *     anti-cheat masked snapshots directly over encrypted WebRTC DataChannels.
 *  2) Production WebSocket Mode (Node.js server/server.js): native /ws authoritative server.
 *  3) Local LAN Mode (start-phone-server.ps1): HTTP JSON Room Relay (/api/room/*).
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});

  const SERVER_STORAGE_KEY = 'hkmj_mp_server_v1';
  const PROFILE_STORAGE_KEY = 'hkmj_mp_profile_v1';
  const PEER_PREFIX = 'hkmj16-';

  const ICE_CONFIG = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ]
  };

  class MultiplayerClient {
    constructor() {
      this.listeners = {};
      this.mode = null; // 'p2p' | 'ws' | 'http_relay' | null
      this.ws = null;
      this.pollTimer = null;
      this.pollSeq = 0;

      // WebRTC PeerJS state
      this.peer = null;
      this.p2pConns = new Map(); // host: clientId -> DataConnection
      this.p2pHostConn = null;   // guest: DataConnection to host
      this.pingTimer = null;

      this.baseHttpUrl = this.loadServerUrl();
      this.clientId = 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      this.roomCode = null;
      this.mySeat = 0;
      this.isHost = false;
      this.roomState = null; // { code, status, hostClientId, seats: [4] }
      this.inMatch = false;

      // Host-authoritative game engine (used by P2P host & HTTP relay host)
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

    async _detectServerMode(httpUrl) {
      const res = await fetch(`${httpUrl}/api/health`, { method: 'GET', cache: 'no-store' });
      if (!res.ok) throw new Error(`伺服器回應異常 (${res.status})`);
      return await res.json();
    }

    /**
     * Create a new online room.
     * transportPref: 'p2p' (global free cross-network default) | 'server' (custom/LAN server)
     */
    async createRoom(transportPref, serverUrl, profile, rules) {
      this.disconnect();
      this.saveProfile(profile);

      if (transportPref === 'p2p') {
        await this._createRoomP2P(profile, rules);
        return;
      }

      this.saveServerUrl(serverUrl);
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
    async joinRoom(transportPref, serverUrl, roomCode, profile) {
      this.disconnect();
      this.saveProfile(profile);

      const code = String(roomCode || '').trim().toUpperCase();
      if (!code) throw new Error('請輸入 6 位房號');

      if (transportPref === 'p2p') {
        await this._joinRoomP2P(code, profile);
        return;
      }

      this.saveServerUrl(serverUrl);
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

    // ==================== Transport 1: Global Free WebRTC P2P (PeerJS) ====================
    _createRoomP2P(profile, rules) {
      if (typeof global.Peer === 'undefined') {
        return Promise.reject(new Error('P2P 連線模組未載入，請重新整理頁面'));
      }

      return new Promise((resolve, reject) => {
        const tryOpen = attempt => {
          const code = String(Math.floor(100000 + Math.random() * 900000));
          const peerId = PEER_PREFIX + code;
          const peer = new global.Peer(peerId, { config: ICE_CONFIG, debug: 0 });
          let settled = false;

          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              try { peer.destroy(); } catch (_) {}
              reject(new Error('連接全球 P2P 信令逾時，請檢查網絡連線'));
            }
          }, 10000);

          peer.on('open', () => {
            if (settled) return;
            clearTimeout(timer);
            settled = true;

            this.mode = 'p2p';
            this.peer = peer;
            this.roomCode = code;
            this.mySeat = 0;
            this.isHost = true;
            this.roomState = {
              code,
              status: 'waiting',
              hostClientId: this.clientId,
              seats: [
                { clientId: this.clientId, name: profile.name, avatar: profile.avatar, connected: true },
                null, null, null
              ]
            };

            peer.on('connection', conn => this._onP2PIncomingGuest(conn));
            this._startP2PHeartbeat();
            this.emit('room_update', { room: this.roomState, mySeat: 0, isHost: true });
            resolve({ room: this.roomState, seat: 0 });
          });

          peer.on('error', err => {
            if (!settled) {
              clearTimeout(timer);
              try { peer.destroy(); } catch (_) {}
              if (err && err.type === 'unavailable-id' && attempt < 4) {
                tryOpen(attempt + 1);
                return;
              }
              settled = true;
              reject(new Error('建立全球房間失敗：' + (err && err.message ? err.message : '網絡異常')));
            }
          });
        };

        tryOpen(0);
      });
    }

    _onP2PIncomingGuest(conn) {
      let guestClientId = null;
      let guestSeat = -1;

      conn.on('data', msg => {
        if (!msg || !msg.type) return;
        if (msg.type === 'ping') return;

        if (msg.type === 'p2p_join') {
          const cid = String(msg.clientId || ('g_' + Date.now()));
          const name = String(msg.name || '雀友').slice(0, 12);
          const avatar = msg.avatar || '😎';

          // Check reconnect first
          let seatIdx = this.roomState.seats.findIndex(s => s && s.clientId === cid);
          if (seatIdx === -1) {
            if (this.roomState.status !== 'waiting') {
              conn.send({ type: 'error', message: '呢間房已經開咗局啦！' });
              setTimeout(() => { try { conn.close(); } catch (_) {} }, 300);
              return;
            }
            seatIdx = this.roomState.seats.findIndex(s => s === null);
            if (seatIdx === -1) {
              conn.send({ type: 'error', message: '房間已滿 4 人！' });
              setTimeout(() => { try { conn.close(); } catch (_) {} }, 300);
              return;
            }
            this.roomState.seats[seatIdx] = { clientId: cid, name, avatar, connected: true };
          } else {
            this.roomState.seats[seatIdx].connected = true;
          }

          guestClientId = cid;
          guestSeat = seatIdx;
          this.p2pConns.set(cid, conn);

          conn.send({ type: 'room_joined', seat: seatIdx, room: this.roomState });
          this._p2pBroadcast({ type: 'room_update', room: this.roomState });
          this.emit('room_update', { room: this.roomState, mySeat: 0, isHost: true });

          if (this.hostGame) {
            conn.send({ type: 'game_snapshot', snapshot: this.hostGame.getMaskedSnapshot(seatIdx) });
          }
          return;
        }

        if (msg.type === 'guest_action' && this.hostGame && guestSeat >= 0) {
          this._executeHostGameAction(guestSeat, msg.action, msg.data || {});
          return;
        }

        if (msg.type === 'chat' && guestSeat >= 0) {
          const seatObj = this.roomState.seats[guestSeat];
          const chat = {
            seat: guestSeat,
            name: seatObj ? seatObj.name : '雀友',
            text: String(msg.text || '').trim().slice(0, 60),
            ts: Date.now()
          };
          this.emit('chat', chat);
          this._p2pBroadcast({ type: 'chat', chat });
        }
      });

      conn.on('close', () => {
        if (!guestClientId || !this.roomState) return;
        this.p2pConns.delete(guestClientId);
        const sIdx = this.roomState.seats.findIndex(s => s && s.clientId === guestClientId);
        if (sIdx !== -1) {
          if (this.roomState.status === 'waiting') {
            this.roomState.seats[sIdx] = null;
            this._p2pBroadcast({ type: 'room_update', room: this.roomState });
            this.emit('room_update', { room: this.roomState, mySeat: 0, isHost: true });
          } else {
            this.roomState.seats[sIdx].connected = false;
            const note = `⚠️ ${this.roomState.seats[sIdx].name} 暫時斷線`;
            this.emit('toast', note);
            this._p2pBroadcast({ type: 'toast', message: note });
          }
        }
      });
    }

    _joinRoomP2P(code, profile) {
      if (typeof global.Peer === 'undefined') {
        return Promise.reject(new Error('P2P 連線模組未載入，請重新整理頁面'));
      }

      return new Promise((resolve, reject) => {
        const peer = new global.Peer(undefined, { config: ICE_CONFIG, debug: 0 });
        let settled = false;

        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try { peer.destroy(); } catch (_) {}
            reject(new Error(`連唔到房號 ${code}（請確認房主開咗房而且無揀錯模式）`));
          }
        }, 12000);

        peer.on('open', () => {
          const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
          this.peer = peer;
          this.p2pHostConn = conn;
          this.mode = 'p2p';

          conn.on('open', () => {
            conn.send({
              type: 'p2p_join',
              clientId: this.clientId,
              name: profile.name,
              avatar: profile.avatar
            });
            this._startP2PHeartbeat();
          });

          conn.on('data', msg => {
            if (!msg || !msg.type || msg.type === 'ping') return;

            if (!settled) {
              if (msg.type === 'room_joined') {
                clearTimeout(timer);
                settled = true;
                this.roomCode = msg.room.code;
                this.mySeat = msg.seat;
                this.isHost = false;
                this.roomState = msg.room;
                this.emit('room_update', { room: msg.room, mySeat: this.mySeat, isHost: false });
                resolve(msg);
                return;
              }
              if (msg.type === 'error') {
                clearTimeout(timer);
                settled = true;
                try { peer.destroy(); } catch (_) {}
                reject(new Error(msg.message || '加入房間失敗'));
                return;
              }
            }

            this._handleServerMessage(msg);
          });

          conn.on('close', () => {
            if (this.p2pHostConn === conn && this.roomCode) {
              this.emit('disconnected', '已中斷與房主嘅連線');
            }
          });

          conn.on('error', err => {
            if (!settled) {
              clearTimeout(timer);
              settled = true;
              try { peer.destroy(); } catch (_) {}
              reject(new Error('P2P 連線失敗：' + (err && err.message ? err.message : '未能連通')));
            }
          });
        });

        peer.on('error', err => {
          if (!settled) {
            clearTimeout(timer);
            settled = true;
            try { peer.destroy(); } catch (_) {}
            if (err && err.type === 'peer-unavailable') {
              reject(new Error(`搵唔到房號 ${code}，請確認房號是否正確`));
            } else {
              reject(new Error('無法連接全球聯機網絡：' + (err && err.message ? err.message : '')));
            }
          }
        });
      });
    }

    _p2pSend(clientId, obj) {
      const conn = this.p2pConns.get(clientId);
      if (conn && conn.open) {
        try { conn.send(obj); } catch (_) {}
      }
    }

    _p2pBroadcast(obj) {
      for (const conn of this.p2pConns.values()) {
        if (conn && conn.open) {
          try { conn.send(obj); } catch (_) {}
        }
      }
    }

    _startP2PHeartbeat() {
      this._stopP2PHeartbeat();
      this.pingTimer = setInterval(() => {
        if (this.mode !== 'p2p') return;
        if (this.isHost) {
          this._p2pBroadcast({ type: 'ping' });
        } else if (this.p2pHostConn && this.p2pHostConn.open) {
          try { this.p2pHostConn.send({ type: 'ping' }); } catch (_) {}
        }
      }, 12000);
    }

    _stopP2PHeartbeat() {
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    }

    // ==================== Transport 2: Native WebSocket (Node.js Authoritative Server) ====================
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

        ws.onopen = () => ws.send(JSON.stringify(initialPayload));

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

    // ==================== Transport 3: Local LAN HTTP Room Relay (PowerShell Zero-Install) ====================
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
        } catch (_) {}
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
      if (this.isHost && msg.type === 'guest_action' && this.hostGame) {
        this._executeHostGameAction(msg.seat, msg.action, msg.data);
        return;
      }
      if (!this.isHost || msg.type === 'chat' || msg.type === 'room_update') {
        this._handleServerMessage(msg);
      }
    }

    // ==================== Shared Host-Authoritative Engine (P2P & HTTP Relay) ====================
    _sendToGuest(clientId, obj) {
      if (this.mode === 'p2p') this._p2pSend(clientId, obj);
      else if (this.mode === 'http_relay') this._relaySend(clientId, obj);
    }

    _broadcastToOthers(obj) {
      if (this.mode === 'p2p') this._p2pBroadcast(obj);
      else if (this.mode === 'http_relay') this._relaySend('others', obj);
    }

    _initHostAuthoritativeGame(rules) {
      if (this.hostGame) this.hostGame.clearTimers();
      if (this.roomState) this.roomState.status = 'playing';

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
        if (s) seatConfigs.push({ isHuman: true, name: s.name, avatar: s.avatar });
        else seatConfigs.push({ isHuman: false, name: aiDefaults[i].name, avatar: aiDefaults[i].avatar });
      }
      g.configureSeats(seatConfigs);

      g.on('state', () => {
        this.emit('snapshot', g.getMaskedSnapshot(this.mySeat));
        if (this.roomState) {
          for (let s = 0; s < 4; s++) {
            const seatInfo = this.roomState.seats[s];
            if (seatInfo && seatInfo.clientId !== this.clientId) {
              this._sendToGuest(seatInfo.clientId, {
                type: 'game_snapshot',
                snapshot: g.getMaskedSnapshot(s)
              });
            }
          }
        }
      });

      g.on('callout', c => {
        this.emit('callout', c);
        this._broadcastToOthers({ type: 'callout', callout: c });
      });

      g.on('discard', d => {
        this.emit('discard', d);
        this._broadcastToOthers({ type: 'discard', discard: d });
      });

      g.on('toast', msg => {
        this.emit('toast', msg);
        this._broadcastToOthers({ type: 'toast', message: msg });
      });

      g.on('round_over', data => {
        this.emit('round_over', data);
        this._broadcastToOthers({ type: 'round_over', data });
      });

      this.inMatch = true;
      this.emit('match_started', { mySeat: this.mySeat, room: this.roomState });
      this._broadcastToOthers({ type: 'match_started' });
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
      } else if (this.mode === 'p2p' || this.mode === 'http_relay') {
        this._initHostAuthoritativeGame(rules);
      }
    }

    sendAction(action, data) {
      if (this.mode === 'ws' && this.ws) {
        this.ws.send(JSON.stringify({ type: 'player_action', action, data: data || {} }));
      } else if (this.mode === 'p2p') {
        if (this.isHost && this.hostGame) {
          this._executeHostGameAction(this.mySeat, action, data || {});
        } else if (this.p2pHostConn && this.p2pHostConn.open) {
          this.p2pHostConn.send({ type: 'guest_action', action, data: data || {} });
        }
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
      } else if (this.mode === 'p2p') {
        if (this.isHost) {
          this.emit('chat', chat);
          this._p2pBroadcast({ type: 'chat', chat });
        } else if (this.p2pHostConn && this.p2pHostConn.open) {
          this.p2pHostConn.send({ type: 'chat', text: clean });
        }
      } else if (this.mode === 'http_relay') {
        this.emit('chat', chat);
        this._relaySend('others', { type: 'chat', chat });
      }
    }

    disconnect() {
      this._stopPolling();
      this._stopP2PHeartbeat();
      if (this.hostGame) {
        this.hostGame.clearTimers();
        this.hostGame = null;
      }
      if (this.ws) {
        try { this.ws.close(); } catch (_) {}
        this.ws = null;
      }
      for (const conn of this.p2pConns.values()) {
        try { conn.close(); } catch (_) {}
      }
      this.p2pConns.clear();
      if (this.p2pHostConn) {
        try { this.p2pHostConn.close(); } catch (_) {}
        this.p2pHostConn = null;
      }
      if (this.peer) {
        try { this.peer.destroy(); } catch (_) {}
        this.peer = null;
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
