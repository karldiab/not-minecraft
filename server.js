// Blockhaven server: static files + WebSocket multiplayer + server-side mobs.
// No dependencies: plain Node standard library.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { World, CS, CH, SEA, B, BLOCKS, MOBS, moveBox, hashStr, DAY_SECONDS } from './public/world.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || '';
const TICK = 0.1;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };

// ---------------------------------------------------------------- worlds
const worlds = new Map(); // seed phrase -> Room

class Room {
  constructor(seed) {
    this.seed = seed;
    this.world = new World(seed);
    this.chunks = new Map(); // server-side chunk cache for mob physics
    this.players = new Map(); // id -> client
    this.mobs = new Map();
    this.nextMob = 1;
    this.time = 0.3; // fraction of a day (0.25 = sunrise-ish)
    this.dirty = false;
    this.spawn = this.world.spawnPoint();
    this.spawnTimer = 0;
    this.load();
  }
  file() { return DATA_DIR ? path.join(DATA_DIR, 'worlds', hashStr(this.seed).toString(16) + '.json') : null; }
  load() {
    const f = this.file();
    if (!f || !fs.existsSync(f)) return;
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      for (const [x, y, z, id] of j.edits || []) this.world.recordEdit(x, y, z, id);
      if (typeof j.time === 'number') this.time = j.time;
      console.log(`loaded world "${this.seed}" with ${(j.edits || []).length} edits`);
    } catch (e) { console.error('load failed', e.message); }
  }
  save() {
    const f = this.file();
    if (!f || !this.dirty) return;
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f + '.tmp', JSON.stringify({ seed: this.seed, time: this.time, edits: this.world.editList() }));
      fs.renameSync(f + '.tmp', f);
      this.dirty = false;
    } catch (e) { console.error('save failed', e.message); }
  }
  chunk(cx, cz) {
    const k = cx + ',' + cz;
    let c = this.chunks.get(k);
    if (!c) {
      c = this.world.generateChunk(cx, cz);
      this.chunks.set(k, c);
      if (this.chunks.size > 600) { // simple cap
        const first = this.chunks.keys().next().value; this.chunks.delete(first);
      }
    }
    return c;
  }
  get(x, y, z) {
    if (y < 0) return B.BEDROCK;
    if (y >= CH) return B.AIR;
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    return this.chunk(cx, cz)[(x - cx * CS) + (z - cz * CS) * CS + y * CS * CS];
  }
  set(x, y, z, id) {
    if (y < 0 || y >= CH) return;
    this.world.recordEdit(x, y, z, id);
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    const c = this.chunks.get(cx + ',' + cz);
    if (c) c[(x - cx * CS) + (z - cz * CS) * CS + y * CS * CS] = id;
    this.dirty = true;
  }
  isSolid = (x, y, z) => BLOCKS[this.get(x, y, z)].solid;
  surface(x, z) {
    for (let y = CH - 1; y > 0; y--) {
      const id = this.get(x, y, z);
      if (id !== B.AIR && !BLOCKS[id].plant) return { y, id };
    }
    return { y: 0, id: B.BEDROCK };
  }
  broadcast(msg, except) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) if (p !== except) p.sendRaw(s);
  }
  isNight() { const t = this.time; return t > 0.78 || t < 0.22; }

  tick() {
    this.time = (this.time + TICK / DAY_SECONDS) % 1;
    if (this.players.size === 0) return;
    this.spawnTimer -= TICK;
    if (this.spawnTimer <= 0) { this.spawnTimer = 1.5; this.trySpawn(); }
    const plist = [...this.players.values()].filter(p => p.alive);
    for (const m of this.mobs.values()) this.tickMob(m, plist);
  }
  trySpawn() {
    const night = this.isNight();
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      let hostile = 0, passive = 0;
      for (const m of this.mobs.values()) {
        if (Math.hypot(m.x - p.x, m.z - p.z) < 56) { if (MOBS[m.type].hostile) hostile++; else passive++; }
      }
      const underground = p.y < this.surface(Math.floor(p.x), Math.floor(p.z)).y - 6;
      const wantHostile = night ? 7 : underground ? 3 : 0;
      if (hostile < wantHostile) {
        if (underground) this.spawnCave(p);
        else {
          const r = Math.random();
          this.spawnNear(p, r < 0.12 ? 'brute' : r < 0.45 ? 'skitter' : 'gloom');
        }
      }
      if (passive < 4 && !night && Math.random() < 0.5) this.spawnNear(p, 'puff');
    }
    // despawn far mobs, hostiles in daylight slowly
    for (const m of this.mobs.values()) {
      let near = Infinity;
      for (const p of this.players.values()) near = Math.min(near, Math.hypot(m.x - p.x, m.z - p.z));
      if (near > 90 || (!night && MOBS[m.type].hostile && !m.cave && near > 20 && Math.random() < 0.1)) this.mobs.delete(m.id);
    }
  }
  spawnNear(p, type) {
    for (let tries = 0; tries < 6; tries++) {
      const a = Math.random() * Math.PI * 2, d = 18 + Math.random() * 22;
      const x = Math.floor(p.x + Math.cos(a) * d), z = Math.floor(p.z + Math.sin(a) * d);
      const s = this.surface(x, z);
      if (s.id === B.WATER || s.id === B.LEAVES || s.id === B.PINE_LEAVES || s.id === B.CACTUS || s.y <= SEA - 1) continue;
      if (type === 'puff' && s.id !== B.GRASS && s.id !== B.SNOW) continue;
      return this.addMob(type, x + 0.5, s.y + 1, z + 0.5, false);
    }
  }
  spawnCave(p) {
    for (let tries = 0; tries < 10; tries++) {
      const x = Math.floor(p.x + (Math.random() - 0.5) * 40), z = Math.floor(p.z + (Math.random() - 0.5) * 40);
      const y = Math.floor(p.y + (Math.random() - 0.5) * 12);
      if (Math.hypot(x - p.x, z - p.z) < 10) continue;
      if (y < 2 || y > CH - 3) continue;
      if (this.isSolid(x, y - 1, z) && this.get(x, y, z) === B.AIR && this.get(x, y + 1, z) === B.AIR) {
        const m = this.addMob(Math.random() < 0.5 ? 'skitter' : 'gloom', x + 0.5, y, z + 0.5, true);
        return m;
      }
    }
  }
  addMob(type, x, y, z, cave) {
    if (this.mobs.size > 60) return null;
    const m = { id: this.nextMob++, type, x, y, z, v: [0, 0, 0], yaw: Math.random() * 6.28, hp: MOBS[type].hp, cool: 0, wander: 0, hurt: 0, onGround: false, cave };
    this.mobs.set(m.id, m);
    return m;
  }
  tickMob(m, plist) {
    const def = MOBS[m.type];
    m.cool -= TICK; m.hurt = Math.max(0, m.hurt - TICK);
    let tx = 0, tz = 0, moving = false;
    let target = null, best = def.hostile ? 24 : 0;
    for (const p of plist) {
      const d = Math.hypot(p.x - m.x, p.y - m.y, p.z - m.z);
      if (d < best) { best = d; target = p; }
    }
    if (target) {
      tx = target.x - m.x; tz = target.z - m.z;
      moving = true;
      if (best < 1.5 + def.hw && Math.abs(target.y - m.y) < 2 && m.cool <= 0) {
        m.cool = 1.0;
        const l = Math.hypot(tx, tz) || 1;
        target.send({ t: 'hurt', amount: def.dmg, kx: tx / l, kz: tz / l, by: def.name });
      }
    } else {
      m.wander -= TICK;
      if (m.wander <= 0) { m.wander = 2 + Math.random() * 4; m.wyaw = Math.random() < 0.4 ? null : Math.random() * Math.PI * 2; }
      if (m.wyaw != null) { tx = -Math.sin(m.wyaw); tz = -Math.cos(m.wyaw); moving = true; }
    }
    const inWater = this.get(Math.floor(m.x), Math.floor(m.y + 0.4), Math.floor(m.z)) === B.WATER;
    if (m.hurt <= 0.25) {
      if (moving) {
        const l = Math.hypot(tx, tz) || 1;
        const sp = def.speed * (target ? 1 : 0.5);
        m.v[0] = tx / l * sp; m.v[2] = tz / l * sp;
        m.yaw = Math.atan2(-tx, -tz);
      } else { m.v[0] *= 0.5; m.v[2] *= 0.5; }
    } else { m.v[0] *= 0.9; m.v[2] *= 0.9; }
    m.v[1] -= (inWater ? 8 : 28) * TICK;
    if (inWater) m.v[1] = Math.max(m.v[1], -2), m.v[1] += 14 * TICK;
    const p = [m.x, m.y, m.z];
    // keep within loaded-ish space (y bounds)
    const r = moveBox(this.isSolid, p, m.v, TICK, def.hw, def.h);
    if (r.hitWall && m.onGround) m.v[1] = 8.5; // hop up one block
    m.onGround = r.onGround;
    [m.x, m.y, m.z] = p;
    if (m.y < -10) this.mobs.delete(m.id);
  }
  snapshot() {
    const players = [];
    for (const p of this.players.values()) players.push([p.id, p.name, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.yaw.toFixed(2), +p.pitch.toFixed(2), p.held, p.alive ? 1 : 0, p.color]);
    const mobs = [];
    for (const m of this.mobs.values()) mobs.push([m.id, m.type, +m.x.toFixed(2), +m.y.toFixed(2), +m.z.toFixed(2), +m.yaw.toFixed(2), m.hp, m.hurt > 0 ? 1 : 0]);
    return { t: 'snap', time: +this.time.toFixed(4), players, mobs };
  }
}

function room(seed) {
  let r = worlds.get(seed);
  if (!r) { r = new Room(seed); worlds.set(seed, r); }
  return r;
}

const MOB_DROPS = {
  gloom: () => [[107, 1 + Math.floor(Math.random() * 2)], ...(Math.random() < 0.35 ? [[102, 2]] : [])],
  skitter: () => [[101, 2], ...(Math.random() < 0.3 ? [[103, 1]] : [])],
  brute: () => [[107, 4], [103, 2], ...(Math.random() < 0.4 ? [[104, 1]] : [])],
  puff: () => [[105, 1 + Math.floor(Math.random() * 2)]],
};

// ---------------------------------------------------------------- clients
let nextPlayer = 1;
const COLORS = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#008080'];

function onMessage(c, msg) {
  if (msg.t === 'join') {
    if (c.room) return;
    const seed = String(msg.seed || 'blockhaven').trim().slice(0, 80) || 'blockhaven';
    c.name = String(msg.name || c.defaultName).replace(/[<>]/g, '').trim().slice(0, 20) || c.defaultName;
    c.room = room(seed);
    c.room.players.set(c.id, c);
    const [x, y, z] = c.room.spawn;
    Object.assign(c, { x, y, z, yaw: 0, pitch: 0, held: 0, alive: true });
    c.send({ t: 'welcome', id: c.id, seed, name: c.name, spawn: c.room.spawn, time: c.room.time, edits: c.room.world.editList() });
    c.room.broadcast({ t: 'chat', from: null, text: `${c.name} joined the world` });
    console.log(`${c.name} joined "${seed}" (${c.room.players.size} online)`);
    return;
  }
  const r = c.room;
  if (!r) return;
  switch (msg.t) {
    case 'pos':
      if ([msg.x, msg.y, msg.z, msg.yaw, msg.pitch].every(Number.isFinite)) {
        c.x = msg.x; c.y = msg.y; c.z = msg.z; c.yaw = msg.yaw; c.pitch = msg.pitch;
        c.held = msg.held | 0; c.alive = !!msg.alive;
      }
      break;
    case 'set': {
      const { x, y, z, id } = msg;
      if (![x, y, z, id].every(Number.isInteger) || !BLOCKS[id] || y < 1 || y >= CH) return;
      if (Math.hypot(x + 0.5 - c.x, y - c.y, z + 0.5 - c.z) > 9) return;
      if (r.get(x, y, z) === B.BEDROCK) return;
      r.set(x, y, z, id);
      r.broadcast({ t: 'set', x, y, z, id }, c);
      break;
    }
    case 'hit': {
      const m = r.mobs.get(msg.id);
      if (!m || !Number.isFinite(msg.dmg)) return;
      if (Math.hypot(m.x - c.x, m.y - c.y, m.z - c.z) > 6) return;
      m.hp -= Math.min(12, Math.max(0, msg.dmg));
      m.hurt = 0.4;
      const l = Math.hypot(m.x - c.x, m.z - c.z) || 1;
      m.v[0] = (m.x - c.x) / l * 7; m.v[2] = (m.z - c.z) / l * 7; m.v[1] = 6;
      if (m.hp <= 0) {
        r.mobs.delete(m.id);
        for (const [item, n] of MOB_DROPS[m.type]()) c.send({ t: 'give', item, n });
        r.broadcast({ t: 'kill', id: m.id, x: m.x, y: m.y, z: m.z, type: m.type, by: c.name });
      }
      break;
    }
    case 'chat': {
      const text = String(msg.text || '').slice(0, 200);
      if (!text) return;
      if (text === '/day') { r.time = 0.3; r.broadcast({ t: 'chat', from: null, text: `${c.name} made it day` }); return; }
      if (text === '/night') { r.time = 0.8; r.broadcast({ t: 'chat', from: null, text: `${c.name} made it night` }); return; }
      if (text === '/who') { c.send({ t: 'chat', from: null, text: 'Online: ' + [...r.players.values()].map(p => p.name).join(', ') }); return; }
      r.broadcast({ t: 'chat', from: c.name, text });
      break;
    }
    case 'died':
      r.broadcast({ t: 'chat', from: null, text: `${c.name} ${String(msg.how || 'died').slice(0, 60)}` });
      break;
  }
}

function onClose(c) {
  if (c.room) {
    c.room.players.delete(c.id);
    c.room.broadcast({ t: 'chat', from: null, text: `${c.name} left` });
    c.room.broadcast({ t: 'leave', id: c.id });
    c.room.save();
  }
}

// ---------------------------------------------------------------- minimal WebSocket (RFC 6455)
function acceptWs(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  const email = String(req.headers['x-forwarded-email'] || req.headers['tailscale-user-login'] || '');
  const c = {
    id: nextPlayer++, socket, room: null, alive: true, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, held: 0,
    defaultName: (email.split('@')[0] || 'Player' + nextPlayer).slice(0, 20),
    color: COLORS[nextPlayer % COLORS.length],
    sendRaw(s) {
      if (socket.destroyed) return;
      const payload = Buffer.from(s);
      let header;
      if (payload.length < 126) header = Buffer.from([0x81, payload.length]);
      else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2); }
      else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(payload.length), 2); }
      socket.write(Buffer.concat([header, payload]));
    },
    send(o) { this.sendRaw(JSON.stringify(o)); },
  };
  let buf = Buffer.alloc(0), frag = [];
  let closed = false;
  const close = () => { if (closed) return; closed = true; onClose(c); socket.destroy(); };
  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 20) return close();
      const mlen = masked ? 4 : 0;
      if (buf.length < off + mlen + len) return;
      const mask = masked ? buf.subarray(off, off + 4) : null;
      const data = Buffer.from(buf.subarray(off + mlen, off + mlen + len));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + mlen + len);
      if (op === 0x8) return close();
      if (op === 0x9) { socket.write(Buffer.concat([Buffer.from([0x8a, data.length]), data])); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x0) {
        frag.push(data);
        if (!fin) continue;
        const text = Buffer.concat(frag).toString('utf8'); frag = [];
        let msg; try { msg = JSON.parse(text); } catch { continue; }
        try { onMessage(c, msg); } catch (e) { console.error('message error', e); }
      }
    }
  });
  socket.on('close', close);
  socket.on('error', close);
}

// ---------------------------------------------------------------- HTTP
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/worlds') {
    const list = [...worlds.values()].filter(r => r.players.size > 0).map(r => ({ seed: r.seed, players: [...r.players.values()].map(p => p.name) }));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(list));
  }
  if (url.pathname === '/api/me') {
    const email = String(req.headers['x-forwarded-email'] || '');
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ name: email.split('@')[0] || '' }));
  }
  if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok'); }
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  });
});
server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws' || String(req.headers.upgrade).toLowerCase() !== 'websocket') { socket.destroy(); return; }
  acceptWs(req, socket);
});

setInterval(() => {
  for (const r of worlds.values()) {
    r.tick();
  }
}, TICK * 1000);
let snapCount = 0;
setInterval(() => {
  snapCount++;
  for (const r of worlds.values()) {
    if (r.players.size) r.broadcast(r.snapshot());
    if (snapCount % 300 === 0) r.save();
    if (r.players.size === 0 && snapCount % 600 === 0) { r.save(); r.chunks.clear(); r.mobs.clear(); }
  }
}, 100);
function shutdown() { for (const r of worlds.values()) { r.dirty = true; r.save(); } process.exit(0); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(PORT, process.env.HOST || '0.0.0.0', () => console.log(`Blockhaven listening on ${PORT}, data dir: ${DATA_DIR || '(none, edits not persisted)'}`));
