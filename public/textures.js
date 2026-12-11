// Procedural 16x16 pixel textures packed into a 256x256 atlas (16x16 tiles).
import { mulberry32 } from './world.js';

export const TILE = 16, ATLAS = 256, PER_ROW = 16;

export function buildAtlas() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = ATLAS;
  const g = cv.getContext('2d');
  const img = g.createImageData(ATLAS, ATLAS);
  const avg = [];

  function tile(idx, fn) {
    const tx = (idx % PER_ROW) * TILE, ty = Math.floor(idx / PER_ROW) * TILE;
    const rnd = mulberry32(idx * 7919 + 17);
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const c = fn(x, y, rnd) || [0, 0, 0, 0];
      const o = ((ty + y) * ATLAS + tx + x) * 4;
      img.data[o] = clamp(c[0]); img.data[o + 1] = clamp(c[1]); img.data[o + 2] = clamp(c[2]); img.data[o + 3] = c[3] === undefined ? 255 : c[3];
      if ((c[3] === undefined ? 255 : c[3]) > 0) { sr += c[0]; sg += c[1]; sb += c[2]; n++; }
    }
    avg[idx] = n ? [sr / n / 255, sg / n / 255, sb / n / 255] : [1, 1, 1];
  }
  const clamp = v => Math.max(0, Math.min(255, v | 0));
  const noisy = (base, amt) => (x, y, r) => { const k = (r() - 0.5) * amt; return [base[0] + k, base[1] + k, base[2] + k]; };
  const grassC = [92, 158, 62], dirtC = [128, 90, 60], stoneC = [128, 128, 132];

  tile(0, noisy(grassC, 40));
  tile(1, (x, y, r) => { const k = (r() - 0.5) * 30; return y < 3 + ((x * 7) % 3 === 0 ? 1 : 0) ? [grassC[0] + k, grassC[1] + k, grassC[2] + k] : [dirtC[0] + k, dirtC[1] + k, dirtC[2] + k]; });
  tile(2, noisy(dirtC, 36));
  tile(3, (x, y, r) => { const k = (r() - 0.5) * 26 + ((x + y * 3) % 7 === 0 ? -18 : 0); return [stoneC[0] + k, stoneC[1] + k, stoneC[2] + k]; });
  tile(4, noisy([222, 208, 150], 22));
  tile(5, (x, y, r) => { const k = Math.sin((x + y * 0.5) * 0.8) * 10 + (r() - 0.5) * 10; return [40 + k, 90 + k, 200 + k]; });
  tile(6, (x, y, r) => { const k = (r() - 0.5) * 18 + (x % 4 === 0 ? -22 : 0); return [110 + k, 80 + k, 50 + k]; });
  tile(7, (x, y, r) => { const d = Math.hypot(x - 7.5, y - 7.5); const ring = Math.floor(d) % 2 ? 0 : 16; const k = (r() - 0.5) * 10; return d > 7 ? [110 + k, 80 + k, 50 + k] : [170 + ring + k, 135 + ring + k, 85 + k]; });
  tile(8, (x, y, r) => { const v = r(); if (v < 0.18) return [0, 0, 0, 0]; const k = (v - 0.5) * 50; return [52 + k, 120 + k, 40 + k]; });
  tile(9, (x, y, r) => { const k = (r() - 0.5) * 14 + (y % 4 === 3 ? -30 : 0) + ((y >> 2) % 2 ? (x === 4 ? -25 : 0) : (x === 12 ? -25 : 0)); return [178 + k, 140 + k, 88 + k]; });
  tile(10, (x, y, r) => { const cell = (Math.floor(x / 5 + (y % 10 < 5 ? 0 : 0.5)) * 13 + Math.floor(y / 5) * 7) % 5; const edge = x % 5 === 0 || y % 5 === 0; const k = (r() - 0.5) * 16 + cell * 6 - (edge ? 30 : 0); return [115 + k, 115 + k, 118 + k]; });
  const ore = (col) => (x, y, r) => { const k = (r() - 0.5) * 24; const spot = ((x * 31 + y * 17) % 11 < 2) && x > 1 && y > 1 && x < 14 && y < 14; return spot ? col.map(c => c + k) : [stoneC[0] + k, stoneC[1] + k, stoneC[2] + k]; };
  tile(11, ore([30, 30, 30]));
  tile(12, ore([210, 160, 120]));
  tile(13, ore([80, 230, 240]));
  tile(14, (x, y, r) => { const v = r(); const k = v * 80; return [30 + k, 30 + k, 34 + k]; });
  tile(15, (x, y) => (x === 0 || y === 0 || x === 15 || y === 15) ? [200, 230, 240] : (x === y + 3 || x === y + 4) && x > 4 && x < 12 ? [230, 245, 255, 160] : [0, 0, 0, 0]);
  tile(16, noisy([238, 242, 250], 14));
  tile(17, (x, y, r) => { const k = (r() - 0.5) * 20; return y < 4 + (x % 3 === 0 ? 1 : 0) ? [238 + k, 242 + k, 250 + k] : [dirtC[0] + k, dirtC[1] + k, dirtC[2] + k]; });
  tile(18, (x, y, r) => { const k = (r() - 0.5) * 12; const m = y % 8 === 7 || (y < 8 ? x === 7 : x === 15) || x === 15 && y < 8; return m ? [80 + k, 80 + k, 84 + k] : [140 + k, 140 + k, 146 + k]; });
  tile(19, (x, y, r) => { const k = (r() - 0.5) * 12; const grid = x === 0 || y === 0 || x === 15 || y === 15 || x === 7 || y === 7; return grid ? [90 + k, 60 + k, 35 + k] : [178 + k, 140 + k, 88 + k]; });
  tile(20, (x, y, r) => { const k = (r() - 0.5) * 12; if (y < 3) return [100 + k, 70 + k, 40 + k]; if ((x > 2 && x < 6 && y > 5 && y < 13)) return [150 + k, 150 + k, 160 + k]; if (x > 9 && x < 13 && y > 4 && y < 14) return [70 + k, 50 + k, 30 + k]; return [160 + k, 122 + k, 76 + k]; });
  tile(21, (x, y, r) => { const k = (r() - 0.5) * 18; if ((x === 3 || x === 12) && y % 4 === 1) return [230, 230, 200]; return [60 + k, 140 + k + (x % 4 === 0 ? -20 : 0), 60 + k]; });
  tile(22, (x, y, r) => { const k = (r() - 0.5) * 16; const d = Math.hypot(x - 7.5, y - 7.5); return d < 6 ? [90 + k, 170 + k, 80 + k] : [60 + k, 140 + k, 60 + k]; });
  tile(23, (x, y, r) => { const v = r(); const k = (v - 0.5) * 60; return [130 + k, 122 + k, 118 + k]; });
  tile(24, (x, y, r) => { const blade = (x * 5 + 3) % 4 === 0 && y > (x * 7) % 9; if (!blade) return [0, 0, 0, 0]; const k = (r() - 0.5) * 30; return [70 + k, 150 + k, 50 + k]; });
  tile(25, (x, y) => { if (x === 7 && y > 6) return [50, 130, 40]; const d = Math.hypot(x - 7.5, y - 5); if (d < 1.4) return [250, 220, 60]; if (d < 3.4) return [220, 60, 110]; if ((x === 5 || x === 9) && y === 11) return [60, 150, 50]; return [0, 0, 0, 0]; });
  tile(26, (x, y, r) => { const edge = x < 2 || x > 13 || y < 2 || y > 13; if (edge) return [60, 50, 40]; const d = Math.hypot(x - 7.5, y - 7.5); const k = (r() - 0.5) * 20; return [255, 220 - d * 10 + k, 120 - d * 12 + k]; });
  tile(27, (x, y, r) => { const k = (r() - 0.5) * 16 + (x % 3 === 0 ? -18 : 0); return [80 + k, 56 + k, 36 + k]; });
  tile(28, (x, y, r) => { const d = Math.hypot(x - 7.5, y - 7.5); const ring = Math.floor(d) % 2 ? 0 : 14; const k = (r() - 0.5) * 10; return d > 7 ? [80 + k, 56 + k, 36 + k] : [150 + ring + k, 115 + ring + k, 75 + k]; });
  tile(29, (x, y, r) => { const v = r(); if (v < 0.12) return [0, 0, 0, 0]; const k = (v - 0.5) * 40; return [40 + k, 90 + k, 60 + k]; });
  tile(30, (x, y, r) => { const k = (r() - 0.5) * 14 + ((x - y + 16) % 9 === 0 ? 30 : 0); return [170 + k, 205 + k, 245 + k, 200]; });

  // ---- item icons (pixel art, 8x8 patterns doubled)
  const pat = (rows, pal) => (x, y) => { const ch = rows[y >> 1][x >> 1]; const c = pal[ch]; return c ? c : [0, 0, 0, 0]; };
  const STICK = [110, 80, 45];
  const tierCol = [[178, 140, 88], [140, 140, 140], [225, 225, 230], [90, 235, 240]];
  const PICK = ['HHHHHH..', 'H...SHH.', '....S.H.', '...S..H.', '..S.....', '.S......', 'S.......', '........'];
  const SWORD = ['......HH', '.....HHH', '....HHH.', '.D.HHH..', '..DHH...', '..SD....', '.S..D...', 'S.......'];
  const AXE = ['..HHH...', '.HHHHH..', '.HHHS...', '..HS....', '..S.....', '.S......', 'S.......', '........'];
  const SHOVEL = ['.....HH.', '....HHHH', '....HHH.', '...S.H..', '..S.....', '.S......', 'S.......', '........'];
  for (let i = 0; i < 4; i++) {
    const pal = { H: tierCol[i], S: STICK, D: [70, 50, 30] };
    tile(36 + i, pat(PICK, pal)); tile(40 + i, pat(SWORD, pal)); tile(44 + i, pat(AXE, pal)); tile(48 + i, pat(SHOVEL, pal));
  }
  tile(32, pat(['......S.', '.....S..', '....S...', '...S....', '..S.....', '.S......', '........', '........'], { S: STICK }));
  tile(33, pat(['........', '..KKK...', '.KKKKK..', '.KKGKKK.', '.KKKKK..', '..KKK...', '........', '........'], { K: [30, 30, 34], G: [80, 80, 90] }));
  tile(34, pat(['........', '........', '..LLLLL.', '.LWWWWL.', 'LLLLLL..', '........', '........', '........'], { L: [190, 190, 200], W: [240, 240, 250] }));
  tile(35, pat(['...CC...', '..CWCC..', '.CCWCCC.', 'CCCCCCCC', '.CCCCCC.', '..CCCC..', '...CC...', '........'], { C: [70, 220, 235], W: [220, 255, 255] }));
  tile(52, pat(['........', '..RRRR..', '.RRPRRR.', '.RPPRRR.', '.RRRRRW.', '..RRRWW.', '......W.', '........'], { R: [200, 60, 60], P: [240, 150, 150], W: [240, 240, 230] }));
  tile(53, pat(['........', '..BBBB..', '.BBOBBB.', '.BOOBBB.', '.BBBBBW.', '..BBBWW.', '......W.', '........'], { B: [140, 70, 30], O: [200, 120, 60], W: [240, 240, 230] }));
  tile(54, pat(['........', '..P..P..', '...PP...', '.PPVPPP.', '..PPPP..', '.P.PP.P.', '........', '........'], { P: [150, 90, 200], V: [230, 200, 255] }));

  g.putImageData(img, 0, 0);
  return { canvas: cv, avg };
}

export function tileUV(idx) {
  const s = 1 / PER_ROW;
  return [(idx % PER_ROW) * s, Math.floor(idx / PER_ROW) * s, s];
}
