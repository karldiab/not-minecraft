// Smoke test: starts the server, connects two players over WebSocket, checks sync, mobs and persistence.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert';

const PORT = 18000 + Math.floor(Math.random() * 1000);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
function startServer() {
  const p = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise(res => p.stdout.on('data', d => { if (String(d).includes('listening')) res(p); }));
}
function client(name, seed) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const msgs = [];
  ws.onmessage = e => msgs.push(JSON.parse(e.data));
  const c = { ws, msgs, send: o => ws.send(JSON.stringify(o)), wait: async (pred, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = msgs.find(pred); if (m) return m; await sleep(20); } throw new Error('timeout waiting in ' + name); } };
  return new Promise(res => { ws.onopen = () => { c.send({ t: 'join', name, seed }); res(c); }; });
}
let srv = await startServer();
try {
  const html = await (await fetch(`http://127.0.0.1:${PORT}/`)).text();
  assert(html.includes('Blockhaven'), 'index served');
  assert((await fetch(`http://127.0.0.1:${PORT}/../server.js`)).status !== 200, 'no traversal');
  const a = await client('alice', 'test seed'), b = await client('bob', 'test seed');
  const wa = await a.wait(m => m.t === 'welcome');
  await b.wait(m => m.t === 'welcome');
  const [sx, sy, sz] = wa.spawn.map(Math.floor);
  a.send({ t: 'pos', x: wa.spawn[0], y: wa.spawn[1], z: wa.spawn[2], yaw: 0, pitch: 0, held: 0, alive: true });
  await sleep(150);
  a.send({ t: 'set', x: sx, y: sy, z: sz + 1, id: 8 });
  const s = await b.wait(m => m.t === 'set');
  assert.deepStrictEqual([s.x, s.y, s.z, s.id], [sx, sy, sz + 1, 8]);
  a.send({ t: 'chat', text: 'hello' });
  await b.wait(m => m.t === 'chat' && m.text === 'hello');
  const snap = await b.wait(m => m.t === 'snap' && m.players.some(p => p[1] === 'alice'));
  assert(snap.players.length === 2);
  a.send({ t: 'chat', text: '/night' });
  const withMobs = await a.wait(m => m.t === 'snap' && m.mobs.length > 0, 15000);
  console.log('mobs spawned at night:', withMobs.mobs.map(m => m[1]).join(','));
  // hit a mob until it dies
  const mob = withMobs.mobs[0];
  a.send({ t: 'pos', x: mob[2], y: mob[3], z: mob[4], yaw: 0, pitch: 0, held: 0, alive: true });
  await sleep(150);
  for (let i = 0; i < 10; i++) a.send({ t: 'hit', id: mob[0], dmg: 12 });
  await a.wait(m => m.t === 'kill' && m.id === mob[0]);
  await a.wait(m => m.t === 'give');
  console.log('mob killed, drops received');
  a.ws.close(); b.ws.close();
  await sleep(300);
  srv.kill('SIGTERM'); await sleep(300);
  srv = await startServer();
  const c = await client('carol', 'test seed');
  const wc = await c.wait(m => m.t === 'welcome');
  assert(wc.edits.some(e => e[0] === sx && e[1] === sy && e[2] === sz + 1 && e[3] === 8), 'edit persisted across restart');
  const d = await client('dave', 'other seed');
  const wd = await d.wait(m => m.t === 'welcome');
  assert(wd.edits.length === 0, 'worlds are separate');
  c.ws.close(); d.ws.close();
  console.log('ALL SMOKE TESTS PASSED');
} finally { srv.kill('SIGTERM'); }
