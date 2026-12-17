/**
 * tests/test_ws_server.js
 * Automated end-to-end test for server/server.js (Node.js Authoritative WebSocket Server).
 */
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const PORT = 8099;

const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
  env: Object.assign({}, process.env, { PORT: String(PORT) }),
  stdio: ['ignore', 'pipe', 'pipe']
});

srv.stderr.on('data', d => process.stderr.write(d));

const timeout = setTimeout(() => {
  console.error('FAIL: WebSocket server test timed out');
  srv.kill();
  process.exit(1);
}, 10000);

async function run() {
  await new Promise(r => setTimeout(r, 700));

  const healthRes = await fetch(`http://127.0.0.1:${PORT}/api/health`);
  const health = await healthRes.json();
  if (!health.ok || health.transport !== 'ws') {
    throw new Error('Unexpected health response: ' + JSON.stringify(health));
  }
  console.log('PASS | /api/health returned transport=ws');

  const ws1 = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise((res, rej) => { ws1.once('open', res); ws1.once('error', rej); });

  ws1.send(JSON.stringify({ type: 'create_room', clientId: 'p1', name: '阿明', avatar: '🀄' }));

  const roomCode = await new Promise((resolve, reject) => {
    ws1.on('message', raw => {
      const d = JSON.parse(String(raw));
      if (d.type === 'room_joined') resolve(d.room.code);
      if (d.type === 'error') reject(new Error(d.message));
    });
  });
  console.log('PASS | Player 1 created room ' + roomCode);

  const ws2 = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise((res, rej) => { ws2.once('open', res); ws2.once('error', rej); });
  ws2.send(JSON.stringify({ type: 'join_room', clientId: 'p2', roomCode, name: '阿珍', avatar: '👩' }));

  const snap2 = await new Promise((resolve, reject) => {
    ws2.on('message', raw => {
      const d = JSON.parse(String(raw));
      if (d.type === 'room_joined') {
        console.log('PASS | Player 2 joined seat ' + d.seat);
        ws1.send(JSON.stringify({ type: 'start_match' }));
      } else if (d.type === 'game_snapshot') {
        resolve(d.snapshot);
      } else if (d.type === 'error') {
        reject(new Error(d.message));
      }
    });
  });

  if (snap2.viewerSeat !== 1) throw new Error('Expected viewerSeat 1, got ' + snap2.viewerSeat);
  if (snap2.players[1].hand.length !== 16) throw new Error('Expected 16 tiles for seat 1');
  if (snap2.players[0].hand.length !== 0 || snap2.players[0].handCount !== 17) {
    throw new Error('Anti-cheat hand masking failed for seat 0!');
  }

  console.log('PASS | Server-authoritative masked snapshot verified (seat 1 has 16 own tiles, seat 0 concealed tiles masked = 0 exposed, handCount = 17)');
  clearTimeout(timeout);
  ws1.close();
  ws2.close();
  srv.kill();
  process.exit(0);
}

run().catch(err => {
  console.error('FAIL:', err);
  clearTimeout(timeout);
  srv.kill();
  process.exit(1);
});
