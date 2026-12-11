// Blockhaven client.
import {
  World, CS, CH, SEA, B, BLOCKS, ITEMS, RECIPES, MOBS, DAY_SECONDS, info, itemName, maxStack, iconTile,
  breakTime, blockDrop, moveBox,
} from './world.js';
import { Renderer, M4 } from './render.js';
import { PER_ROW } from './textures.js';

const $ = id => document.getElementById(id);
const canvas = $('gl');
let R;
try { R = new Renderer(canvas); } catch (e) { showError(e.message); throw e; }
const ATLAS_URL = R.atlasCanvas.toDataURL();

function showError(msg) { $('errmsg').textContent = msg; $('error').classList.remove('hidden'); $('menu').classList.add('hidden'); }

// ---------------------------------------------------------------- state
const RD = 6;
let world = null, myId = 0, spawn = [0, 40, 0], seedPhrase = '';
const chunks = new Map();
let mode = 'menu'; // menu | loading | play | pause | inv | chat | dead
const keys = {};
let mouseL = false, mouseR = false;
let ws = null, wsReady = false, wantConnection = false;
let worldTime = 0.3, timeSyncedAt = performance.now();
let showDebug = false;

const P = { p: [0, 40, 0], v: [0, 0, 0], yaw: 0, pitch: 0, onGround: false, hp: 20, alive: true, fly: false, inWater: false, headInWater: false, lastHurt: -99, invuln: 0, regen: 0, walk: 0 };
const HW = 0.3, PH = 1.8, EYE = 1.62;
const inv = new Array(36).fill(null); // 0-8 hotbar
let sel = 0;
let cursorStack = null;
let nearTable = false;

const remotePlayers = new Map(); // id -> {name,x,y,z,yaw,pitch,tx..,held,color,walk}
const mobs = new Map();
const particles = [];

// ---------------------------------------------------------------- audio
let actx = null;
function audio() { if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { } } return actx; }
function tone(freq, dur, type = 'square', vol = 0.08, slide = 0) {
  const a = audio(); if (!a) return;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), a.currentTime + dur);
  g.gain.setValueAtTime(vol, a.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
  o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + dur);
}
function noise(dur, vol = 0.12, freq = 1200) {
  const a = audio(); if (!a) return;
  const len = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  s.buffer = buf; f.type = 'lowpass'; f.frequency.value = freq; g.gain.value = vol;
  s.connect(f).connect(g).connect(a.destination); s.start();
}
const sfx = {
  dig: () => noise(0.06, 0.08, 900), brk: () => noise(0.15, 0.18, 1400), place: () => noise(0.08, 0.15, 500),
  hit: () => tone(180, 0.12, 'square', 0.08, -80), hurt: () => tone(300, 0.25, 'sawtooth', 0.08, -200),
  pick: () => tone(660, 0.08, 'sine', 0.08, 400), eat: () => noise(0.2, 0.12, 700), kill: () => tone(400, 0.3, 'triangle', 0.1, -300),
  craft: () => { tone(520, 0.08, 'sine', 0.08); setTimeout(() => tone(780, 0.1, 'sine', 0.08), 70); },
};

// ---------------------------------------------------------------- chunks
function ckey(cx, cz) { return cx + ',' + cz; }
function computeMeta(ch) {
  const top = ch.top, data = ch.data, lights = [];
  for (let lz = 0; lz < CS; lz++) for (let lx = 0; lx < CS; lx++) {
    let t = -1;
    for (let y = CH - 1; y >= 0; y--) { const id = data[lx + lz * CS + y * CS * CS]; if (id && BLOCKS[id].opaque) { t = y; break; } }
    top[lx + lz * CS] = t + 1;
  }
  for (let i = 0; i < data.length; i++) if (data[i] === B.LANTERN) {
    const lx = i % CS, lz = Math.floor(i / CS) % CS, y = Math.floor(i / (CS * CS));
    lights.push(ch.cx * CS + lx + 0.5, y + 0.5, ch.cz * CS + lz + 0.5);
  }
  ch.lights = lights;
}
function loadChunk(cx, cz) {
  const ch = { cx, cz, data: world.generateChunk(cx, cz), top: new Uint8Array(CS * CS), lights: [], gpu: null, dirty: true };
  computeMeta(ch);
  chunks.set(ckey(cx, cz), ch);
  // neighbors may now be meshable / need remesh for border faces
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const n = chunks.get(ckey(cx + dx, cz + dz)); if (n) n.dirty = true; }
  return ch;
}
function neighborsReady(cx, cz) {
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (!chunks.has(ckey(cx + dx, cz + dz))) return false;
  return true;
}
function meshChunk(ch) {
  const nb = [];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) nb.push(chunks.get(ckey(ch.cx + dx, ch.cz + dz)));
  const lights = [].concat(...nb.map(c => c.lights));
  const acc = {
    lights,
    get(lx, y, lz) {
      if (y < 0) return B.BEDROCK; if (y >= CH) return 0;
      const ox = lx < 0 ? -1 : lx >= CS ? 1 : 0, oz = lz < 0 ? -1 : lz >= CS ? 1 : 0;
      return nb[(oz + 1) * 3 + ox + 1].data[(lx - ox * CS) + (lz - oz * CS) * CS + y * CS * CS];
    },
    top(lx, lz) {
      const ox = lx < 0 ? -1 : lx >= CS ? 1 : 0, oz = lz < 0 ? -1 : lz >= CS ? 1 : 0;
      return nb[(oz + 1) * 3 + ox + 1].top[(lx - ox * CS) + (lz - oz * CS) * CS];
    },
  };
  R.meshChunk(ch, acc);
  ch.dirty = false;
}
function updateChunks(budgetMs) {
  const t0 = performance.now();
  const pcx = Math.floor(P.p[0] / CS), pcz = Math.floor(P.p[2] / CS);
  // generate data in rings outward
  for (let r = 0; r <= RD + 1; r++) {
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      const cx = pcx + dx, cz = pcz + dz;
      if (!chunks.has(ckey(cx, cz))) { loadChunk(cx, cz); if (performance.now() - t0 > budgetMs) return; }
    }
  }
  // mesh dirty chunks, nearest first
  const todo = [];
  for (const ch of chunks.values()) {
    const d = Math.max(Math.abs(ch.cx - pcx), Math.abs(ch.cz - pcz));
    if (ch.dirty && d <= RD && neighborsReady(ch.cx, ch.cz)) todo.push([d, ch]);
  }
  todo.sort((a, b) => a[0] - b[0]);
  for (const [, ch] of todo) { meshChunk(ch); if (performance.now() - t0 > budgetMs) break; }
  // unload far chunks
  for (const [k, ch] of chunks) {
    if (Math.max(Math.abs(ch.cx - pcx), Math.abs(ch.cz - pcz)) > RD + 3) { R.freeChunk(ch); chunks.delete(k); }
  }
}
function getBlock(x, y, z) {
  if (y < 0) return B.BEDROCK; if (y >= CH) return 0;
  const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
  const ch = chunks.get(ckey(cx, cz));
  if (!ch) return -1;
  return ch.data[(x - cx * CS) + (z - cz * CS) * CS + y * CS * CS];
}
function isSolid(x, y, z) { const id = getBlock(x, y, z); return id === -1 ? true : BLOCKS[id].solid; }
function setBlock(x, y, z, id, send) {
  if (y < 0 || y >= CH) return;
  world.recordEdit(x, y, z, id);
  const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
  const ch = chunks.get(ckey(cx, cz));
  if (ch) {
    const i = (x - cx * CS) + (z - cz * CS) * CS + y * CS * CS;
    const old = ch.data[i];
    ch.data[i] = id;
    computeMeta(ch);
    const lx = x - cx * CS, lz = z - cz * CS;
    const wide = old === B.LANTERN || id === B.LANTERN;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const n = chunks.get(ckey(cx + dx, cz + dz));
      if (!n) continue;
      const touches = (dx === 0 || (dx === -1 && lx === 0) || (dx === 1 && lx === CS - 1)) && (dz === 0 || (dz === -1 && lz === 0) || (dz === 1 && lz === CS - 1));
      if (wide || touches) n.dirty = true;
    }
    if (ch.gpu || neighborsReady(cx, cz)) meshChunk(ch);
  }
  if (send) net({ t: 'set', x, y, z, id });
}

// ---------------------------------------------------------------- inventory
function stackOf(id, n) { const it = id >= 100 ? ITEMS[id] : null; return it && it.dur ? { id, n: 1, dur: it.dur } : { id, n }; }
function addItem(id, n) {
  const ms = maxStack(id);
  if (ms > 1) for (let i = 0; i < 36 && n > 0; i++) {
    const s = inv[i];
    if (s && s.id === id && s.n < ms) { const k = Math.min(n, ms - s.n); s.n += k; n -= k; }
  }
  for (let i = 0; i < 36 && n > 0; i++) {
    if (!inv[i]) { const s = stackOf(id, Math.min(n, ms)); inv[i] = s; n -= s.n; }
  }
  renderHotbar(); if (mode === 'inv') renderInventory();
  return n === 0;
}
function countItem(id) { let c = 0; for (const s of inv) if (s && s.id === id) c += s.n; return c; }
function removeItem(id, n) {
  for (let i = 35; i >= 0 && n > 0; i--) {
    const s = inv[i];
    if (s && s.id === id) { const k = Math.min(n, s.n); s.n -= k; n -= k; if (s.n <= 0) inv[i] = null; }
  }
}
function heldId() { return inv[sel] ? inv[sel].id : 0; }
function useDurability() {
  const s = inv[sel];
  if (s && s.dur !== undefined) { s.dur--; if (s.dur <= 0) { inv[sel] = null; toast(itemName(s.id) + ' broke!'); tone(200, 0.3, 'sawtooth', 0.08, -150); } renderHotbar(); }
}
function iconStyle(id) {
  const t = iconTile(id), x = t % PER_ROW, y = Math.floor(t / PER_ROW);
  return `background-image:url(${ATLAS_URL});background-size:${PER_ROW * 32}px;background-position:-${x * 32}px -${y * 32}px`;
}
function slotHTML(s, selected) {
  if (!s) return `<div class="slot${selected ? ' sel' : ''}"></div>`;
  const dur = s.dur !== undefined ? `<div class="dur"><div style="width:${Math.round(100 * s.dur / ITEMS[s.id].dur)}%"></div></div>` : '';
  return `<div class="slot${selected ? ' sel' : ''}" title="${itemName(s.id)}"><div class="icon" style="${iconStyle(s.id)}"></div>${s.n > 1 ? `<div class="n">${s.n}</div>` : ''}${dur}</div>`;
}
function renderHotbar() {
  $('hotbar').innerHTML = inv.slice(0, 9).map((s, i) => slotHTML(s, i === sel)).join('');
  $('helditem').textContent = inv[sel] ? itemName(inv[sel].id) : '';
}
function renderHearts() {
  let h = '';
  for (let i = 0; i < 10; i++) { const v = P.hp - i * 2; h += `<span class="${v <= 0 ? 'empty' : ''}">${v === 1 ? '💔' : '❤️'}</span>`; }
  $('hearts').innerHTML = h;
}
function renderInventory() {
  $('invgrid').innerHTML = inv.slice(9).map(s => slotHTML(s)).join('');
  $('invhot').innerHTML = inv.slice(0, 9).map((s, i) => slotHTML(s, i === sel)).join('');
  [...$('invgrid').children].forEach((el, i) => bindSlot(el, i + 9));
  [...$('invhot').children].forEach((el, i) => bindSlot(el, i));
  $('tablestate').textContent = nearTable ? '(at workbench)' : '(stand near a workbench for tools)';
  const box = $('recipes');
  box.innerHTML = '';
  for (const r of RECIPES) {
    const ok = r.need.every(([id, n]) => countItem(id) >= n) && (!r.table || nearTable);
    const el = document.createElement('div');
    el.className = 'recipe' + (ok ? '' : ' no');
    el.innerHTML = `<div class="icon" style="${iconStyle(r.out[0])}"></div><div class="rn">${itemName(r.out[0])}${r.out[1] > 1 ? ' x' + r.out[1] : ''}<div class="need">${r.need.map(([id, n]) => `${n} ${itemName(id)} (${countItem(id)})`).join(', ')}${r.table ? ' · workbench' : ''}</div></div>`;
    if (ok) el.onclick = (e) => {
      const times = e.shiftKey ? 8 : 1;
      for (let k = 0; k < times; k++) {
        if (!r.need.every(([id, n]) => countItem(id) >= n)) break;
        for (const [id, n] of r.need) removeItem(id, n);
        addItem(r.out[0], r.out[1]);
      }
      sfx.craft(); renderInventory(); renderHotbar();
    };
    box.appendChild(el);
  }
  renderCursor();
}
function bindSlot(el, i) {
  el.onmousedown = (e) => {
    e.preventDefault();
    const s = inv[i];
    if (e.button === 2) {
      if (!cursorStack && s && s.n > 1) { const h = Math.ceil(s.n / 2); cursorStack = { ...s, n: h }; s.n -= h; }
      else if (cursorStack && (!s || (s.id === cursorStack.id && s.n < maxStack(s.id) && s.dur === undefined))) {
        if (!s) inv[i] = { ...cursorStack, n: 1 }; else s.n++;
        cursorStack.n--; if (cursorStack.n <= 0) cursorStack = null;
      }
    } else if (cursorStack && s && s.id === cursorStack.id && s.dur === undefined) {
      const k = Math.min(cursorStack.n, maxStack(s.id) - s.n); s.n += k; cursorStack.n -= k; if (cursorStack.n <= 0) cursorStack = null;
    } else { inv[i] = cursorStack; cursorStack = s; }
    renderInventory(); renderHotbar();
  };
  el.oncontextmenu = e => e.preventDefault();
}
let mouseXY = [0, 0];
document.addEventListener('mousemove', e => { mouseXY = [e.clientX, e.clientY]; if (cursorStack) positionCursor(); });
function renderCursor() {
  const c = $('cursoritem');
  c.innerHTML = cursorStack ? `<div class="icon" style="${iconStyle(cursorStack.id)}"></div>${cursorStack.n > 1 ? `<div class="n">${cursorStack.n}</div>` : ''}` : '';
  positionCursor();
}
function positionCursor() { const c = $('cursoritem'); c.style.left = (mouseXY[0] - 24) + 'px'; c.style.top = (mouseXY[1] - 24) + 'px'; }
function checkNearTable() {
  const [px, py, pz] = P.p.map(Math.floor);
  for (let y = py - 2; y <= py + 3; y++) for (let z = pz - 4; z <= pz + 4; z++) for (let x = px - 4; x <= px + 4; x++) if (getBlock(x, y, z) === B.TABLE) return true;
  return false;
}

// ---------------------------------------------------------------- UI helpers
let toastTimer = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200); }
function chatLine(from, text) {
  const log = $('chatlog'), d = document.createElement('div');
  d.textContent = from ? `<${from}> ${text}` : text;
  if (!from) d.style.color = '#ffe08a';
  log.appendChild(d);
  while (log.children.length > 10) log.removeChild(log.firstChild);
  setTimeout(() => d.classList.add('old'), 9000);
}
function setMode(m) {
  mode = m;
  $('pause').classList.toggle('hidden', m !== 'pause');
  $('inventory').classList.toggle('hidden', m !== 'inv');
  $('dead').classList.toggle('hidden', m !== 'dead');
  $('chatinput').classList.toggle('hidden', m !== 'chat');
  $('hud').classList.toggle('chatting', m === 'chat');
  $('menu').classList.toggle('hidden', m !== 'menu');
  $('hud').classList.toggle('hidden', m === 'menu');
  if (m !== 'play') { mouseL = mouseR = false; }
}
function lock() { canvas.requestPointerLock?.(); }
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) { if (mode === 'pause' || mode === 'loading') setMode(mode === 'loading' ? 'loading' : 'play'); }
  else if (mode === 'play') setMode('pause');
});

// ---------------------------------------------------------------- input
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') {
    if (mode === 'chat') {
      if (e.key === 'Enter') { const t = $('chatinput').value.trim(); $('chatinput').value = ''; if (t) sendChat(t); setMode('play'); lock(); }
      else if (e.key === 'Escape') { $('chatinput').value = ''; setMode('play'); lock(); }
    }
    return;
  }
  if (mode === 'menu') return;
  keys[e.code] = true;
  if (mode === 'play') {
    if (e.code.startsWith('Digit') && e.code !== 'Digit0') { sel = +e.code.slice(5) - 1; renderHotbar(); }
    if (e.code === 'KeyE') { openInventory(); e.preventDefault(); }
    if (e.code === 'KeyT' || e.code === 'Enter' || e.code === 'Slash') {
      e.preventDefault(); setMode('chat'); document.exitPointerLock?.();
      const ci = $('chatinput'); ci.value = e.code === 'Slash' ? '/' : ''; setTimeout(() => ci.focus(), 0);
    }
    if (e.code === 'KeyF') { P.fly = !P.fly; toast(P.fly ? 'Fly mode ON (Space up, Shift down)' : 'Fly mode OFF'); }
    if (e.code === 'KeyQ') dropHeld();
    if (e.code === 'F3') { e.preventDefault(); showDebug = !showDebug; $('debug').classList.toggle('hidden', !showDebug); }
  } else if (mode === 'inv' && (e.code === 'KeyE' || e.code === 'Escape')) closeInventory();
});
document.addEventListener('keyup', e => { keys[e.code] = false; });
canvas.addEventListener('mousedown', e => {
  audio();
  if (mode === 'pause') { lock(); return; }
  if (mode !== 'play') return;
  if (document.pointerLockElement !== canvas) { lock(); return; }
  if (e.button === 0) { mouseL = true; tryAttack(true); }
  if (e.button === 2) { mouseR = true; useItem(); rightRepeat = 0.25; }
});
document.addEventListener('mouseup', e => { if (e.button === 0) mouseL = false; if (e.button === 2) mouseR = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('mousemove', e => {
  if (mode !== 'play' || document.pointerLockElement !== canvas) return;
  P.yaw -= e.movementX * 0.0025;
  P.pitch = Math.max(-1.55, Math.min(1.55, P.pitch - e.movementY * 0.0025));
});
document.addEventListener('wheel', e => { if (mode !== 'play') return; sel = (sel + (e.deltaY > 0 ? 1 : -1) + 9) % 9; renderHotbar(); });
$('resume').onclick = () => { lock(); };
$('quit').onclick = () => { location.hash = ''; location.reload(); };
$('respawn').onclick = () => {
  P.p = [...spawn]; P.v = [0, 0, 0]; P.hp = 20; P.alive = true; renderHearts(); setMode('play'); lock();
};
function openInventory() { nearTable = checkNearTable(); setMode('inv'); document.exitPointerLock?.(); renderInventory(); }
function closeInventory() { if (cursorStack) { addItem(cursorStack.id, cursorStack.n); cursorStack = null; renderCursor(); } setMode('play'); renderHotbar(); lock(); }
function dropHeld() {
  const s = inv[sel]; if (!s) return;
  s.n--; if (s.n <= 0) inv[sel] = null;
  renderHotbar(); toast('Dropped ' + itemName(s.id));
}
function sendChat(t) {
  if (t === '/seed') { chatLine(null, `Seed phrase: "${seedPhrase}"`); return; }
  if (t === '/help') { chatLine(null, 'Commands: /day /night /who /seed /home'); return; }
  if (t === '/home') { P.p = [...spawn]; P.v = [0, 0, 0]; return; }
  net({ t: 'chat', text: t });
}

// ---------------------------------------------------------------- raycasts
function eyePos() { return [P.p[0], P.p[1] + EYE, P.p[2]]; }
function lookDir() { const cp = Math.cos(P.pitch); return [-Math.sin(P.yaw) * cp, Math.sin(P.pitch), -Math.cos(P.yaw) * cp]; }
function raycast(o, d, maxD) {
  let x = Math.floor(o[0]), y = Math.floor(o[1]), z = Math.floor(o[2]);
  const sx = Math.sign(d[0]), sy = Math.sign(d[1]), sz = Math.sign(d[2]);
  const tdx = sx ? Math.abs(1 / d[0]) : Infinity, tdy = sy ? Math.abs(1 / d[1]) : Infinity, tdz = sz ? Math.abs(1 / d[2]) : Infinity;
  let tx = sx > 0 ? (x + 1 - o[0]) * tdx : sx < 0 ? (o[0] - x) * tdx : Infinity;
  let ty = sy > 0 ? (y + 1 - o[1]) * tdy : sy < 0 ? (o[1] - y) * tdy : Infinity;
  let tz = sz > 0 ? (z + 1 - o[2]) * tdz : sz < 0 ? (o[2] - z) * tdz : Infinity;
  let n = [0, 0, 0], t = 0;
  while (t <= maxD) {
    const id = getBlock(x, y, z);
    if (id > 0 && id !== B.WATER) return { x, y, z, n, id, dist: t };
    if (tx < ty && tx < tz) { x += sx; t = tx; tx += tdx; n = [-sx, 0, 0]; }
    else if (ty < tz) { y += sy; t = ty; ty += tdy; n = [0, -sy, 0]; }
    else { z += sz; t = tz; tz += tdz; n = [0, 0, -sz]; }
  }
  return null;
}
function rayBox(o, d, min, max) {
  let t0 = 0, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < min[i] || o[i] > max[i]) return null; continue; }
    let a = (min[i] - o[i]) / d[i], b = (max[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return t0;
}
function targetMob(maxD) {
  const o = eyePos(), d = lookDir();
  let best = null, bt = maxD;
  for (const m of mobs.values()) {
    const def = MOBS[m.type];
    const t = rayBox(o, d, [m.x - def.hw, m.y, m.z - def.hw], [m.x + def.hw, m.y + def.h, m.z + def.hw]);
    if (t !== null && t < bt) { bt = t; best = m; }
  }
  return best ? { mob: best, dist: bt } : null;
}

// ---------------------------------------------------------------- actions
let dig = null, attackCool = 0, rightRepeat = 0, swing = 0;
function tryAttack(fromClick) {
  if (attackCool > 0) return false;
  const tm = targetMob(3.6);
  const tb = raycast(eyePos(), lookDir(), 5);
  if (tm && (!tb || tm.dist < tb.dist)) {
    const h = heldId(), it = h >= 100 ? ITEMS[h] : null;
    const dmg = it && it.dmg ? it.dmg : 1.5;
    net({ t: 'hit', id: tm.mob.id, dmg });
    tm.mob.flash = 0.3;
    attackCool = it && it.tool === 'sword' ? 0.4 : 0.55;
    swing = 1;
    sfx.hit();
    if (it && it.dur) useDurability();
    return true;
  }
  if (fromClick) swing = 1;
  return false;
}
function updateDig(dt) {
  if (!mouseL || mode !== 'play' || !P.alive) { dig = null; $('breakbar').style.visibility = 'hidden'; return; }
  if (tryAttack(false)) { dig = null; return; }
  const hit = raycast(eyePos(), lookDir(), 5);
  if (!hit) { dig = null; $('breakbar').style.visibility = 'hidden'; return; }
  if (!dig || dig.x !== hit.x || dig.y !== hit.y || dig.z !== hit.z) dig = { x: hit.x, y: hit.y, z: hit.z, id: hit.id, prog: 0, sound: 0 };
  const bt = breakTime(hit.id, heldId());
  if (!isFinite(bt)) { $('breakbar').style.visibility = 'hidden'; return; }
  dig.prog += dt / bt;
  dig.sound -= dt;
  swing = Math.max(swing, 0.6);
  if (dig.sound <= 0) { sfx.dig(); dig.sound = 0.22; spawnParticles(hit.x + 0.5 + hit.n[0] * 0.5, hit.y + 0.5 + hit.n[1] * 0.5, hit.z + 0.5 + hit.n[2] * 0.5, hit.id, 2); }
  $('breakbar').style.visibility = 'visible';
  $('breakbar').firstChild.style.width = Math.min(100, dig.prog * 100) + '%';
  if (dig.prog >= 1) {
    breakBlock(hit.x, hit.y, hit.z, hit.id);
    dig = null;
    $('breakbar').style.visibility = 'hidden';
  }
}
function breakBlock(x, y, z, id) {
  const drop = blockDrop(id, heldId(), Math.random());
  // fill with water if water is next to it at the side/above
  let fill = 0;
  if (y <= SEA) for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]) if (getBlock(x + dx, y + dy, z + dz) === B.WATER) fill = B.WATER;
  setBlock(x, y, z, fill, true);
  const above = getBlock(x, y + 1, z);
  if (above > 0 && BLOCKS[above].plant) { setBlock(x, y + 1, z, 0, true); if (above === B.FLOWER) addItem(B.FLOWER, 1); }
  spawnParticles(x + 0.5, y + 0.5, z + 0.5, id, 14);
  sfx.brk();
  if (drop) { addItem(drop, 1); sfx.pick(); }
  const h = heldId();
  if (h >= 100 && ITEMS[h].dur && BLOCKS[id].hard > 0) useDurability();
}
function useItem() {
  if (!P.alive) return;
  const s = inv[sel];
  const hit = raycast(eyePos(), lookDir(), 5);
  if (hit && hit.id === B.TABLE && !keys.ShiftLeft) { openInventory(); return; }
  if (s && s.id >= 100 && ITEMS[s.id].food) {
    if (P.hp >= 20) { toast('You are not hungry'); return; }
    P.hp = Math.min(20, P.hp + ITEMS[s.id].food); renderHearts();
    s.n--; if (s.n <= 0) inv[sel] = null;
    renderHotbar(); sfx.eat(); return;
  }
  if (!s || s.id >= 100 || !hit) return;
  let x = hit.x + hit.n[0], y = hit.y + hit.n[1], z = hit.z + hit.n[2];
  if (BLOCKS[hit.id].plant) { x = hit.x; y = hit.y; z = hit.z; }
  if (y < 1 || y >= CH) return;
  const cur = getBlock(x, y, z);
  if (cur > 0 && cur !== B.WATER && !BLOCKS[cur].plant) return;
  const d = BLOCKS[s.id];
  if (d.plant) { const below = getBlock(x, y - 1, z); if (below !== B.GRASS && below !== B.DIRT && below !== B.SNOW) return; }
  if (d.solid) {
    // don't place inside the player or another entity
    if (x + 1 > P.p[0] - HW && x < P.p[0] + HW && z + 1 > P.p[2] - HW && z < P.p[2] + HW && y + 1 > P.p[1] && y < P.p[1] + PH) return;
    for (const m of mobs.values()) { const md = MOBS[m.type]; if (x + 1 > m.x - md.hw && x < m.x + md.hw && z + 1 > m.z - md.hw && z < m.z + md.hw && y + 1 > m.y && y < m.y + md.h) return; }
  }
  setBlock(x, y, z, s.id, true);
  s.n--; if (s.n <= 0) inv[sel] = null;
  renderHotbar(); sfx.place(); swing = 1;
}
function hurt(amount, kx = 0, kz = 0, how = 'died') {
  if (!P.alive || P.invuln > 0 || P.fly && amount < 100) return;
  P.hp -= amount; P.invuln = 0.5; P.lastHurt = performance.now();
  P.v[0] += kx * 7; P.v[2] += kz * 7; P.v[1] = Math.max(P.v[1], 5);
  sfx.hurt();
  $('vignette').style.background = 'radial-gradient(ellipse at center, transparent 40%, rgba(200,0,0,.55) 100%)';
  setTimeout(() => $('vignette').style.background = '', 250);
  if (P.hp <= 0) {
    P.hp = 0; P.alive = false;
    $('deadmsg').textContent = 'You ' + how + '.';
    net({ t: 'died', how });
    setMode('dead'); document.exitPointerLock?.();
  }
  renderHearts();
}

// ---------------------------------------------------------------- particles
function spawnParticles(x, y, z, id, n) {
  const tile = id >= 100 ? ITEMS[id].icon : BLOCKS[id].tex[1];
  const c = R.avgColor[tile] || [1, 1, 1];
  for (let i = 0; i < n; i++) particles.push({ p: [x + (Math.random() - 0.5) * 0.6, y + (Math.random() - 0.5) * 0.6, z + (Math.random() - 0.5) * 0.6], v: [(Math.random() - 0.5) * 4, Math.random() * 4, (Math.random() - 0.5) * 4], life: 0.6 + Math.random() * 0.5, c, s: 0.08 + Math.random() * 0.08 });
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i];
    q.life -= dt; if (q.life <= 0) { particles.splice(i, 1); continue; }
    q.v[1] -= 15 * dt;
    const np = [q.p[0] + q.v[0] * dt, q.p[1] + q.v[1] * dt, q.p[2] + q.v[2] * dt];
    if (isSolid(Math.floor(np[0]), Math.floor(np[1]), Math.floor(np[2]))) { q.v = [q.v[0] * 0.3, 0, q.v[2] * 0.3]; } else q.p = np;
  }
}

// ---------------------------------------------------------------- player physics
function updatePlayer(dt) {
  if (!P.alive) return;
  const ctl = mode === 'play';
  const fwd = (ctl && keys.KeyW ? 1 : 0) - (ctl && keys.KeyS ? 1 : 0);
  const str = (ctl && keys.KeyD ? 1 : 0) - (ctl && keys.KeyA ? 1 : 0);
  const sprint = ctl && (keys.ShiftLeft || keys.ShiftRight || keys.ControlLeft);
  const jump = ctl && keys.Space;
  const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw), rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
  let mx = fx * fwd + rx * str, mz = fz * fwd + rz * str;
  const ml = Math.hypot(mx, mz); if (ml > 0) { mx /= ml; mz /= ml; }
  const feet = getBlock(Math.floor(P.p[0]), Math.floor(P.p[1] + 0.3), Math.floor(P.p[2]));
  const head = getBlock(Math.floor(P.p[0]), Math.floor(P.p[1] + EYE), Math.floor(P.p[2]));
  P.inWater = feet === B.WATER; P.headInWater = head === B.WATER;
  let speed = P.fly ? (sprint ? 20 : 11) : sprint && !P.fly ? 6.2 : 4.3;
  if (P.inWater && !P.fly) speed *= 0.55;
  const accel = P.onGround || P.fly ? 14 : 4;
  const k = Math.min(1, dt * accel);
  P.v[0] += (mx * speed - P.v[0]) * k;
  P.v[2] += (mz * speed - P.v[2]) * k;
  if (P.fly) {
    const up = (jump ? 1 : 0) - (sprint && !fwd && !str ? 0 : 0) - (ctl && (keys.ShiftLeft || keys.ShiftRight) ? 1 : 0);
    P.v[1] += (up * 9 - P.v[1]) * Math.min(1, dt * 10);
  } else if (P.inWater) {
    P.v[1] -= 9 * dt; if (P.v[1] < -3.5) P.v[1] = -3.5;
    if (jump) P.v[1] = Math.min(P.v[1] + 28 * dt, 3.6);
  } else {
    P.v[1] -= 28 * dt; if (P.v[1] < -45) P.v[1] = -45;
    if (jump && P.onGround) P.v[1] = 8.6;
  }
  const vyBefore = P.v[1];
  const r = moveBox(isSolid, P.p, P.v, dt, HW, PH);
  // auto-step up 1 block when walking into a wall on the ground (not for player: we use jump) -> skip
  if (r.onGround && !P.onGround && !P.fly && !P.inWater && vyBefore < -14) hurt(Math.round((-vyBefore - 14) * 0.9), 0, 0, 'fell from a high place');
  P.onGround = r.onGround;
  if (P.p[1] < -20) { hurt(100, 0, 0, 'fell out of the world'); }
  P.walk += Math.hypot(P.v[0], P.v[2]) * dt;
  // cactus hurts
  const below = getBlock(Math.floor(P.p[0]), Math.floor(P.p[1] - 0.1), Math.floor(P.p[2]));
  if (below === B.CACTUS) hurt(1, 0, 0, 'hugged a cactus');
  for (const [dx, dz] of [[HW + 0.05, 0], [-HW - 0.05, 0], [0, HW + 0.05], [0, -HW - 0.05]]) if (getBlock(Math.floor(P.p[0] + dx), Math.floor(P.p[1] + 0.5), Math.floor(P.p[2] + dz)) === B.CACTUS) hurt(1, -Math.sign(dx), -Math.sign(dz), 'hugged a cactus');
  // regen
  P.invuln = Math.max(0, P.invuln - dt);
  if (P.hp < 20 && performance.now() - P.lastHurt > 5000) { P.regen += dt; if (P.regen > 2.5) { P.regen = 0; P.hp++; renderHearts(); } }
}

// ---------------------------------------------------------------- networking
function wsURL() { const u = new URL('ws', location.href); u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'; u.hash = ''; return u.href; }
function net(o) { if (ws && wsReady) ws.send(JSON.stringify(o)); }
function connect(name, seed) {
  wantConnection = true;
  ws = new WebSocket(wsURL());
  ws.onopen = () => { wsReady = true; ws.send(JSON.stringify({ t: 'join', name, seed })); };
  ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch { return; } onNet(m); };
  ws.onclose = () => {
    wsReady = false;
    if (!wantConnection) return;
    if (world) toast('Connection lost, reconnecting...');
    setTimeout(() => connect(name, seed), 2000);
  };
}
function onNet(m) {
  switch (m.t) {
    case 'welcome': {
      const first = !world;
      myId = m.id; seedPhrase = m.seed; spawn = m.spawn;
      worldTime = m.time; timeSyncedAt = performance.now();
      if (first) {
        world = new World(m.seed);
        for (const [x, y, z, id] of m.edits) world.recordEdit(x, y, z, id);
        P.p = [...spawn];
        setMode('loading');
        toast('Generating world...');
      } else {
        for (const [x, y, z, id] of m.edits) if (getBlock(x, y, z) !== id) setBlock(x, y, z, id, false); else world.recordEdit(x, y, z, id);
      }
      chatLine(null, `Welcome to "${m.seed}". Press E for crafting, T to chat, /help for commands.`);
      break;
    }
    case 'snap': {
      worldTime = m.time; timeSyncedAt = performance.now();
      const seenP = new Set();
      for (const [id, name, x, y, z, yaw, pitch, held, alive, color] of m.players) {
        if (id === myId) continue;
        seenP.add(id);
        let rp = remotePlayers.get(id);
        if (!rp) { rp = { id, name, x, y, z, yaw, pitch, walk: 0, color }; remotePlayers.set(id, rp); }
        Object.assign(rp, { tx: x, ty: y, tz: z, tyaw: yaw, tpitch: pitch, held, alive, name, color });
      }
      for (const id of remotePlayers.keys()) if (!seenP.has(id)) remotePlayers.delete(id);
      const seenM = new Set();
      for (const [id, type, x, y, z, yaw, hp, hurtF] of m.mobs) {
        seenM.add(id);
        let mb = mobs.get(id);
        if (!mb) { mb = { id, type, x, y, z, yaw, walk: 0, flash: 0 }; mobs.set(id, mb); }
        Object.assign(mb, { tx: x, ty: y, tz: z, tyaw: yaw, hp });
        if (hurtF) mb.flash = Math.max(mb.flash, 0.15);
      }
      for (const id of mobs.keys()) if (!seenM.has(id)) mobs.delete(id);
      break;
    }
    case 'set': setBlock(m.x, m.y, m.z, m.id, false); break;
    case 'hurt': hurt(m.amount, m.kx, m.kz, 'were slain by a ' + m.by); break;
    case 'give': addItem(m.item, m.n); toast(`+${m.n} ${itemName(m.item)}`); sfx.pick(); break;
    case 'kill': {
      const def = MOBS[m.type];
      for (let i = 0; i < 3; i++) particles.push(...Array.from({ length: 8 }, () => ({ p: [m.x, m.y + def.h * Math.random(), m.z], v: [(Math.random() - 0.5) * 5, Math.random() * 5, (Math.random() - 0.5) * 5], life: 0.8, c: [0.9, 0.9, 0.9], s: 0.15 })));
      sfx.kill(); mobs.delete(m.id);
      break;
    }
    case 'chat': chatLine(m.from, m.text); break;
    case 'leave': remotePlayers.delete(m.id); break;
  }
}
let posTimer = 0;
function sendPos(dt) {
  posTimer -= dt;
  if (posTimer > 0) return;
  posTimer = 0.1;
  net({ t: 'pos', x: +P.p[0].toFixed(2), y: +P.p[1].toFixed(2), z: +P.p[2].toFixed(2), yaw: +P.yaw.toFixed(2), pitch: +P.pitch.toFixed(2), held: heldId(), alive: P.alive });
}

// ---------------------------------------------------------------- entity drawing
const hex = h => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
function part(base, o, s, color, rotX = 0, pivotY = null) {
  const py = pivotY === null ? o[1] + s[1] : pivotY;
  const m = M4.chain(base, M4.trans(o[0], py, o[2]), M4.rotX(rotX), M4.trans(0, o[1] - py, 0), M4.scale(s[0], s[1], s[2]));
  R.box(m, color);
}
function tint(c, f) { return f > 0 ? [Math.min(1, c[0] + 0.6), c[1] * 0.4, c[2] * 0.4] : c; }
function drawHumanoid(x, y, z, yaw, pitch, walk, cols, sc = 1, opts = {}) {
  const base = M4.chain(M4.trans(x, y, z), M4.rotY(yaw), M4.scale(sc, sc, sc));
  const sw = Math.sin(walk * 2.2) * 0.7;
  part(base, [-0.125, 0, 0], [0.24, 0.75, 0.25], cols.legs, sw);
  part(base, [0.125, 0, 0], [0.24, 0.75, 0.25], cols.legs, -sw);
  part(base, [0, 0.75, 0], [0.5, 0.65, 0.27], cols.body);
  const armRot = opts.zombie ? -1.45 + sw * 0.15 : 0;
  part(base, [-0.36, 0.75, 0], [0.2, 0.65, 0.2], cols.arms, armRot - sw * (opts.zombie ? 0 : 1) + (opts.swing || 0));
  part(base, [0.36, 0.75, 0], [0.2, 0.65, 0.2], cols.arms, armRot + sw * (opts.zombie ? 0 : 1));
  const hb = M4.chain(base, M4.trans(0, 1.4, 0), M4.rotX(pitch || 0));
  R.box(M4.mul(hb, M4.scale(0.46, 0.46, 0.46)), cols.head);
  if (cols.eyes) {
    R.box(M4.chain(hb, M4.trans(-0.1, 0.22, -0.235), M4.scale(0.09, 0.06, 0.02)), cols.eyes, !!opts.glow);
    R.box(M4.chain(hb, M4.trans(0.1, 0.22, -0.235), M4.scale(0.09, 0.06, 0.02)), cols.eyes, !!opts.glow);
  }
  if (opts.tusks) {
    R.box(M4.chain(hb, M4.trans(-0.14, 0.04, -0.25), M4.scale(0.05, 0.12, 0.05)), [0.95, 0.95, 0.85]);
    R.box(M4.chain(hb, M4.trans(0.14, 0.04, -0.25), M4.scale(0.05, 0.12, 0.05)), [0.95, 0.95, 0.85]);
  }
}
function drawMob(m) {
  const f = m.flash > 0 ? 1 : 0;
  if (m.type === 'gloom') {
    drawHumanoid(m.x, m.y, m.z, m.yaw, 0, m.walk, { legs: tint([0.18, 0.12, 0.28], f), body: tint([0.25, 0.18, 0.38], f), arms: tint([0.52, 0.38, 0.68], f), head: tint([0.55, 0.4, 0.7], f), eyes: [1, 0.95, 0.3] }, 1.05, { zombie: true, glow: true });
  } else if (m.type === 'brute') {
    drawHumanoid(m.x, m.y, m.z, m.yaw, 0, m.walk * 0.7, { legs: tint([0.3, 0.32, 0.25], f), body: tint([0.42, 0.5, 0.36], f), arms: tint([0.45, 0.55, 0.38], f), head: tint([0.45, 0.55, 0.38], f), eyes: [1, 0.3, 0.2] }, 1.4, { glow: true, tusks: true });
  } else if (m.type === 'skitter') {
    const base = M4.chain(M4.trans(m.x, m.y, m.z), M4.rotY(m.yaw));
    const c = tint([0.35, 0.16, 0.12], f);
    R.box(M4.chain(base, M4.trans(0, 0.25, 0.15), M4.scale(0.9, 0.45, 0.9)), c);
    R.box(M4.chain(base, M4.trans(0, 0.25, -0.5), M4.scale(0.55, 0.45, 0.45)), tint([0.25, 0.1, 0.08], f));
    R.box(M4.chain(base, M4.trans(-0.13, 0.5, -0.73), M4.scale(0.08, 0.08, 0.02)), [1, 0.1, 0.1], true);
    R.box(M4.chain(base, M4.trans(0.13, 0.5, -0.73), M4.scale(0.08, 0.08, 0.02)), [1, 0.1, 0.1], true);
    for (let i = 0; i < 4; i++) for (const side of [-1, 1]) {
      const a = Math.sin(m.walk * 4 + i * 1.3 + (side > 0 ? 1.5 : 0)) * 0.35;
      const lm = M4.chain(base, M4.trans(side * 0.4, 0.45, -0.25 + i * 0.25), M4.rotY(a), M4.rotZ(side * 1.1), M4.trans(0, -0.7, 0), M4.scale(0.07, 0.7, 0.07));
      R.box(lm, c);
    }
  } else if (m.type === 'puff') {
    const base = M4.chain(M4.trans(m.x, m.y, m.z), M4.rotY(m.yaw));
    const sw = Math.sin(m.walk * 4) * 0.5;
    const c = tint([0.96, 0.88, 0.93], f);
    for (const [lx, lz, s] of [[-0.2, -0.2, 1], [0.2, -0.2, -1], [-0.2, 0.2, -1], [0.2, 0.2, 1]]) part(base, [lx, 0, lz], [0.15, 0.3, 0.15], [0.9, 0.6, 0.3], sw * s);
    R.box(M4.chain(base, M4.trans(0, 0.28, 0.05), M4.scale(0.8, 0.6, 0.85)), c);
    R.box(M4.chain(base, M4.trans(0, 0.55, -0.45), M4.scale(0.42, 0.42, 0.36)), c);
    R.box(M4.chain(base, M4.trans(0, 0.65, -0.66), M4.scale(0.16, 0.1, 0.1)), [1, 0.6, 0.15]);
    R.box(M4.chain(base, M4.trans(-0.11, 0.8, -0.635), M4.scale(0.06, 0.06, 0.02)), [0.1, 0.1, 0.1]);
    R.box(M4.chain(base, M4.trans(0.11, 0.8, -0.635), M4.scale(0.06, 0.06, 0.02)), [0.1, 0.1, 0.1]);
  }
}

// labels pool
const labelEls = new Map();
function updateLabels(list) {
  const used = new Set();
  const box = $('labels');
  for (const L of list) {
    const p = R.project(L.x, L.y, L.z);
    if (!p) continue;
    used.add(L.key);
    let el = labelEls.get(L.key);
    if (!el) { el = document.createElement('div'); el.className = 'lbl'; box.appendChild(el); labelEls.set(L.key, el); }
    if (el._html !== L.html) { el.innerHTML = L.html; el._html = L.html; }
    el.style.left = p[0] + 'px'; el.style.top = p[1] + 'px';
  }
  for (const [k, el] of labelEls) if (!used.has(k)) { el.remove(); labelEls.delete(k); }
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------- sky
const stars = Array.from({ length: 140 }, (_, i) => { const a = Math.random() * Math.PI * 2, b = Math.random() * 1.3 + 0.1; return [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)]; });
function env() {
  const t = (worldTime + (performance.now() - timeSyncedAt) / 1000 / DAY_SECONDS) % 1;
  const h = Math.sin((t - 0.25) * Math.PI * 2);
  const day = Math.min(1, Math.max(0, (h + 0.15) / 0.4));
  const sun = 0.13 + 0.87 * day;
  const dayC = [0.55, 0.76, 0.98], nightC = [0.015, 0.02, 0.06], dusk = [0.95, 0.55, 0.35];
  let fog = dayC.map((c, i) => nightC[i] + (c - nightC[i]) * day);
  const duskAmt = Math.max(0, 1 - Math.abs(h) / 0.25) * 0.6;
  fog = fog.map((c, i) => c + (dusk[i] - c) * duskAmt);
  let fogFar = RD * CS - 6;
  if (P.headInWater) { fog = [0.08, 0.2, 0.45].map(c => c * (0.4 + 0.6 * day)); fogFar = 22; }
  return { t, h, sun, fog, fogFar };
}

// ---------------------------------------------------------------- main loop
let last = performance.now(), fpsAcc = 0, fpsN = 0, fps = 0, visibleChunks = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000); last = now;
  fpsAcc += dt; fpsN++; if (fpsAcc > 0.5) { fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; }
  if (!world) return;

  updateChunks(mode === 'loading' ? 30 : 6);
  if (mode === 'loading') {
    const pcx = Math.floor(P.p[0] / CS), pcz = Math.floor(P.p[2] / CS);
    let ready = true;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const c = chunks.get(ckey(pcx + dx, pcz + dz)); if (!c || !c.gpu && c.dirty) ready = false; }
    if (ready) { setMode(document.pointerLockElement === canvas ? 'play' : 'pause'); renderHotbar(); renderHearts(); $('pauseinfo').textContent = `World: "${seedPhrase}"`; }
  } else {
    updatePlayer(dt);
    updateDig(dt);
    attackCool -= dt;
    if (mouseR && mode === 'play') { rightRepeat -= dt; if (rightRepeat <= 0) { rightRepeat = 0.22; useItem(); } }
    sendPos(dt);
  }
  swing = Math.max(0, swing - dt * 4);
  updateParticles(dt);
  const k = Math.min(1, dt * 10);
  for (const e of [...remotePlayers.values(), ...mobs.values()]) {
    if (e.tx === undefined) continue;
    const ox = e.x, oz = e.z;
    e.x += (e.tx - e.x) * k; e.y += (e.ty - e.y) * k; e.z += (e.tz - e.z) * k;
    let dy = e.tyaw - e.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    e.yaw += dy * k;
    if (e.tpitch !== undefined) e.pitch = e.tpitch;
    e.walk += Math.hypot(e.x - ox, e.z - oz) * 2;
    if (e.flash) e.flash = Math.max(0, e.flash - dt);
  }

  // ---- render
  const E = env();
  const eye = eyePos();
  if (!P.fly && P.onGround) eye[1] += Math.sin(P.walk * 2.2) * 0.04;
  R.begin({ eye, yaw: P.yaw, pitch: P.pitch, fov: (keys.ShiftLeft && mode === 'play' && !P.fly && Math.hypot(P.v[0], P.v[2]) > 5 ? 80 : 72) * Math.PI / 180 }, E);
  // sky objects (no depth)
  R.gl.disable(R.gl.DEPTH_TEST);
  R.beginBoxes();
  const sa = (E.t - 0.25) * Math.PI * 2;
  const sd = [Math.cos(sa), Math.sin(sa), 0.25];
  R.box(M4.chain(M4.trans(eye[0] + sd[0] * 150, eye[1] + sd[1] * 150 - 7, eye[2] + sd[2] * 150), M4.scale(16, 16, 16)), [1, 0.95, 0.6], true);
  R.box(M4.chain(M4.trans(eye[0] - sd[0] * 150, eye[1] - sd[1] * 150 - 5, eye[2] - sd[2] * 150), M4.scale(10, 10, 10)), [0.85, 0.88, 0.95], true);
  if (E.sun < 0.5) { const a = (0.5 - E.sun) * 2; for (const s of stars) R.box(M4.chain(M4.trans(eye[0] + s[0] * 160, eye[1] + s[1] * 160, eye[2] + s[2] * 160), M4.scale(0.7, 0.7, 0.7)), [a, a, a * 0.95], true); }
  R.gl.enable(R.gl.DEPTH_TEST);
  visibleChunks = R.drawChunks(chunks.values());
  R.beginBoxes();
  const labels = [];
  for (const rp of remotePlayers.values()) {
    if (!rp.alive) continue;
    const c = hex(rp.color || '#4363d8');
    drawHumanoid(rp.x, rp.y, rp.z, rp.yaw, -rp.pitch, rp.walk, { legs: [0.2, 0.22, 0.4], body: c, arms: c, head: [0.93, 0.78, 0.62], eyes: [0.15, 0.15, 0.2] });
    if (rp.held) { const ic = R.avgColor[iconTile(rp.held)] || [1, 1, 1]; R.box(M4.chain(M4.trans(rp.x, rp.y, rp.z), M4.rotY(rp.yaw), M4.trans(0.36, 0.7, -0.15), M4.scale(0.15, 0.15, 0.15)), ic); }
    labels.push({ key: 'p' + rp.id, x: rp.x, y: rp.y + 2.1, z: rp.z, html: esc(rp.name) });
  }
  for (const m of mobs.values()) {
    drawMob(m);
    const def = MOBS[m.type];
    const d = Math.hypot(m.x - P.p[0], m.z - P.p[2]);
    if (m.hp < def.hp && d < 20) labels.push({ key: 'm' + m.id, x: m.x, y: m.y + def.h * (m.type === 'brute' ? 1.4 : 1.05) + 0.3, z: m.z, html: `${def.name}<div class="hp"><div style="width:${Math.max(0, 100 * m.hp / def.hp)}%"></div></div>` });
  }
  for (const q of particles) R.box(M4.chain(M4.trans(q.p[0], q.p[1], q.p[2]), M4.scale(q.s, q.s, q.s)), q.c);
  // block highlight
  if (mode === 'play' && P.alive) {
    const hit = raycast(eye, lookDir(), 5);
    if (hit) R.outline(hit.x, hit.y, hit.z);
  }
  // first-person held item
  if (mode !== 'menu' && P.alive) {
    const h = heldId();
    const sw = Math.sin(swing * Math.PI);
    const bob = Math.sin(P.walk * 2.2) * 0.02;
    const vm = M4.chain(M4.trans(eye[0], eye[1], eye[2]), M4.rotY(P.yaw), M4.rotX(P.pitch), M4.trans(0.38, -0.32 + bob - sw * 0.1, -0.55 - sw * 0.15), M4.rotX(-sw * 0.9));
    R.gl.clear(R.gl.DEPTH_BUFFER_BIT);
    if (h) {
      const c = R.avgColor[iconTile(h)] || [1, 1, 1];
      if (h >= 100 && ITEMS[h].tool) {
        R.box(M4.chain(vm, M4.rotX(-0.6), M4.scale(0.04, 0.35, 0.04)), [0.45, 0.32, 0.18]);
        R.box(M4.chain(vm, M4.rotX(-0.6), M4.trans(0, 0.3, 0), M4.scale(ITEMS[h].tool === 'sword' ? 0.06 : 0.2, ITEMS[h].tool === 'sword' ? 0.35 : 0.07, 0.06)), c);
      } else R.box(M4.chain(vm, M4.rotY(0.6), M4.scale(0.2, 0.2, 0.2)), c);
    } else R.box(M4.chain(vm, M4.rotX(-1.2), M4.scale(0.12, 0.4, 0.12)), [0.93, 0.78, 0.62]);
  }
  updateLabels(labels);

  // HUD text
  if (mode !== 'loading') {
    const clock = Math.floor(((E.t * 24) + 0) % 24);
    $('info').innerHTML = `${esc(seedPhrase)} · ${world.biomeAt(P.p[0], P.p[2])} · ${String(clock).padStart(2, '0')}:00 ${E.h < -0.05 ? '🌙' : '☀️'} · ${remotePlayers.size + 1} online${P.fly ? ' · ✈ fly' : ''}`;
  }
  if (showDebug) {
    $('debug').textContent = `${fps} fps\nxyz ${P.p.map(v => v.toFixed(1)).join(' ')}\nchunk ${Math.floor(P.p[0] / CS)},${Math.floor(P.p[2] / CS)}  loaded ${chunks.size}  drawn ${visibleChunks}\nmobs ${mobs.size}  players ${remotePlayers.size + 1}\ntime ${E.t.toFixed(3)}  hp ${P.hp}`;
  }
}

// ---------------------------------------------------------------- menu
const params = new URLSearchParams(location.hash.slice(1));
$('seed').value = params.get('seed') || localStorage.getItem('bh_seed') || '';
$('name').value = localStorage.getItem('bh_name') || '';
fetch('api/me').then(r => r.json()).then(j => { if (!$('name').value && j.name) $('name').value = j.name; }).catch(() => { });
const WORDS = ['amber', 'frost', 'hollow', 'crimson', 'whisper', 'iron', 'mossy', 'sunken', 'silver', 'ember', 'quiet', 'thunder', 'velvet', 'ancient', 'glimmer', 'lonely', 'river', 'peak', 'meadow', 'canyon', 'harbor', 'spire', 'grove', 'dune', 'tundra', 'lantern', 'owl', 'fox', 'comet', 'island'];
$('random').onclick = () => { const w = () => WORDS[Math.floor(Math.random() * WORDS.length)]; $('seed').value = `${w()} ${w()} ${w()}`; };
function refreshWorlds() {
  fetch('api/worlds').then(r => r.json()).then(list => {
    $('worlds').innerHTML = list.length ? '<div style="color:#a8b3c7;margin-bottom:4px">Worlds with players online (click to join):</div>' + list.map(w => `<div class="w" data-seed="${esc(w.seed)}">🌍 <b>${esc(w.seed)}</b> — ${w.players.map(esc).join(', ')}</div>`).join('') : '';
    for (const el of $('worlds').querySelectorAll('.w')) el.onclick = () => { $('seed').value = el.dataset.seed; };
  }).catch(() => { });
}
refreshWorlds();
const worldsTimer = setInterval(() => { if (mode === 'menu') refreshWorlds(); else clearInterval(worldsTimer); }, 4000);
$('play').onclick = start;
$('seed').addEventListener('keydown', e => { if (e.key === 'Enter') start(); });
function start() {
  audio();
  if (!$('seed').value.trim()) $('random').onclick();
  const seed = $('seed').value.trim(), name = $('name').value.trim();
  localStorage.setItem('bh_seed', seed); localStorage.setItem('bh_name', name);
  history.replaceState(null, '', '#seed=' + encodeURIComponent(seed));
  $('play').disabled = true;
  setMode('loading');
  $('hud').classList.remove('hidden');
  connect(name, seed);
  lock();
}
renderHearts();
requestAnimationFrame(frame);
