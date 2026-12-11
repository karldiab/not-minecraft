// WebGL2 renderer: chunk meshing, block shader, colored-box entity shader.
import { CS, CH, B, BLOCKS } from './world.js';
import { buildAtlas, tileUV } from './textures.js';

// ---------------------------------------------------------------- mat4 (column-major)
export const M4 = {
  ident() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  },
  persp(fovy, asp, n, f) {
    const t = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
    return m;
  },
  // camera view from eye, yaw (around Y), pitch
  view(e, yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const f = [-sy * cp, sp, -cy * cp];
    const s = [cy, 0, -sy];               // right = normalize(cross(f, up))
    const u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]];
    const m = new Float32Array(16);
    m[0] = s[0]; m[4] = s[1]; m[8] = s[2];
    m[1] = u[0]; m[5] = u[1]; m[9] = u[2];
    m[2] = -f[0]; m[6] = -f[1]; m[10] = -f[2];
    m[12] = -(s[0] * e[0] + s[1] * e[1] + s[2] * e[2]);
    m[13] = -(u[0] * e[0] + u[1] * e[1] + u[2] * e[2]);
    m[14] = (f[0] * e[0] + f[1] * e[1] + f[2] * e[2]);
    m[15] = 1;
    return m;
  },
  trans(x, y, z) { const m = M4.ident(); m[12] = x; m[13] = y; m[14] = z; return m; },
  scale(x, y, z) { const m = M4.ident(); m[0] = x; m[5] = y; m[10] = z; return m; },
  rotY(a) { const m = M4.ident(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
  rotX(a) { const m = M4.ident(), c = Math.cos(a), s = Math.sin(a); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; },
  rotZ(a) { const m = M4.ident(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; },
  chain(...ms) { return ms.reduce((a, b) => M4.mul(a, b)); },
};

// ---------------------------------------------------------------- shaders
const CHUNK_VS = `#version 300 es
in vec3 aPos; in vec2 aUV; in vec3 aL;
uniform mat4 uVP; uniform vec3 uCam;
out vec2 vUV; out vec3 vL; out float vDist;
void main(){ gl_Position = uVP * vec4(aPos,1.0); vUV = aUV; vL = aL; vDist = length(aPos - uCam); }`;
const CHUNK_FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec3 uFog; uniform float uFogFar; uniform float uSun; uniform float uWater;
in vec2 vUV; in vec3 vL; in float vDist; out vec4 o;
void main(){
  vec4 c = texture(uTex, vUV);
  if (uWater < 0.5 && c.a < 0.5) discard;
  float l = vL.x * max(max(vL.y * uSun, vL.z * 0.95), 0.05);
  vec3 col = c.rgb * l;
  col += vec3(1.0,0.75,0.4) * vL.z * 0.08 * vL.x;
  float f = clamp((vDist - uFogFar * 0.55) / (uFogFar * 0.45), 0.0, 1.0);
  o = vec4(mix(col, uFog, f), uWater > 0.5 ? 0.72 : 1.0);
}`;
const BOX_VS = `#version 300 es
in vec3 aPos; in vec3 aN;
uniform mat4 uVP; uniform mat4 uM; uniform vec3 uCam;
out vec3 vN; out float vDist;
void main(){ vec4 w = uM * vec4(aPos,1.0); gl_Position = uVP * w; vN = normalize(mat3(uM) * aN); vDist = length(w.xyz - uCam); }`;
const BOX_FS = `#version 300 es
precision mediump float;
uniform vec4 uColor; uniform vec3 uFog; uniform float uFogFar; uniform float uSun; uniform float uLit;
in vec3 vN; in float vDist; out vec4 o;
void main(){
  float d = 0.65 + 0.35 * max(dot(vN, normalize(vec3(0.4,1.0,0.3))), 0.0);
  vec3 col = uLit > 0.5 ? uColor.rgb : uColor.rgb * d * max(uSun, 0.35);
  float f = clamp((vDist - uFogFar * 0.55) / (uFogFar * 0.45), 0.0, 1.0);
  o = vec4(mix(col, uFog, uLit > 0.5 ? 0.0 : f), uColor.a);
}`;

function compile(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}

// ---------------------------------------------------------------- face tables
// corners as [x,y,z] offsets; normal axis; shade
const FACES = [
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], shade: 0.8, t: 1 },
  { n: [-1, 0, 0], c: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], shade: 0.8, t: 1 },
  { n: [0, 1, 0], c: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], shade: 1.0, t: 0 },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.5, t: 2 },
  { n: [0, 0, 1], c: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]], shade: 0.65, t: 1 },
  { n: [0, 0, -1], c: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], shade: 0.65, t: 1 },
];
const EPS = 0.0008;

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl; this.canvas = canvas;
    this.chunkProg = compile(gl, CHUNK_VS, CHUNK_FS);
    this.boxProg = compile(gl, BOX_VS, BOX_FS);
    const atlas = buildAtlas();
    this.atlasCanvas = atlas.canvas; this.avgColor = atlas.avg;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.enable(gl.DEPTH_TEST);
    this.buildBox();
  }
  buildBox() {
    const gl = this.gl, v = [];
    // unit cube from (-0.5,0,-0.5) to (0.5,1,0.5)
    for (const f of FACES) {
      const tri = [0, 1, 2, 0, 2, 3];
      for (const i of tri) { const c = f.c[i]; v.push(c[0] - 0.5, c[1], c[2] - 0.5, ...f.n); }
    }
    this.boxVao = gl.createVertexArray();
    gl.bindVertexArray(this.boxVao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    const p = this.boxProg.p;
    const aPos = gl.getAttribLocation(p, 'aPos'), aN = gl.getAttribLocation(p, 'aN');
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(aN); gl.vertexAttribPointer(aN, 3, gl.FLOAT, false, 24, 12);
    // wireframe for block highlight
    const e = [0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0,
      0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0,
      0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 0, 0, 1, 0, 1, 1];
    const lv = [];
    for (let i = 0; i < e.length; i += 3) lv.push(e[i] - 0.5, e[i + 1], e[i + 2] - 0.5, 0, 1, 0);
    this.lineVao = gl.createVertexArray();
    gl.bindVertexArray(this.lineVao);
    const lb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, lb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lv), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(aN); gl.vertexAttribPointer(aN, 3, gl.FLOAT, false, 24, 12);
    gl.bindVertexArray(null);
  }

  // Build GPU buffers for a chunk. `acc` gives block access in chunk-local coords (lx,lz may be -1..16),
  // sky heightmap access and nearby lights.
  meshChunk(ch, acc) {
    const opaque = [], water = [];
    const x0 = ch.cx * CS, z0 = ch.cz * CS;
    const lights = acc.lights;
    const blockLight = (wx, wy, wz) => {
      let L = 0;
      for (let i = 0; i < lights.length; i += 3) {
        const dx = wx - lights[i], dy = wy - lights[i + 1], dz = wz - lights[i + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 64) { const l = 1 - Math.sqrt(d2) / 8; if (l > L) L = l; }
      }
      return L;
    };
    const sky = (lx, y, lz) => {
      const top = acc.top(lx, lz);
      if (y > top) return 1;
      return Math.max(0.0, 0.5 - (top - y) * 0.09);
    };
    const opq = (lx, y, lz) => { const id = acc.get(lx, y, lz); return id !== 0 && BLOCKS[id].opaque ? 1 : 0; };

    for (let y = 0; y < CH; y++) for (let lz = 0; lz < CS; lz++) for (let lx = 0; lx < CS; lx++) {
      const id = ch.data[lx + lz * CS + y * CS * CS];
      if (id === 0) continue;
      const d = BLOCKS[id];
      const wx = x0 + lx, wz = z0 + lz;
      if (d.plant) {
        const [u0, v0, s] = tileUV(d.tex[1]);
        const sk = sky(lx, y, lz), bl = blockLight(wx + 0.5, y + 0.5, wz + 0.5);
        const quads = [[[0.15, 0.15], [0.85, 0.85]], [[0.15, 0.85], [0.85, 0.15]]];
        for (const [a, b] of quads) {
          const P = [[a[0], 0, a[1], u0 + EPS, v0 + s - EPS], [a[0], 0.9, a[1], u0 + EPS, v0 + EPS], [b[0], 0.9, b[1], u0 + s - EPS, v0 + EPS], [b[0], 0, b[1], u0 + s - EPS, v0 + s - EPS]];
          for (const i of [0, 1, 2, 0, 2, 3]) opaque.push(wx + P[i][0], y + P[i][1], wz + P[i][2], P[i][3], P[i][4], 0.9, sk, bl);
        }
        continue;
      }
      const isWater = id === B.WATER;
      for (const f of FACES) {
        const nx = lx + f.n[0], ny = y + f.n[1], nz = lz + f.n[2];
        const nid = ny < 0 ? B.BEDROCK : ny >= CH ? 0 : acc.get(nx, ny, nz);
        if (isWater) {
          if (nid === B.WATER || (nid !== 0 && BLOCKS[nid].opaque) || (nid !== 0 && BLOCKS[nid].solid)) continue;
        } else {
          if (nid !== 0 && nid !== B.WATER && !BLOCKS[nid].plant) {
            const nd = BLOCKS[nid];
            if (nd.opaque) continue;
            if (nid === id && id !== B.LEAVES && id !== B.PINE_LEAVES) continue;
          }
        }
        const [u0, v0, s] = tileUV(d.tex[f.t]);
        const sk = sky(nx, ny, nz);
        const bl = d.light ? 1 : blockLight(wx + f.n[0] + 0.5, ny + 0.5, wz + f.n[2] + 0.5);
        const ax = f.n[0] ? 0 : f.n[1] ? 1 : 2;
        const verts = [];
        const aos = [];
        for (const c of f.c) {
          // AO
          let ao = 3;
          if (!isWater && !d.light) {
            const ua = ax === 0 ? 1 : 0, va = ax === 2 ? 1 : 2;
            const su = c[ua] ? 1 : -1, sv = c[va] ? 1 : -1;
            const b = [nx, ny, nz];
            const s1 = [...b]; s1[ua === 0 ? 0 : ua === 1 ? 1 : 2] += su;
            const s2 = [...b]; s2[va] += sv;
            const s3 = [...b]; s3[ua] += su; s3[va] += sv;
            const o1 = opq(s1[0], s1[1], s1[2]), o2 = opq(s2[0], s2[1], s2[2]), o3 = opq(s3[0], s3[1], s3[2]);
            ao = o1 && o2 ? 0 : 3 - (o1 + o2 + o3);
          }
          aos.push(ao);
          let uu, vv;
          if (ax === 1) { uu = c[0]; vv = c[2]; } else if (ax === 0) { uu = c[2]; vv = 1 - c[1]; } else { uu = c[0]; vv = 1 - c[1]; }
          let py = y + c[1];
          if (isWater && c[1] === 1 && acc.get(lx, y + 1, lz) !== B.WATER) py -= 0.12;
          verts.push([wx + c[0], py, wz + c[2], u0 + EPS + uu * (s - 2 * EPS), v0 + EPS + vv * (s - 2 * EPS), f.shade * (0.55 + ao * 0.15)]);
        }
        const out = isWater ? water : opaque;
        const order = aos[0] + aos[2] < aos[1] + aos[3] ? [1, 2, 3, 1, 3, 0] : [0, 1, 2, 0, 2, 3];
        for (const i of order) { const v = verts[i]; out.push(v[0], v[1], v[2], v[3], v[4], v[5], sk, bl); }
      }
    }
    this.freeChunk(ch);
    ch.gpu = { opaque: this.upload(opaque), water: this.upload(water) };
  }
  upload(arr) {
    if (!arr.length) return null;
    const gl = this.gl, p = this.chunkProg.p;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(p, 'aPos'), aUV = gl.getAttribLocation(p, 'aUV'), aL = gl.getAttribLocation(p, 'aL');
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(aUV); gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(aL); gl.vertexAttribPointer(aL, 3, gl.FLOAT, false, 32, 20);
    gl.bindVertexArray(null);
    return { vao, buf, count: arr.length / 8 };
  }
  freeChunk(ch) {
    if (!ch.gpu) return;
    for (const k of ['opaque', 'water']) {
      const m = ch.gpu[k];
      if (m) { this.gl.deleteBuffer(m.buf); this.gl.deleteVertexArray(m.vao); }
    }
    ch.gpu = null;
  }

  // ---------------------------------------------------------------- frame
  begin(cam, env) {
    const gl = this.gl, c = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.floor(c.clientWidth * dpr), h = Math.floor(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(env.fog[0], env.fog[1], env.fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.proj = M4.persp(cam.fov, w / h, 0.05, 400);
    this.viewM = M4.view(cam.eye, cam.yaw, cam.pitch);
    this.vp = M4.mul(this.proj, this.viewM);
    this.cam = cam; this.env = env;
  }
  drawChunks(chunks) {
    const gl = this.gl, { p, u } = this.chunkProg, cam = this.cam, env = this.env;
    gl.useProgram(p);
    gl.uniformMatrix4fv(u.uVP, false, this.vp);
    gl.uniform3fv(u.uCam, cam.eye);
    gl.uniform3fv(u.uFog, env.fog);
    gl.uniform1f(u.uFogFar, env.fogFar);
    gl.uniform1f(u.uSun, env.sun);
    gl.uniform1i(u.uTex, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
    const visible = [];
    for (const ch of chunks) {
      if (!ch.gpu) continue;
      const dx = ch.cx * CS + 8 - cam.eye[0], dz = ch.cz * CS + 8 - cam.eye[2];
      if (dx * fx + dz * fz < -16 && Math.abs(cam.pitch) < 1.0) continue;
      if (Math.hypot(dx, dz) > env.fogFar + 12) continue;
      visible.push(ch);
    }
    gl.uniform1f(u.uWater, 0);
    gl.disable(gl.BLEND);
    for (const ch of visible) if (ch.gpu.opaque) { gl.bindVertexArray(ch.gpu.opaque.vao); gl.drawArrays(gl.TRIANGLES, 0, ch.gpu.opaque.count); }
    gl.uniform1f(u.uWater, 1);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const ch of visible) if (ch.gpu.water) { gl.bindVertexArray(ch.gpu.water.vao); gl.drawArrays(gl.TRIANGLES, 0, ch.gpu.water.count); }
    gl.depthMask(true); gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    return visible.length;
  }
  beginBoxes() {
    const gl = this.gl, { p, u } = this.boxProg;
    gl.useProgram(p);
    gl.uniformMatrix4fv(u.uVP, false, this.vp);
    gl.uniform3fv(u.uCam, this.cam.eye);
    gl.uniform3fv(u.uFog, this.env.fog);
    gl.uniform1f(u.uFogFar, this.env.fogFar);
    gl.uniform1f(u.uSun, this.env.sun);
    gl.uniform1f(u.uLit, 0);
    gl.bindVertexArray(this.boxVao);
  }
  box(model, color, lit = false) {
    const gl = this.gl, { u } = this.boxProg;
    gl.uniformMatrix4fv(u.uM, false, model);
    gl.uniform4f(u.uColor, color[0], color[1], color[2], color[3] ?? 1);
    gl.uniform1f(u.uLit, lit ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 36);
  }
  outline(x, y, z) {
    const gl = this.gl, { u } = this.boxProg;
    gl.bindVertexArray(this.lineVao);
    gl.uniformMatrix4fv(u.uM, false, M4.mul(M4.trans(x + 0.5, y - 0.002, z + 0.5), M4.scale(1.004, 1.004, 1.004)));
    gl.uniform4f(u.uColor, 0, 0, 0, 1);
    gl.uniform1f(u.uLit, 1);
    gl.drawArrays(gl.LINES, 0, 24);
    gl.bindVertexArray(this.boxVao);
  }
  // project world point to screen pixels (CSS px); returns null if behind camera
  project(x, y, z) {
    const m = this.vp;
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0.1) return null;
    return [(cx / cw * 0.5 + 0.5) * this.canvas.clientWidth, (1 - (cy / cw * 0.5 + 0.5)) * this.canvas.clientHeight];
  }
}
