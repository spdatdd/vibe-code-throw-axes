// Mặt nước sông, thác nước, bọt trắng và hơi nước ở chân thác.
// Đường đi & mực nước lấy từ terrain.js (RIVER_UPPER / RIVER_LOWER / FALL) nên khớp với lòng sông đã khoét trong địa hình.
import { R, cam, scene, skySunDir, terrainShaderUniforms } from './scene.js';
import { FALL, RIVER_LOWER, RIVER_UPPER, RV_BOX, riverInfo } from './terrain.js';
import { state } from './state.js';
import { dirToEnv, worldToEnv } from './stage.js';

const SIM_N = 256, SIM_S = 96, SIM_DT = 1 / 60, MAX_DROPS = 24;

const NOISE = /* glsl */ `
  float rvH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float rvN(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(rvH(i), rvH(i + vec2(1.0, 0.0)), f.x), mix(rvH(i + vec2(0.0, 1.0)), rvH(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float rvW(vec2 p) { return rvN(p) * 0.55 + rvN(p * 2.3 + 7.0) * 0.3 + rvN(p * 5.1 - 3.0) * 0.15; }
`;

const shared = {
  uTime: terrainShaderUniforms.uTime,
  uDay: terrainShaderUniforms.uDayF,
  uSky: { value: new THREE.Color(0.6, 0.7, 0.75) },
  uSunDir: { value: new THREE.Vector3(0.4, 0.8, -0.3) },
  uSunCol: { value: new THREE.Color(1, 0.92, 0.8) },
  // mô phỏng sóng (xem phần "Mô phỏng gợn sóng")
  uSim: { value: null },
  uSimO: { value: new THREE.Vector2() },
  uSimS: { value: 96 },
  uSimOn: { value: 0 },
  uFlow: { value: null },
  uFlowBox: { value: new THREE.Vector4() }
};

function makeMat(vs, fs, extra = {}) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    vertexShader: vs,
    fragmentShader: fs,
    transparent: true,
    depthWrite: false,
    fog: true,
    ...extra
  });
}
// UniformsUtils.merge clone giá trị: gắn lại uniform dùng chung sau khi tạo
function bindShared(mat) {
  Object.assign(mat.uniforms, shared);
  return mat;
}

// ---------- Mặt sông ----------
const WATER_VS = /* glsl */ `
  attribute vec2 aDir;
  attribute float aFlow;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec2 vDir;
  varying float vFlow;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv; vDir = aDir; vFlow = aFlow;
    vLocal = position;                              // toạ độ trong khu rừng (flow map, mô phỏng sóng)
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const WATER_FS = /* glsl */ `
  uniform float uTime, uDay;
  uniform vec3 uSky, uSunDir, uSunCol;
  uniform sampler2D uSim, uFlow;
  uniform vec4 uFlowBox;
  uniform vec2 uSimO;
  uniform float uSimS, uSimOn;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec2 vDir;
  varying float vFlow;
  #include <fog_pars_fragment>
  ${NOISE}
  // Mặt nước kiểu flow map (Unity/Unreal): nhiễu tĩnh trong không gian thế giới, bị dòng chảy kéo đi theo vận tốc
  // từng điểm (nướng từ đường sông). Hai pha lệch nửa chu kỳ trộn chéo để không bị kéo giãn mãi hay giật khi lặp lại.
  float rvHeight(vec2 p) {
    return rvW(p * 0.32) + rvW(p * 0.75 + 3.7) * 0.5 + rvW(p * 1.8 + 8.1) * 0.22;
  }
  void main() {
    vec4 fl = texture2D(uFlow, (vLocal.xz - uFlowBox.xy) / uFlowBox.zw);
    vec2 vel = (fl.rg * 2.0 - 1.0) * fl.a * 3.0;
    if (fl.a < 0.02) vel = normalize(vDir) * 0.5;
    const float T = 3.0;
    float p0 = fract(uTime / T), p1 = fract(uTime / T + 0.5);
    float w0 = 1.0 - abs(2.0 * p0 - 1.0), w1 = 1.0 - w0;
    vec2 P0 = vLocal.xz - vel * p0 * T, P1 = vLocal.xz - vel * p1 * T + vec2(17.3, 9.1);
    float dist = length(cameraPosition - vWorld);
    float e = 0.15;
    float h0 = rvHeight(P0) * w0 + rvHeight(P1) * w1;
    float hx = rvHeight(P0 + vec2(e, 0.0)) * w0 + rvHeight(P1 + vec2(e, 0.0)) * w1;
    float hz = rvHeight(P0 + vec2(0.0, e)) * w0 + rvHeight(P1 + vec2(0.0, e)) * w1;
    // sóng mạnh hơn ở chân thác/ghềnh, dịu dần theo khoảng cách để không lăn tăn nhiễu
    vec2 gw = vec2(hx - h0, hz - h0) / e * (0.3 + vFlow * 0.5) / (1.0 + dist * 0.03);
    // gợn sóng từ mô phỏng vật lý (giọt thác, mưa, nước vỗ đá) cộng vào pháp tuyến
    float simH = 0.0;
    vec2 suv = (vLocal.xz - uSimO) / uSimS;
    float sEdge = smoothstep(0.0, 0.06, min(min(suv.x, suv.y), min(1.0 - suv.x, 1.0 - suv.y))) * uSimOn;
    if (sEdge > 0.0) {
      float px = 1.0 / ${SIM_N}.0;
      float hL = texture2D(uSim, suv - vec2(px, 0.0)).r, hR = texture2D(uSim, suv + vec2(px, 0.0)).r;
      float hD = texture2D(uSim, suv - vec2(0.0, px)).r, hU = texture2D(uSim, suv + vec2(0.0, px)).r;
      gw += vec2(hR - hL, hU - hD) / (2.0 * uSimS * px) * sEdge * 5.0;
      simH = texture2D(uSim, suv).r * sEdge;
    }
    vec3 N = normalize(vec3(-gw.x, 1.0, -gw.y));
    vec3 V = normalize(cameraPosition - vWorld);
    float NdV = max(dot(N, V), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);

    // phản chiếu: bầu trời theo hướng tia phản xạ (chân trời sáng, đỉnh trời xanh hơn), tối đi dưới tán cây hai bờ
    vec3 R = reflect(-V, N);
    vec3 zen = mix(uSky, vec3(0.32, 0.52, 0.78), 0.55);
    vec3 refl = mix(uSky * 1.05, zen, smoothstep(0.0, 0.6, R.y));
    float edge = abs(vUv.x);
    refl *= mix(1.0, 0.45, smoothstep(0.55, 1.0, edge));              // bờ cây phản chiếu tối
    refl *= 0.35 + 0.65 * uDay;

    // khúc xạ: chỗ nông thấy đáy sỏi nâu, chỗ sâu xanh rêu thẫm; tán xạ nhẹ ở đỉnh sóng
    vec3 deep = vec3(0.025, 0.07, 0.065);
    vec3 shallow = vec3(0.28, 0.27, 0.18);
    float depthK = 1.0 - smoothstep(0.25, 0.95, edge);
    vec3 refr = mix(shallow, deep, depthK * (0.65 + 0.35 * NdV));
    refr += vec3(0.04, 0.09, 0.07) * smoothstep(0.9, 1.6, h0) * depthK;
    refr *= 0.35 + 0.65 * uDay;

    vec3 col = mix(refr, refl, fres);
    // ánh nắng lấp lánh trên gợn sóng
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 220.0) * 3.0 + pow(max(dot(N, H), 0.0), 40.0) * 0.12;
    col += spec * uSunCol * uDay;

    // bọt: vệt bọt kéo dài theo dòng sau chân thác, bọt sủi quanh mép đá/bờ
    float streak = rvW(P0 * 1.1) * w0 + rvW(P1 * 1.1) * w1;
    float bub = rvW(P0 * 2.6 + 5.0) * w0 + rvW(P1 * 2.6 + 5.0) * w1;
    float foam = smoothstep(0.6, 0.82, streak * 0.55 + bub * 0.5) * vFlow;
    foam += smoothstep(0.6, 0.85, bub) * smoothstep(0.86, 1.0, edge) * 0.6;
    foam += smoothstep(0.012, 0.04, abs(simH)) * 0.5;                         // đỉnh gợn mạnh sủi bọt
    foam = clamp(foam, 0.0, 1.0);
    col = mix(col, vec3(0.86, 0.9, 0.9) * (0.35 + 0.65 * uDay), foam * 0.85);

    float a = mix(0.92, 0.55, smoothstep(0.35, 1.0, edge));
    a = max(a, fres);
    a = max(a, foam);
    a *= smoothstep(1.0, 0.9, edge) * 0.7 + 0.3;                        // mép nước mềm, hoà vào bờ
    gl_FragColor = vec4(col, a);
    #include <fog_fragment>
  }
`;

/** Dải mặt nước dọc đường sông; downstream = +1 nếu điểm đầu là thượng lưu. */
function ribbon(path, downstream, flowAt) {
  const ACROSS = [-1, -0.6, -0.25, 0, 0.25, 0.6, 1];
  const pos = [], uv = [], dir = [], flow = [], idx = [];
  const nA = ACROSS.length;
  path.forEach((p, i) => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const hw = p.w + 1.1;
    const f = flowAt(p);
    for (const c of ACROSS) {
      pos.push(p.x - tz * hw * c, p.wl + 0.02, p.z + tx * hw * c);
      uv.push(c, p.s);
      dir.push(tx * downstream, tz * downstream);
      flow.push(f);
    }
    if (i < path.length - 1) {
      const r0 = i * nA, r1 = (i + 1) * nA;
      for (let k = 0; k < nA - 1; k++) idx.push(r0 + k, r0 + k + 1, r1 + k, r0 + k + 1, r1 + k + 1, r1 + k);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 2));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 1));
  g.setIndex(idx);
  return g;
}

// ---------- Thác nước ----------
const FALL_VS = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const FALL_FS = /* glsl */ `
  uniform float uTime, uDay;
  uniform vec3 uSky;
  varying vec2 vUv;
  varying vec3 vWorld;
  #include <fog_pars_fragment>
  ${NOISE}
  void main() {
    // vUv.x: ngang (0..1), vUv.y: từ mép vách (0) xuống chân thác (1).
    // Rơi tự do: quãng đường ~ t^2 → toạ độ "thời gian rơi" = sqrt(y). Hoa văn trôi đều theo toạ độ này
    // nên nước tăng tốc dần khi xuống, luôn chảy XUỐNG.
    float y = vUv.y;
    float ft = sqrt(y) * 3.2;
    float x = vUv.x;
    float wob = (rvN(vec2(ft * 2.0 - uTime * 1.3, 3.0)) - 0.5) * 0.04;   // tấm nước rung nhẹ
    float s1 = rvW(vec2((x + wob) * 26.0, ft * 2.2 - uTime * 2.4));
    float s2 = rvW(vec2((x + wob) * 70.0 + 9.0, ft * 5.0 - uTime * 4.6));
    float s3 = rvW(vec2(x * 9.0 + 4.0, ft * 1.1 - uTime * 1.3));
    float streak = smoothstep(0.3, 0.85, s1 * 0.55 + s2 * 0.35 + s3 * 0.3);
    // mép thác rách, càng xuống càng tách sợi; phần mép vách đầu thác còn là lớp nước trong, mượt
    float side = smoothstep(0.0, 0.1 + y * 0.06, x) * smoothstep(1.0, 0.9 - y * 0.06, x);
    float ragged = smoothstep(0.25, 0.6, rvW(vec2(x * 8.0, ft * 1.6 - uTime * 1.8)) + (1.0 - y) * 0.7);
    float glassy = 1.0 - smoothstep(0.0, 0.12, y);
    vec3 dark = mix(vec3(0.16, 0.24, 0.24), uSky * 0.6, 0.3);
    vec3 white = vec3(0.93, 0.96, 0.97);
    vec3 col = mix(dark, white, clamp(streak * 0.9 + y * 0.3 - glassy * 0.4, 0.0, 1.0));
    // chân thác: bọt trắng xoá và hơi nước
    float bottom = smoothstep(0.78, 1.0, y);
    col = mix(col, white, bottom * 0.7);
    col *= 0.35 + 0.65 * uDay;
    float a = (0.38 + streak * 0.6 + glassy * 0.25) * side * ragged;
    a = mix(a, 0.85 * side, bottom * 0.6);
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.97));
    #include <fog_fragment>
  }
`;

/** Tấm nước rơi theo đường parabol từ mép vách xuống hồ, bề mặt bám theo hướng vách. */
function fallSheet() {
  const { d, p } = FALL;
  const cols = 18, rows = 40;
  const hw = FALL.w + 0.6;
  const pos = [], uv = [], idx = [];
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const y = FALL.top + 0.05 - (FALL.top - FALL.base) * t;
    const u = 0.4 - 6.6 * Math.sqrt(t);
    for (let c = 0; c <= cols; c++) {
      const sx = c / cols;
      // tia nước toả rộng dần khi rơi
      const v = (sx * 2 - 1) * hw * (1 + t * 0.35);
      pos.push(FALL.x + d.x * u + p.x * v, y, FALL.z + d.z * u + p.z * v);
      uv.push(sx, t);
      if (r < rows && c < cols) {
        const a = r * (cols + 1) + c, b = a + cols + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// ---------- Bọt trắng ở chân thác ----------
const FOAM_FS = /* glsl */ `
  uniform float uTime, uDay;
  varying vec2 vUv;
  varying vec3 vWorld;
  #include <fog_pars_fragment>
  ${NOISE}
  void main() {
    vec2 c = vUv * 2.0 - 1.0;
    float r = length(c);
    float ang = atan(c.y, c.x);
    float n = rvW(vec2(ang * 3.0, r * 6.0 - uTime * 1.8)) * 0.6 + rvW(vec2(ang * 7.0 + 2.0, r * 12.0 - uTime * 2.7)) * 0.4;
    float a = smoothstep(0.42, 0.75, n + (1.0 - r) * 0.45) * smoothstep(1.0, 0.55, r);
    gl_FragColor = vec4(vec3(0.92, 0.95, 0.96) * (0.35 + 0.65 * uDay), a * 0.95);
    #include <fog_fragment>
  }
`;

function mistTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

/** Tạo sông + thác, thêm vào scene. */
// ---------- Mô phỏng gợn sóng (GPU) ----------
// Giống "interactive water" trong Unity/Unreal: lưới chiều cao SIM_N² phủ vùng SIM_S m quanh chỗ camera đang nhìn.
// Mỗi bước giải phương trình sóng rời rạc (h' = 2h - h_prev + k∇²h) có tắt dần, sóng bị dòng chảy cuốn xuôi
// (advection theo flow map nướng từ đường sông), bờ sông hấp thụ sóng. Nguồn sóng: nước thác dội xuống hồ,
// giọt mưa, nước vỗ vào đá giữa dòng và thỉnh thoảng côn trùng/cá chạm mặt nước.
const sim = { on: false, rt: null, i: 0, acc: 0, origin: new THREE.Vector2(1e9, 1e9), drops: [], obstacles: [], riverPts: [] };

export const waterSim = sim; // để gỡ lỗi
/** Đăng ký đá giữa dòng: nước va vào tạo gợn liên tục. */
export function addWaterObstacle(x, z, r) { sim.obstacles.push({ x, z, r }); }

const SIM_VS = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const SIM_FS = /* glsl */ `
  precision highp float;
  uniform sampler2D uPrev, uFlow;
  uniform vec2 uOrigin, uShift;
  uniform vec4 uFlowBox;
  uniform float uK, uDamp, uDt;
  uniform vec4 uDrops[${MAX_DROPS}];
  varying vec2 vUv;
  void main() {
    vec2 wp = uOrigin + vUv * ${SIM_S}.0;
    vec2 fuv = (wp - uFlowBox.xy) / uFlowBox.zw;
    vec4 fl = texture2D(uFlow, fuv);
    float inBox = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
    float mask = fl.b * inBox;
    vec2 vel = (fl.rg * 2.0 - 1.0) * fl.a * 3.0;                 // m/s
    vec2 uv = vUv + uShift - vel * uDt / ${SIM_S}.0;           // lấy mẫu ngược dòng = sóng trôi xuôi
    float px = 1.0 / ${SIM_N}.0;
    vec2 c = texture2D(uPrev, uv).rg;
    float lap = texture2D(uPrev, uv - vec2(px, 0.0)).r + texture2D(uPrev, uv + vec2(px, 0.0)).r
              + texture2D(uPrev, uv - vec2(0.0, px)).r + texture2D(uPrev, uv + vec2(0.0, px)).r - 4.0 * c.r;
    float h = (2.0 * c.r - c.g + uK * lap) * uDamp;
    for (int i = 0; i < ${MAX_DROPS}; i++) {
      vec4 d = uDrops[i];
      if (d.w == 0.0) continue;
      vec2 q = wp - d.xy;
      h -= d.w * exp(-dot(q, q) / (d.z * d.z));                  // giọt rơi ấn mặt nước xuống
    }
    h = clamp(h, -0.25, 0.25) * mask;
    gl_FragColor = vec4(h, c.r * mask, 0.0, 1.0);
  }
`;

function bakeFlowMap() {
  const res = 1.5;
  const W = Math.ceil((RV_BOX.maxX - RV_BOX.minX) / res), H = Math.ceil((RV_BOX.maxZ - RV_BOX.minZ) / res);
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const x = RV_BOX.minX + (i + 0.5) * res, z = RV_BOX.minZ + (j + 0.5) * res;
      const r = riverInfo(x, z);
      const o = (j * W + i) * 4;
      data[o] = data[o + 1] = 128;
      if (!r || r.d > r.w + 1.2) continue;
      const path = r.upper ? RIVER_UPPER : RIVER_LOWER;
      const a = path[r.i], b = path[r.i + 1];
      const sg = r.upper ? -1 : 1;                              // thượng lưu: xuôi dòng là ngược chiều mảng điểm
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const dx = (b.x - a.x) / l * sg, dz = (b.z - a.z) / l * sg;
      // chảy nhanh giữa dòng, chậm sát bờ; nhanh ở hồ thác & đoạn sắp đổ
      const across = Math.max(0, 1 - (r.d / (r.w + 1)) ** 2);
      const sp = (r.upper ? 1.3 + Math.max(0, 1 - r.s / 12) * 1.2 : 0.8 + Math.max(0, 1 - r.s / 20) * 1.0) * (0.35 + 0.65 * across);
      data[o] = Math.round((dx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((dz * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(Math.min(1, (r.w + 1.2 - r.d) / 0.8) * 255);
      data[o + 3] = Math.round(Math.min(1, sp / 3) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function initSim() {
  const caps = R.capabilities;
  const ext = R.extensions;
  if (!caps.isWebGL2 || !(ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float'))) return;
  const opt = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false };
  sim.rt = [new THREE.WebGLRenderTarget(SIM_N, SIM_N, opt), new THREE.WebGLRenderTarget(SIM_N, SIM_N, opt)];
  sim.mat = new THREE.ShaderMaterial({
    uniforms: {
      uPrev: { value: null }, uFlow: shared.uFlow,
      uOrigin: { value: new THREE.Vector2() }, uShift: { value: new THREE.Vector2() },
      uFlowBox: shared.uFlowBox,
      // tốc độ sóng ~1.4 m/s: k = (v·dt/dx)²
      uK: { value: Math.pow(1.4 * SIM_DT / (SIM_S / SIM_N), 2) },
      uDamp: { value: 0.993 }, uDt: { value: SIM_DT },
      uDrops: { value: Array.from({ length: MAX_DROPS }, () => new THREE.Vector4()) }
    },
    vertexShader: SIM_VS, fragmentShader: SIM_FS, depthTest: false, depthWrite: false
  });
  sim.scene = new THREE.Scene();
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sim.mat);
  q.frustumCulled = false;
  sim.scene.add(q);
  sim.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // xoá trắng 2 bộ đệm
  const prev = R.getRenderTarget();
  for (const t of sim.rt) { R.setRenderTarget(t); R.setClearColor(0x000000, 1); R.clear(true, false, false); }
  R.setRenderTarget(prev);
  sim.on = true;
  shared.uSimOn.value = 1;
}

const _fwd = new THREE.Vector3(), _cpos = new THREE.Vector3();
let _impact = null, _bugT = 0;
/** Chạy mô phỏng sóng mỗi khung hình (gọi từ vòng lặp chính). */
export function stepWater(dt) {
  if (!sim.on || dt <= 0) return;
  // vùng mô phỏng: trước mặt camera một đoạn, bám lưới ô để không rung
  // làm việc trong toạ độ khu rừng (màn chơi khác có thể dời/xoay cả khu rừng)
  dirToEnv(cam.getWorldDirection(_fwd));
  worldToEnv(_cpos.copy(cam.position));
  const fl = Math.hypot(_fwd.x, _fwd.z) || 1;
  const dx = SIM_S / SIM_N;
  const cx = _cpos.x + _fwd.x / fl * SIM_S * 0.32, cz = _cpos.z + _fwd.z / fl * SIM_S * 0.32;
  const ox = Math.round((cx - SIM_S / 2) / dx) * dx, oz = Math.round((cz - SIM_S / 2) / dx) * dx;
  // bỏ qua khi vùng mô phỏng không chạm hộp sông
  if (ox + SIM_S < RV_BOX.minX || ox > RV_BOX.maxX || oz + SIM_S < RV_BOX.minZ || oz > RV_BOX.maxZ) { shared.uSimOn.value = 0; return; }
  shared.uSimOn.value = 1;
  const moved = ox !== sim.origin.x || oz !== sim.origin.y;
  if (moved) {
    // điểm sông nằm trong vùng: dùng để rải giọt mưa / côn trùng
    sim.riverPts = [];
    for (const path of [RIVER_LOWER, RIVER_UPPER]) for (const p of path) if (p.x > ox && p.x < ox + SIM_S && p.z > oz && p.z < oz + SIM_S) sim.riverPts.push(p);
  }
  sim.acc = Math.min(sim.acc + dt, SIM_DT * 3);
  const u = sim.mat.uniforms;
  const prevRT = R.getRenderTarget();
  while (sim.acc >= SIM_DT) {
    sim.acc -= SIM_DT;
    const shiftX = sim.origin.x > 1e8 ? 0 : (ox - sim.origin.x) / SIM_S, shiftZ = sim.origin.y > 1e8 ? 0 : (oz - sim.origin.y) / SIM_S;
    u.uShift.value.set(shiftX, shiftZ);
    sim.origin.set(ox, oz);
    u.uOrigin.value.set(ox, oz);
    makeDrops(u.uDrops.value, ox, oz);
    u.uPrev.value = sim.rt[sim.i].texture;
    sim.i ^= 1;
    R.setRenderTarget(sim.rt[sim.i]);
    R.render(sim.scene, sim.cam);
  }
  R.setRenderTarget(prevRT);
  shared.uSim.value = sim.rt[sim.i].texture;
  shared.uSimO.value.copy(sim.origin);
}

function makeDrops(D, ox, oz) {
  let n = 0;
  const put = (x, z, r, a) => {
    if (n >= MAX_DROPS || x < ox - 2 || x > ox + SIM_S + 2 || z < oz - 2 || z > oz + SIM_S + 2) return;
    D[n++].set(x, z, r, a);
  };
  // nước thác dội xuống hồ: nhiều cột nước nặng dọc bề ngang thác
  if (!_impact) _impact = { x: FALL.x + FALL.d.x * -6.2, z: FALL.z + FALL.d.z * -6.2 };
  for (let i = 0; i < 3; i++) {
    const v = (Math.random() - 0.5) * FALL.w * 2.2, w = (Math.random() - 0.5) * 2.4;
    put(_impact.x + FALL.p.x * v + FALL.d.x * w, _impact.z + FALL.p.z * v + FALL.d.z * w, 0.45 + Math.random() * 0.45, (Math.random() < 0.5 ? -1 : 1) * (0.0015 + Math.random() * 0.003)); // xáo động 2 chiều, trung bình 0
  }
  // nước vỗ vào đá giữa dòng
  for (const o of sim.obstacles) {
    if (Math.random() < 0.35) {
      const a = Math.random() * Math.PI * 2;
      put(o.x + Math.cos(a) * o.r, o.z + Math.sin(a) * o.r, 0.35, (Math.random() < 0.5 ? -1 : 1) * (0.0015 + Math.random() * 0.002));
    }
  }
  const pts = sim.riverPts;
  if (pts.length) {
    const rnd = () => {
      const p = pts[Math.floor(Math.random() * pts.length)];
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * p.w;
      return [p.x + Math.cos(a) * d, p.z + Math.sin(a) * d];
    };
    // mưa: nhiều giọt nhỏ
    const rain = terrainShaderUniforms.uRainF.value;
    for (let k = Math.random() < (rain * 8) % 1 ? 1 : 0, m = Math.floor(rain * 8) + k, i = 0; i < m; i++) {
      const [x, z] = rnd();
      put(x, z, 0.28, 0.004 + Math.random() * 0.003);
    }
    // côn trùng / cá chạm mặt nước thỉnh thoảng
    _bugT -= SIM_DT;
    if (_bugT <= 0) {
      _bugT = 0.4 + Math.random() * 1.6;
      const [x, z] = rnd();
      put(x, z, 0.3, 0.005);
    }
  }
  for (let i = n; i < MAX_DROPS; i++) D[i].w = 0;
}

export function buildRiver() {
  const group = new THREE.Group();
  group.name = 'river';
  let sun = null;
  scene.traverse(n => { if (!sun && n.isDirectionalLight) sun = n; });

  const waterMat = bindShared(makeMat(WATER_VS, WATER_FS, { side: THREE.DoubleSide }));
  // thượng lưu: RIVER_UPPER đi từ mép thác ngược lên → xuôi dòng là chiều âm; tăng tốc khi sắp đổ
  const upper = new THREE.Mesh(ribbon(RIVER_UPPER, -1, p => Math.max(0, 1 - p.s / 10) * 0.7), waterMat);
  // hạ lưu: sủi bọt mạnh trong hồ chân thác rồi dịu dần
  const lower = new THREE.Mesh(ribbon(RIVER_LOWER, 1, p => Math.max(0, 1 - p.s / 16) + 0.08), waterMat);
  const fallMat = bindShared(makeMat(FALL_VS, FALL_FS, { side: THREE.DoubleSide }));
  const fall = new THREE.Mesh(fallSheet(), fallMat);
  fall.renderOrder = 2;

  const foamMat = bindShared(makeMat(FALL_VS, FOAM_FS));
  const foam = new THREE.Mesh(new THREE.PlaneGeometry(13, 13), foamMat);
  foam.rotation.x = -Math.PI / 2;
  const impact = { x: FALL.x + FALL.d.x * -6.2, z: FALL.z + FALL.d.z * -6.2 };
  foam.position.set(impact.x, FALL.base + 0.06, impact.z);
  foam.renderOrder = 1;
  group.add(upper, lower, fall, foam);

  // hơi nước bốc lên ở chân thác
  const mistTex = mistTexture();
  const mists = [];
  for (let i = 0; i < 9; i++) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: mistTex, color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false, fog: true }));
    m.userData = { ph: i * 1.7, ox: (Math.random() - 0.5) * 7, oz: (Math.random() - 0.5) * 4, s: 5 + Math.random() * 5 };
    m.renderOrder = 3;
    mists.push(m);
    group.add(m);
  }

  // cập nhật màu trời, hướng nắng và chuyển động hơi nước mỗi khung hình
  upper.onBeforeRender = () => {
    if (scene.fog) shared.uSky.value.copy(scene.fog.color);
    shared.uSunDir.value.copy(skySunDir);                 // trùng mặt trời trên bầu trời
    const t = shared.uTime.value;
    for (const m of mists) {
      const u = m.userData;
      const k = (t * 0.25 + u.ph) % 1;
      m.position.set(impact.x + u.ox * FALL.p.x + u.oz * FALL.d.x, FALL.base + 0.5 + k * 6, impact.z + u.ox * FALL.p.z + u.oz * FALL.d.z);
      m.scale.setScalar(u.s * (0.7 + k * 0.8));
      m.material.opacity = 0.26 * Math.sin(k * Math.PI) * (0.4 + 0.6 * shared.uDay.value);
    }
  };
  upper.frustumCulled = false;
  scene.add(group);
  shared.uFlow.value = bakeFlowMap();
  shared.uFlowBox.value.set(RV_BOX.minX, RV_BOX.minZ, Math.ceil((RV_BOX.maxX - RV_BOX.minX) / 1.5) * 1.5, Math.ceil((RV_BOX.maxZ - RV_BOX.minZ) / 1.5) * 1.5);
  try { initSim(); } catch (e) { console.warn('water sim off', e); }
  return group;
}
