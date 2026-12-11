// Shared world logic: used by the browser client and the Node server.
// Everything here must be deterministic so every player sees the same world for a seed phrase.

export const CS = 16;      // chunk size (x, z)
export const CH = 64;      // world height
export const SEA = 22;     // sea level
export const DAY_SECONDS = 600;

// ---------------------------------------------------------------- blocks
export const B = {
  AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, SAND: 4, WATER: 5, LOG: 6, LEAVES: 7, PLANKS: 8,
  COBBLE: 9, COAL_ORE: 10, IRON_ORE: 11, CRYSTAL_ORE: 12, BEDROCK: 13, GLASS: 14, SNOW: 15,
  BRICK: 16, TABLE: 17, CACTUS: 18, GRAVEL: 19, LANTERN: 20, TALLGRASS: 21, FLOWER: 22,
  PINE_LOG: 23, PINE_LEAVES: 24, ICE: 25,
};

// tex: [top, side, bottom] atlas tile indices
// tool: which tool type mines it fast; tier: minimum pickaxe tier needed for a drop
export const BLOCKS = [];
function def(id, o) { BLOCKS[id] = Object.assign({ id, solid: true, opaque: true, hard: 1, tool: null, tier: 0, drop: id, plant: false, light: 0 }, o); }
def(B.AIR, { name: 'Air', solid: false, opaque: false, hard: 0, drop: 0, tex: [0, 0, 0] });
def(B.GRASS, { name: 'Grass', hard: 0.6, tool: 'shovel', drop: B.DIRT, tex: [0, 1, 2] });
def(B.DIRT, { name: 'Dirt', hard: 0.5, tool: 'shovel', tex: [2, 2, 2] });
def(B.STONE, { name: 'Stone', hard: 1.5, tool: 'pick', tier: 1, drop: B.COBBLE, tex: [3, 3, 3] });
def(B.SAND, { name: 'Sand', hard: 0.5, tool: 'shovel', tex: [4, 4, 4] });
def(B.WATER, { name: 'Water', solid: false, opaque: false, hard: -1, drop: 0, tex: [5, 5, 5] });
def(B.LOG, { name: 'Log', hard: 2, tool: 'axe', tex: [7, 6, 7] });
def(B.LEAVES, { name: 'Leaves', opaque: false, hard: 0.2, drop: 0, tex: [8, 8, 8] });
def(B.PLANKS, { name: 'Planks', hard: 2, tool: 'axe', tex: [9, 9, 9] });
def(B.COBBLE, { name: 'Cobblestone', hard: 2, tool: 'pick', tier: 1, tex: [10, 10, 10] });
def(B.COAL_ORE, { name: 'Coal Ore', hard: 3, tool: 'pick', tier: 1, drop: 102, tex: [11, 11, 11] });
def(B.IRON_ORE, { name: 'Iron Ore', hard: 3, tool: 'pick', tier: 2, tex: [12, 12, 12] });
def(B.CRYSTAL_ORE, { name: 'Crystal Ore', hard: 4, tool: 'pick', tier: 3, drop: 104, tex: [13, 13, 13] });
def(B.BEDROCK, { name: 'Bedrock', hard: -1, drop: 0, tex: [14, 14, 14] });
def(B.GLASS, { name: 'Glass', opaque: false, hard: 0.3, tex: [15, 15, 15] });
def(B.SNOW, { name: 'Snowy Grass', hard: 0.6, tool: 'shovel', drop: B.DIRT, tex: [16, 17, 2] });
def(B.BRICK, { name: 'Stone Bricks', hard: 2, tool: 'pick', tier: 1, tex: [18, 18, 18] });
def(B.TABLE, { name: 'Workbench', hard: 2, tool: 'axe', tex: [19, 20, 9] });
def(B.CACTUS, { name: 'Cactus', hard: 0.4, tex: [22, 21, 22] });
def(B.GRAVEL, { name: 'Gravel', hard: 0.6, tool: 'shovel', tex: [23, 23, 23] });
def(B.LANTERN, { name: 'Lantern', hard: 0.3, light: 1, tex: [26, 26, 26] });
def(B.TALLGRASS, { name: 'Tall Grass', solid: false, opaque: false, plant: true, hard: 0, drop: 0, tex: [24, 24, 24] });
def(B.FLOWER, { name: 'Flower', solid: false, opaque: false, plant: true, hard: 0, tex: [25, 25, 25] });
def(B.PINE_LOG, { name: 'Pine Log', hard: 2, tool: 'axe', tex: [28, 27, 28] });
def(B.PINE_LEAVES, { name: 'Pine Needles', opaque: false, hard: 0.2, drop: 0, tex: [29, 29, 29] });
def(B.ICE, { name: 'Ice', opaque: false, hard: 0.5, tool: 'pick', drop: 0, tex: [30, 30, 30] });

// ---------------------------------------------------------------- items (ids >= 100)
// kind: tool (pick/axe/shovel/sword) | food | material
export const ITEMS = {};
function item(id, o) { ITEMS[id] = Object.assign({ id, stack: 64 }, o); }
item(101, { name: 'Stick', icon: 32 });
item(102, { name: 'Coal', icon: 33 });
item(103, { name: 'Iron Ingot', icon: 34 });
item(104, { name: 'Crystal', icon: 35 });
item(105, { name: 'Raw Meat', icon: 52, food: 3 });
item(106, { name: 'Roast', icon: 53, food: 8 });
item(107, { name: 'Gloom Dust', icon: 54 });
const TIERS = [
  { n: 'Wooden', mat: B.PLANKS, speed: 2, dur: 60, dmg: 0 },
  { n: 'Stone', mat: B.COBBLE, speed: 4, dur: 130, dmg: 1 },
  { n: 'Iron', mat: 103, speed: 6, dur: 250, dmg: 2 },
  { n: 'Crystal', mat: 104, speed: 9, dur: 1500, dmg: 3 },
];
export const TOOL_IDS = {};
TIERS.forEach((t, i) => {
  const base = 110 + i * 4;
  item(base, { name: t.n + ' Pickaxe', icon: 36 + i, tool: 'pick', tier: i + 1, speed: t.speed, dur: t.dur, stack: 1, dmg: 2 + t.dmg });
  item(base + 1, { name: t.n + ' Axe', icon: 44 + i, tool: 'axe', tier: i + 1, speed: t.speed, dur: t.dur, stack: 1, dmg: 3 + t.dmg });
  item(base + 2, { name: t.n + ' Shovel', icon: 48 + i, tool: 'shovel', tier: i + 1, speed: t.speed, dur: t.dur, stack: 1, dmg: 1.5 + t.dmg });
  item(base + 3, { name: t.n + ' Sword', icon: 40 + i, tool: 'sword', tier: i + 1, speed: 1.5, dur: t.dur, stack: 1, dmg: 4 + t.dmg * 1.5 });
  TOOL_IDS[i] = base;
});

export function info(id) { return id >= 100 ? ITEMS[id] : BLOCKS[id]; }
export function itemName(id) { const d = info(id); return d ? d.name : '?'; }
export function maxStack(id) { return id >= 100 ? ITEMS[id].stack : 64; }
export function iconTile(id) { return id >= 100 ? ITEMS[id].icon : BLOCKS[id].tex[1]; }

// ---------------------------------------------------------------- recipes
// need: [[id, count], ...]; table: requires standing near a workbench
export const RECIPES = [
  { out: [B.PLANKS, 4], need: [[B.LOG, 1]] },
  { out: [B.PLANKS, 4], need: [[B.PINE_LOG, 1]] },
  { out: [101, 4], need: [[B.PLANKS, 2]] },
  { out: [B.TABLE, 1], need: [[B.PLANKS, 4]] },
  { out: [B.LANTERN, 4], need: [[102, 1], [101, 1]] },
  { out: [103, 1], need: [[B.IRON_ORE, 1], [102, 1]] },
  { out: [B.GLASS, 4], need: [[B.SAND, 4], [102, 1]] },
  { out: [B.BRICK, 4], need: [[B.COBBLE, 4]] },
  { out: [106, 1], need: [[105, 1], [102, 1]] },
  { out: [104, 1], need: [[107, 6], [B.GLASS, 1]], table: true },
];
TIERS.forEach((t, i) => {
  const b = 110 + i * 4;
  RECIPES.push({ out: [b, 1], need: [[t.mat, 3], [101, 2]], table: true });
  RECIPES.push({ out: [b + 1, 1], need: [[t.mat, 3], [101, 2]], table: true });
  RECIPES.push({ out: [b + 2, 1], need: [[t.mat, 1], [101, 2]], table: true });
  RECIPES.push({ out: [b + 3, 1], need: [[t.mat, 2], [101, 1]], table: true });
});

// Seconds to break block `id` while holding item `held` (0 = hand). Infinity = unbreakable.
export function breakTime(id, held) {
  const d = BLOCKS[id];
  if (!d || d.hard < 0) return Infinity;
  if (d.hard === 0) return 0.05;
  const t = held >= 100 ? ITEMS[held] : null;
  let speed = 1;
  if (t && t.tool && t.tool === d.tool) speed = t.speed;
  if (t && t.tool === 'sword' && (id === B.LEAVES || id === B.PINE_LEAVES)) speed = 3;
  let time = d.hard * 1.5 / speed;
  if (d.tier > 0 && !(t && t.tool === 'pick' && t.tier >= d.tier)) time *= 3.3;
  return time;
}
// What dropping block `id` gives with `held` item; returns 0 for nothing.
export function blockDrop(id, held, rnd) {
  const d = BLOCKS[id];
  if (d.tier > 0) {
    const t = held >= 100 ? ITEMS[held] : null;
    if (!(t && t.tool === 'pick' && t.tier >= d.tier)) return 0;
  }
  if (id === B.LEAVES || id === B.PINE_LEAVES) return rnd < 0.18 ? 101 : 0;
  if (id === B.GRAVEL && rnd < 0.15) return 102;
  return d.drop;
}

// ---------------------------------------------------------------- hashing & noise
export function hashStr(s) {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash3(seed, x, y, z) {
  let h = seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440670441);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

class Noise {
  constructor(seed) {
    const r = mulberry32(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
    this.p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.p[i] = p[i & 255];
  }
  n2(x, y) {
    const p = this.p;
    const X = Math.floor(x), Y = Math.floor(y);
    x -= X; y -= Y;
    const xi = X & 255, yi = Y & 255;
    const u = fade(x), v = fade(y);
    const a = p[xi] + yi, b = p[xi + 1] + yi;
    return lerp(v,
      lerp(u, grad2(p[a], x, y), grad2(p[b], x - 1, y)),
      lerp(u, grad2(p[a + 1], x, y - 1), grad2(p[b + 1], x - 1, y - 1)));
  }
  n3(x, y, z) {
    const p = this.p;
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    x -= X; y -= Y; z -= Z;
    const xi = X & 255, yi = Y & 255, zi = Z & 255;
    const u = fade(x), v = fade(y), w = fade(z);
    const A = p[xi] + yi, AA = p[A] + zi, AB = p[A + 1] + zi;
    const Bq = p[xi + 1] + yi, BA = p[Bq] + zi, BB = p[Bq + 1] + zi;
    return lerp(w,
      lerp(v, lerp(u, grad3(p[AA], x, y, z), grad3(p[BA], x - 1, y, z)),
        lerp(u, grad3(p[AB], x, y - 1, z), grad3(p[BB], x - 1, y - 1, z))),
      lerp(v, lerp(u, grad3(p[AA + 1], x, y, z - 1), grad3(p[BA + 1], x - 1, y, z - 1)),
        lerp(u, grad3(p[AB + 1], x, y - 1, z - 1), grad3(p[BB + 1], x - 1, y - 1, z - 1))));
  }
  fbm2(x, y, oct) {
    let s = 0, a = 1, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { s += a * this.n2(x * f, y * f); n += a; a *= 0.5; f *= 2; }
    return s / n;
  }
}
function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
function lerp(t, a, b) { return a + t * (b - a); }
function grad2(h, x, y) { switch (h & 7) { case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y; case 4: return x; case 5: return -x; case 6: return y; default: return -y; } }
function grad3(h, x, y, z) {
  h &= 15;
  const u = h < 8 ? x : y, v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
  return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
}

// ---------------------------------------------------------------- world generation
export const BIOME = { PLAINS: 0, FOREST: 1, DESERT: 2, SNOW: 3, MOUNTAIN: 4, BEACH: 5, OCEAN: 6 };
export const BIOME_NAMES = ['Plains', 'Forest', 'Desert', 'Tundra', 'Mountains', 'Beach', 'Ocean'];

export class World {
  constructor(seedPhrase) {
    this.seedPhrase = seedPhrase;
    const s = hashStr(seedPhrase);
    this.seed = s;
    this.nH = new Noise(s);
    this.nM = new Noise(s + 1);
    this.nT = new Noise(s + 2);
    this.nW = new Noise(s + 3);
    this.nC1 = new Noise(s + 4);
    this.nC2 = new Noise(s + 5);
    this.nR = new Noise(s + 6);
    this.edits = new Map(); // chunkKey -> Map(localIndex -> id)
  }
  column(x, z) {
    const t = this.nT.fbm2(x / 380, z / 380, 2);
    const w = this.nW.fbm2(x / 300 + 50, z / 300 + 50, 2);
    const base = this.nH.fbm2(x / 140, z / 140, 4);
    const rough = this.nR.fbm2(x / 40, z / 40, 2);
    let m = this.nM.fbm2(x / 260, z / 260, 3);
    m = Math.max(0, m - 0.05) * 2.2;
    let h = SEA + 3 + base * 16 + rough * 3 + m * m * 70;
    if (base < -0.25) h -= (-0.25 - base) * 30; // oceans
    h = Math.max(3, Math.min(CH - 6, Math.floor(h)));
    let biome;
    if (h < SEA - 1) biome = BIOME.OCEAN;
    else if (h <= SEA + 1) biome = t > 0.2 ? BIOME.DESERT : BIOME.BEACH;
    else if (h > SEA + 24) biome = BIOME.MOUNTAIN;
    else if (t > 0.18 && w < 0.05) biome = BIOME.DESERT;
    else if (t < -0.2) biome = BIOME.SNOW;
    else if (w > 0.08) biome = BIOME.FOREST;
    else biome = BIOME.PLAINS;
    return { h, biome };
  }
  biomeAt(x, z) { return BIOME_NAMES[this.column(Math.floor(x), Math.floor(z)).biome]; }

  generateChunk(cx, cz) {
    const data = new Uint8Array(CS * CS * CH);
    const seed = this.seed;
    const x0 = cx * CS, z0 = cz * CS;
    // column cache with 3-block margin for trees
    const M = 3, W = CS + M * 2;
    const cols = new Array(W * W);
    for (let dz = 0; dz < W; dz++) for (let dx = 0; dx < W; dx++) cols[dz * W + dx] = this.column(x0 + dx - M, z0 + dz - M);

    for (let lz = 0; lz < CS; lz++) for (let lx = 0; lx < CS; lx++) {
      const wx = x0 + lx, wz = z0 + lz;
      const { h, biome } = cols[(lz + M) * W + lx + M];
      const top = biome === BIOME.DESERT || biome === BIOME.BEACH ? B.SAND
        : biome === BIOME.OCEAN ? (h < SEA - 6 ? B.GRAVEL : B.SAND)
          : biome === BIOME.SNOW ? B.SNOW
            : biome === BIOME.MOUNTAIN ? (h > SEA + 34 ? B.SNOW : B.STONE) : B.GRASS;
      const filler = top === B.SAND ? B.SAND : top === B.GRAVEL ? B.GRAVEL : top === B.STONE ? B.STONE : B.DIRT;
      for (let y = 0; y < CH; y++) {
        let id = B.AIR;
        if (y === 0) id = B.BEDROCK;
        else if (y < h - 3) {
          id = B.STONE;
          const r = hash3(seed, wx, y, wz);
          if (r < 0.014 && y < 52) id = B.COAL_ORE;
          else if (r < 0.022 && y < 36) id = B.IRON_ORE;
          else if (r < 0.0245 && y < 16) id = B.CRYSTAL_ORE;
          else if (y < 3 && r > 0.6) id = B.BEDROCK;
        } else if (y < h) id = filler;
        else if (y === h) id = top;
        else if (y <= SEA) id = (biome === BIOME.SNOW && y === SEA) ? B.ICE : B.WATER;
        // caves: two intersecting noise "worms"
        if (y > 1 && y <= h && id !== B.WATER && id !== B.BEDROCK && !(h <= SEA + 1 && y > h - 4)) {
          const a = this.nC1.n3(wx / 28, y / 18, wz / 28);
          if (Math.abs(a) < 0.09) {
            const b = this.nC2.n3(wx / 28, y / 18, wz / 28);
            if (Math.abs(b) < 0.09) id = y < 6 ? B.WATER : B.AIR;
          }
        }
        data[lx + lz * CS + y * CS * CS] = id;
      }
      // surface plants
      if (data[lx + lz * CS + h * CS * CS] === B.GRASS && h + 1 < CH) {
        const r = hash3(seed, wx, 7, wz);
        if (r < (biome === BIOME.PLAINS ? 0.12 : 0.05)) data[lx + lz * CS + (h + 1) * CS * CS] = r < 0.015 ? B.FLOWER : B.TALLGRASS;
      }
    }
    // trees and cacti (may cross chunk borders, so look at a margin)
    const set = (x, y, z, id, onlyAir) => {
      const lx = x - x0, lz = z - z0;
      if (lx < 0 || lz < 0 || lx >= CS || lz >= CS || y < 0 || y >= CH) return;
      const i = lx + lz * CS + y * CS * CS;
      if (onlyAir && data[i] !== B.AIR && data[i] !== B.TALLGRASS) return;
      data[i] = id;
    };
    for (let dz = 0; dz < W; dz++) for (let dx = 0; dx < W; dx++) {
      const { h, biome } = cols[dz * W + dx];
      if (h <= SEA || h > CH - 10) continue;
      const wx = x0 + dx - M, wz = z0 + dz - M;
      const r = hash3(seed, wx, 1234, wz);
      const density = biome === BIOME.FOREST ? 0.045 : biome === BIOME.PLAINS ? 0.006 : biome === BIOME.SNOW ? 0.02 : biome === BIOME.DESERT ? 0.006 : 0;
      if (r >= density) continue;
      // make sure ground is not carved away
      if (biome === BIOME.DESERT) {
        const ht = 2 + Math.floor(hash3(seed, wx, 77, wz) * 3);
        for (let i = 1; i <= ht; i++) set(wx, h + i, wz, B.CACTUS, true);
      } else if (biome === BIOME.SNOW) {
        const ht = 5 + Math.floor(hash3(seed, wx, 78, wz) * 4);
        for (let y = h + 2; y <= h + ht + 1; y++) {
          const rad = Math.max(0, Math.floor((h + ht + 1 - y) / 2.2));
          for (let ox = -rad; ox <= rad; ox++) for (let oz = -rad; oz <= rad; oz++) {
            if (Math.abs(ox) + Math.abs(oz) > rad + (rad > 1 ? 0 : 1)) continue;
            set(wx + ox, y, wz + oz, B.PINE_LEAVES, true);
          }
        }
        set(wx, h + ht + 2, wz, B.PINE_LEAVES, true);
        for (let i = 1; i <= ht; i++) set(wx, h + i, wz, B.PINE_LOG, false);
      } else {
        const ht = 4 + Math.floor(hash3(seed, wx, 79, wz) * 3);
        for (let y = h + ht - 2; y <= h + ht + 1; y++) {
          const rad = y >= h + ht ? 1 : 2;
          for (let ox = -rad; ox <= rad; ox++) for (let oz = -rad; oz <= rad; oz++) {
            if (rad === 2 && Math.abs(ox) === 2 && Math.abs(oz) === 2 && hash3(seed, wx + ox, y, wz + oz) < 0.6) continue;
            if (rad === 1 && y === h + ht + 1 && Math.abs(ox) + Math.abs(oz) > 1) continue;
            set(wx + ox, y, wz + oz, B.LEAVES, true);
          }
        }
        for (let i = 1; i <= ht; i++) set(wx, h + i, wz, B.LOG, false);
      }
      set(wx, h, wz, B.DIRT, false);
    }
    // player edits
    const ed = this.edits.get(cx + ',' + cz);
    if (ed) for (const [i, id] of ed) data[i] = id;
    return data;
  }

  // record an edit (does not touch cached chunks)
  recordEdit(x, y, z, id) {
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    const key = cx + ',' + cz;
    let m = this.edits.get(key);
    if (!m) { m = new Map(); this.edits.set(key, m); }
    m.set((x - cx * CS) + (z - cz * CS) * CS + y * CS * CS, id);
  }
  editList() {
    const out = [];
    for (const [key, m] of this.edits) {
      const [cx, cz] = key.split(',').map(Number);
      for (const [i, id] of m) {
        const lx = i % CS, lz = Math.floor(i / CS) % CS, y = Math.floor(i / (CS * CS));
        out.push([cx * CS + lx, y, cz * CS + lz, id]);
      }
    }
    return out;
  }

  spawnPoint() {
    for (let r = 0; r < 400; r += 4) {
      for (let a = 0; a < 8; a++) {
        const x = Math.round(Math.cos(a * Math.PI / 4) * r), z = Math.round(Math.sin(a * Math.PI / 4) * r);
        const c = this.column(x, z);
        if (c.h > SEA + 1 && c.h < SEA + 20) return [x + 0.5, c.h + 1.01, z + 0.5];
      }
    }
    return [0.5, CH - 2, 0.5];
  }
}

// ---------------------------------------------------------------- physics
// Moves an axis-aligned box (feet at p, half width hw, height h) through solid blocks.
// isSolid(x,y,z) -> bool. Mutates p and v. Returns { onGround, hitWall }.
export function moveBox(isSolid, p, v, dt, hw, h) {
  let onGround = false, hitWall = false;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])) * dt / 0.4));
  const sdt = dt / steps;
  for (let s = 0; s < steps; s++) {
    for (const ax of [1, 0, 2]) {
      const d = v[ax] * sdt;
      if (d === 0) continue;
      p[ax] += d;
      const x0 = Math.floor(p[0] - hw), x1 = Math.floor(p[0] + hw - 1e-7);
      const y0 = Math.floor(p[1]), y1 = Math.floor(p[1] + h - 1e-7);
      const z0 = Math.floor(p[2] - hw), z1 = Math.floor(p[2] + hw - 1e-7);
      let hit = false, edge = 0;
      for (let y = y0; y <= y1 && !hit; y++) for (let z = z0; z <= z1 && !hit; z++) for (let x = x0; x <= x1; x++) {
        if (isSolid(x, y, z)) { hit = true; edge = ax === 0 ? x : ax === 1 ? y : z; break; }
      }
      if (!hit) continue;
      const ext = ax === 1 ? 0 : hw;
      if (d > 0) p[ax] = edge - (ax === 1 ? h : hw) - 1e-4;
      else p[ax] = edge + 1 + ext + 1e-4;
      if (ax === 1 && d < 0) onGround = true;
      if (ax !== 1) hitWall = true;
      v[ax] = 0;
    }
  }
  return { onGround, hitWall };
}

// ---------------------------------------------------------------- mobs
export const MOBS = {
  gloom: { name: 'Gloom', hp: 20, dmg: 3, speed: 2.6, hw: 0.3, h: 1.9, hostile: true },
  skitter: { name: 'Skitter', hp: 12, dmg: 2, speed: 4.2, hw: 0.6, h: 0.8, hostile: true },
  brute: { name: 'Brute', hp: 45, dmg: 6, speed: 1.9, hw: 0.55, h: 2.5, hostile: true },
  puff: { name: 'Puff', hp: 8, dmg: 0, speed: 1.6, hw: 0.4, h: 0.9, hostile: false },
};
