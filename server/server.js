/**
 * server/server.js
 * Production Node.js Authoritative WebSocket Multiplayer Server for 雀神港式台牌.
 *
 * - Serves the static web game (HTML/CSS/JS) over HTTP
 * - Exposes GET /api/health -> { ok: true, transport: "ws" }
 * - Handles real-time WebSocket rooms at /ws (6-digit room codes, 1-4 humans + AI backfill)
 * - Runs HKMJ.Game authoritatively on the server and sends anti-cheat masked snapshots per seat!
 *
 * Run locally: npm install && npm run server
 * Deploy free: Render / Railway / Fly.io (see render.yaml & Dockerfile)
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

// Load the exact same universal HKMJ game modules used by the client!
const ROOT = path.resolve(__dirname, '..');
require(path.join(ROOT, 'js', 'tiles.js'));
require(path.join(ROOT, 'js', 'rules.js'));
require(path.join(ROOT, 'js', 'evaluator.js'));
require(path.join(ROOT, 'js', 'ai.js'));
require(path.join(ROOT, 'js', 'game.js'));

const HKMJ = global.HKMJ;
const PORT = Number(process.env.PORT || 8088);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.ico':  'image/x-icon'
};

// Active rooms: Map<roomCode, Room>
const rooms = new Map();

function generateRoomCode() {
  for (let i = 0; i < 30; i++) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-6);
}

function serializeRoom(room) {
  return {
    code: room.code,
    status: room.status,
    hostClientId: room.hostClientId,
    seats: room.seats.map(s => (s ? {
      clientId: s.clientId,
      name: s.name,
      avatar: s.avatar,
      connected: !!(s.ws && s.ws.readyState === 1)
    } : null))
  };
}

function sendJson(ws, obj) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(obj));
  }
}

function broadcastRoom(room, obj) {
  for (const s of room.seats) {
    if (s && s.ws) sendJson(s.ws, obj);
  }
}

function pushSnapshots(room) {
  if (!room.game) return;
  for (let i = 0; i < 4; i++) {
    const s = room.seats[i];
    if (s && s.ws) {
      sendJson(s.ws, {
        type: 'game_snapshot',
        snapshot: room.game.getMaskedSnapshot(i)
      });
    }
  }
}

function startRoomMatch(room, rules) {
  if (room.game) room.game.clearTimers();
  const game = new HKMJ.Game({ headless: true, rules: rules || room.rules });
  room.game = game;
  room.status = 'playing';

  const aiNames = [
    { name: '雀神 (AI)', avatar: '🀄' },
    { name: '旺角阿強 (AI)', avatar: '😎' },
    { name: '雀聖發哥 (AI)', avatar: '👴' },
    { name: '十三姨 (AI)', avatar: '👩' }
  ];

  const seatConfigs = [];
  for (let i = 0; i < 4; i++) {
    if (room.seats[i]) {
      seatConfigs.push({ isHuman: true, name: room.seats[i].name, avatar: room.seats[i].avatar });
    } else {
      seatConfigs.push({ isHuman: false, name: aiNames[i].name, avatar: aiNames[i].avatar });
    }
  }
  game.configureSeats(seatConfigs);

  game.on('state', () => pushSnapshots(room));
  game.on('callout', callout => broadcastRoom(room, { type: 'callout', callout }));
  game.on('discard', discard => broadcastRoom(room, { type: 'discard', discard }));
  game.on('toast', message => broadcastRoom(room, { type: 'toast', message }));
  game.on('round_over', data => broadcastRoom(room, { type: 'round_over', data }));

  broadcastRoom(room, { type: 'match_started', room: serializeRoom(room) });
  game.startNewMatch();
}

// ==================== HTTP Server (Static + Health) ====================
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (urlObj.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      transport: 'ws',
      activeRooms: rooms.size,
      version: '1.0.0'
    }));
    return;
  }

  let rel = decodeURIComponent(urlObj.pathname).replace(/^\/+/, '');
  if (!rel) rel = 'index.html';
  const fullPath = path.resolve(ROOT, rel);

  if (!fullPath.startsWith(ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

// ==================== WebSocket Server (/ws) ====================
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', ws => {
  let boundRoom = null;
  let boundSeat = -1;
  let boundClientId = null;

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch (_) { return; }

    if (msg.type === 'create_room') {
      const code = generateRoomCode();
      const clientId = String(msg.clientId || ('u_' + Date.now()));
      const room = {
        code,
        status: 'waiting',
        hostClientId: clientId,
        rules: msg.rules || HKMJ.Rules.DEFAULT_RULES,
        seats: [
          { clientId, name: String(msg.name || '房主').slice(0, 12), avatar: msg.avatar || '🀄', ws },
          null, null, null
        ],
        game: null,
        updatedAt: Date.now()
      };
      rooms.set(code, room);
      boundRoom = room;
      boundSeat = 0;
      boundClientId = clientId;

      sendJson(ws, { type: 'room_joined', seat: 0, room: serializeRoom(room) });
      return;
    }

    if (msg.type === 'join_room') {
      const code = String(msg.roomCode || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendJson(ws, { type: 'error', message: `搵唔到房號 ${code}，請確認房號是否正確` });
        return;
      }

      const clientId = String(msg.clientId || ('u_' + Date.now()));
      // Reconnect check
      let seatIdx = room.seats.findIndex(s => s && s.clientId === clientId);
      if (seatIdx !== -1) {
        room.seats[seatIdx].ws = ws;
      } else {
        if (room.status !== 'waiting') {
          sendJson(ws, { type: 'error', message: '呢間房已經開咗局啦！' });
          return;
        }
        seatIdx = room.seats.findIndex(s => s === null);
        if (seatIdx === -1) {
          sendJson(ws, { type: 'error', message: '房間已滿 4 人！' });
          return;
        }
        room.seats[seatIdx] = {
          clientId,
          name: String(msg.name || `雀友${seatIdx + 1}`).slice(0, 12),
          avatar: msg.avatar || '😎',
          ws
        };
      }

      boundRoom = room;
      boundSeat = seatIdx;
      boundClientId = clientId;
      room.updatedAt = Date.now();

      sendJson(ws, { type: 'room_joined', seat: seatIdx, room: serializeRoom(room) });
      broadcastRoom(room, { type: 'room_update', room: serializeRoom(room) });

      if (room.game) {
        sendJson(ws, { type: 'game_snapshot', snapshot: room.game.getMaskedSnapshot(seatIdx) });
      }
      return;
    }

    if (!boundRoom || boundSeat < 0) return;
    boundRoom.updatedAt = Date.now();

    if (msg.type === 'start_match') {
      if (boundRoom.hostClientId !== boundClientId) return;
      startRoomMatch(boundRoom, msg.rules);
      return;
    }

    if (msg.type === 'chat') {
      const seatObj = boundRoom.seats[boundSeat];
      broadcastRoom(boundRoom, {
        type: 'chat',
        chat: {
          seat: boundSeat,
          name: seatObj ? seatObj.name : '玩家',
          text: String(msg.text || '').trim().slice(0, 60),
          ts: Date.now()
        }
      });
      return;
    }

    if (msg.type === 'player_action' && boundRoom.game) {
      const g = boundRoom.game;
      const d = msg.data || {};
      switch (msg.action) {
        case 'discard':
          g.playerDiscard(boundSeat, d.tileId, !!d.declareDing);
          break;
        case 'zimo':
          g.playerDeclareZimo(boundSeat);
          break;
        case 'self_kong':
          g.playerSelfKong(boundSeat, d.kongInfo);
          break;
        case 'claim':
          g.playerClaimAction(boundSeat, d.claimAction, d.chiCombo || null);
          break;
        case 'cashout':
          if (d.creditor === boundSeat) g.cashOutDebt(d.creditor, d.debtor);
          break;
        case 'next_round':
          if (boundRoom.hostClientId === boundClientId) g.nextRound();
          break;
      }
    }
  });

  ws.on('close', () => {
    if (!boundRoom || boundSeat < 0) return;
    const seatObj = boundRoom.seats[boundSeat];
    if (seatObj && seatObj.ws === ws) {
      if (boundRoom.status === 'waiting') {
        boundRoom.seats[boundSeat] = null;
        // Reassign host if needed
        if (boundRoom.hostClientId === boundClientId) {
          const next = boundRoom.seats.find(Boolean);
          if (next) boundRoom.hostClientId = next.clientId;
          else rooms.delete(boundRoom.code);
        }
        if (rooms.has(boundRoom.code)) {
          broadcastRoom(boundRoom, { type: 'room_update', room: serializeRoom(boundRoom) });
        }
      } else {
        seatObj.ws = null;
        broadcastRoom(boundRoom, { type: 'toast', message: `⚠️ ${seatObj.name} 暫時斷線` });
      }
    }
  });
});

// Periodic cleanup of idle rooms (> 2 hours)
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [code, room] of rooms.entries()) {
    if (room.updatedAt < cutoff) {
      if (room.game) room.game.clearTimers();
      rooms.delete(code);
    }
  }
}, 15 * 60 * 1000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🀄 雀神港式台牌 線上聯機伺服器已啟動: http://0.0.0.0:${PORT} (WebSocket: /ws)`);
});
