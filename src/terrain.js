// Địa hình rừng: nền gồ ghề quanh đường ném, đồi thoải trong rừng, núi cao ở xa.
// Đường ném + khu đứng ném + khu bia giữ phẳng y = 0 để vật lý rìu và va chạm không đổi.
// Một hàm độ cao duy nhất dùng chung cho lưới mặt đất, vị trí cây/đá/cỏ và vật lý rìu rơi xuống đất.

// Hành lang phẳng: |x| <= LANE_FLAT_X, z trong [LANE_FLAT_Z0, LANE_FLAT_Z1]
const LANE_FLAT_X = 4.2;
const LANE_FLAT_Z0 = -112;
const LANE_FLAT_Z1 = 18;

function hash(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  let fx = x - ix, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}

function fbm(x, z, oct) {
  let s = 0, amp = 0.5, f = 1, tot = 0;
  for (let i = 0; i < oct; i++) {
    s += amp * vnoise(x * f + i * 17.3, z * f - i * 9.1);
    tot += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / tot;
}

/** Nhiễu "sống núi": đỉnh nhọn, sườn dốc như dãy núi thật. */
function ridged(x, z, oct) {
  let s = 0, amp = 0.5, f = 1, tot = 0, w = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(vnoise(x * f + i * 31.7, z * f + i * 11.3) * 2 - 1);
    n *= n * w;
    w = Math.min(1, n * 1.6);
    s += amp * n;
    tot += amp;
    amp *= 0.5;
    f *= 2.1;
  }
  return s / tot;
}

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Tâm đường mòn (x) tại z: uốn lượn nhẹ (~1 m) trong vùng ném để bia vẫn nằm giữa đường,
 * cong rõ hơn ở xa phía sau bia và sau lưng người chơi. Shader mặt đất (scene.js) có bản GLSL giống hệt.
 */
export function laneCenterX(z) {
  const far = smooth(-34, -75, z);
  const back = smooth(6, 30, z);
  const amp = 0.9 + 7 * far + 3.5 * back;
  return amp * (Math.sin(z * 0.07 + 0.9) * 0.75 + Math.sin(z * 0.13 + 2.1) * 0.25);
}

/** Khoảng cách (m) từ điểm (x, z) tới hành lang phẳng của đường ném. */
function corridorDist(x, z) {
  const dx = Math.max(0, Math.abs(x - laneCenterX(z)) - LANE_FLAT_X);
  const dz = Math.max(0, z - LANE_FLAT_Z1, LANE_FLAT_Z0 - z);
  return Math.hypot(dx, dz);
}

// ================= SÔNG & THÁC NƯỚC =================
// Đặt theo góc nhìn photo mode ở (55, 7.6, -75) nhìn về hướng đông: thác đổ từ một vách đá trên sườn đồi
// phía trước, sông chảy về phía camera rồi rẽ trái vắt ngang tiền cảnh, đi xa dần (không chạm vùng ném).
const RV_D = { x: 0.837, z: 0.547 };   // hướng nhìn của camera (từ hạ lưu lên thượng lưu)
const RV_P = { x: -0.547, z: 0.837 };  // vuông góc, sang phải màn hình
export const FALL = { x: 106.76, z: -41.0, top: 22.0, base: 6.0, w: 3.4, d: RV_D, p: RV_P };
// điểm điều khiển: x, z, mực nước, nửa bề rộng lòng sông
const UPPER_CTRL = [[FALL.x, FALL.z, FALL.top, 3.4], [124.4, -22.3, 22.9, 3.8], [159.7, -12.4, 24.6, 4.2], [190, -2, 26, 4.4]];
const LOWER_CTRL = [[100.9, -44.8, FALL.base, 7.5], [93.5, -47.5, 5.9, 5.2], [86.7, -50.5, 5.7, 5.0], [66.1, -62.8, 5.2, 4.8],
  [78.6, -92.9, 4.8, 5.0], [103.8, -116.9, 4.0, 5.4], [136.7, -143.4, 3.0, 5.8], [160, -175, 2.0, 6]];

/** Làm mịn đường điều khiển bằng Catmull-Rom, mỗi ~1.2 m một điểm. */
function densify(ctrl) {
  const out = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    const steps = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 1.2));
    for (let k = 0; k < steps; k++) {
      const t = k / steps, t2 = t * t, t3 = t2 * t;
      const cr = j => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3);
      // mực nước & bề rộng nội suy tuyến tính (đơn điệu, không vọt lố)
      out.push({ x: cr(0), z: cr(1), wl: p1[2] + (p2[2] - p1[2]) * t, w: p1[3] + (p2[3] - p1[3]) * t });
    }
  }
  const l = ctrl[ctrl.length - 1];
  out.push({ x: l[0], z: l[1], wl: l[2], w: l[3] });
  let acc = 0;
  out.forEach((q, i) => { if (i) acc += Math.hypot(q.x - out[i - 1].x, q.z - out[i - 1].z); q.s = acc; });
  return out;
}
export const RIVER_UPPER = densify(UPPER_CTRL);
export const RIVER_LOWER = densify(LOWER_CTRL);
export const RV_BOX = { minX: 38, maxX: 215, minZ: -200, maxZ: 25 };

function nearestOn(path, x, z) {
  let best = { d: Infinity };
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const ex = b.x - a.x, ez = b.z - a.z, l2 = ex * ex + ez * ez;
    let t = ((x - a.x) * ex + (z - a.z) * ez) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = a.x + ex * t, pz = a.z + ez * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { d, wl: a.wl + (b.wl - a.wl) * t, w: a.w + (b.w - a.w) * t, s: a.s + (b.s - a.s) * t, i, t };
  }
  return best;
}

/** Toạ độ dọc/ngang vách thác: u > 0 phía thượng lưu (trên vách), v sang phải màn hình. */
const fallUV = (x, z) => ({ u: (x - FALL.x) * RV_D.x + (z - FALL.z) * RV_D.z, v: (x - FALL.x) * RV_P.x + (z - FALL.z) * RV_P.z });

/** Thông tin sông gần nhất tại (x, z): khoảng cách tới tâm, mực nước, nửa bề rộng; null nếu ở xa. */
export function riverInfo(x, z) {
  if (x < RV_BOX.minX || x > RV_BOX.maxX || z < RV_BOX.minZ || z > RV_BOX.maxZ) return null;
  const { u } = fallUV(x, z);
  const up = u > -0.5 ? nearestOn(RIVER_UPPER, x, z) : { d: Infinity };
  const lo = u < -2.0 ? nearestOn(RIVER_LOWER, x, z) : { d: Infinity };
  const r = up.d < lo.d ? { ...up, upper: true } : { ...lo, upper: false };
  return r.d < 60 ? r : null;
}

/** Độ cao địa hình gốc (đồi, núi) chưa có sông. */
function baseHeight(x, z) {
  const c = corridorDist(x, z);
  if (c <= 0) return 0;
  // gồ ghề nhỏ: ụ đất, rễ cây, chỗ trũng (bắt đầu ngay mép đường)
  const bumps = (fbm(x * 0.32, z * 0.32, 3) - 0.5) * 0.7 * smooth(0, 3, c);
  // đồi thoải trong rừng, luôn dốc lên khi xa đường
  const hills = (fbm(x * 0.022 + 5.1, z * 0.022 - 3.7, 4) * 14 - 3) * smooth(6, 45, c) + c * 0.06 * smooth(4, 30, c);
  // núi ở xa: dãy núi răng cưa
  const mountains = ridged(x * 0.0065 + 1.3, z * 0.0065 + 7.9, 5) * 95 * smooth(90, 220, c);
  return bumps + Math.max(hills, -1.2) + mountains;
}

/** Độ cao mặt đất (m) tại toạ độ thế giới (x, z). */
export function terrainHeight(x, z) {
  let h = baseHeight(x, z);
  if (x < RV_BOX.minX - 40 || x > RV_BOX.maxX + 40 || z < RV_BOX.minZ - 40 || z > RV_BOX.maxZ + 40) return h;
  // vách thác: cao nguyên đá phía thượng lưu, mép vách răng cưa
  const { u, v } = fallUV(x, z);
  // mép vách răng cưa, nhưng thẳng ở chỗ nước đổ để mép thác khớp với mặt nước
  const jag = (fbm(v * 0.35 + 3.3, 1.7, 3) - 0.5) * 3.2 * smooth(FALL.w + 3, FALL.w + 9, Math.abs(v));
  const cliff = smooth(-4.5, 0.2, u + jag) * (1 - smooth(20, 38, Math.abs(v))) * (1 - smooth(70, 110, u));
  if (cliff > 0) {
    const plateau = FALL.top + 1.6 + Math.max(0, u) * 0.12 + (fbm(x * 0.15, z * 0.15, 3) - 0.5) * 2.4;
    h = h + (Math.max(h, plateau) - h) * cliff;
  }
  // khoét lòng sông + hai bờ thoải dần, tuỳ chênh lệch với địa hình
  const r = riverInfo(x, z);
  if (r) {
    const depth = Math.min(2.2, 0.6 + r.w * 0.22);
    const edgeN = (fbm(x * 0.25, z * 0.25, 2) - 0.5) * 1.4; // mép nước không thẳng
    const w = r.w + edgeN;
    const bankW = 6 + Math.max(0, h - r.wl) * 2.6;
    if (r.d < w) {
      const q = r.d / w;
      h = r.wl - depth * (1 - q * q) - (fbm(x * 0.6, z * 0.6, 2) - 0.5) * 0.4;
    } else if (r.d < w + bankW) {
      const k = smooth(w, w + bankW, r.d);
      h = (r.wl + 0.15) + (Math.max(h, r.wl + 0.15) - (r.wl + 0.15)) * k;
    }
  }
  // khe thác: vách đá lùi vào sau tấm nước rơi (parabol u = 0.4 - 6.6·√t) để đá không chọc xuyên qua nước
  if (u < 0.3 && u > -7.5) {
    const kV = 1 - smooth(FALL.w * 1.5 + 0.5, FALL.w * 1.5 + 3.5, Math.abs(v));
    if (kV > 0) {
      const t = Math.min(1, ((0.4 - Math.min(0.4, u)) / 6.6) ** 2);
      const hN = FALL.top - (FALL.top - FALL.base) * t - 1.2;
      if (hN < h) h += (hN - h) * kV;
    }
  }
  return h;
}

/** Toạ độ lưới theo 1 trục: ô ~0.9 m giữa, thưa dần ra xa, nhưng dày lại (~1.2 m) ở vùng sông [d0, d1]. */
function axisCoords(half, d0, d1) {
  const sp = t => {
    const base = 0.9 + 0.022 * Math.abs(t) + 0.00006 * t * t;
    const inRv = smooth(d0 - 25, d0, t) * (1 - smooth(d1, d1 + 25, t));
    return base + (Math.min(base, 1.25) - base) * inRv;
  };
  const neg = [], pos = [];
  for (let t = 0; t > -half; t -= sp(t)) neg.push(t);
  for (let t = sp(0); t < half; t += sp(t)) pos.push(t);
  neg.push(-half); pos.push(half);
  return neg.reverse().concat(pos);
}

/** Lưới mặt đất đã nâng theo terrainHeight; kèm thuộc tính aRiver (x: lòng sông, y: bờ ướt). */
export function createTerrainGeometry(half = 340) {
  const xs = axisCoords(half, RV_BOX.minX, RV_BOX.maxX - 30);
  const zs = axisCoords(half, RV_BOX.minZ + 20, RV_BOX.maxZ - 10);
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);
  const rv = new Float32Array(nx * nz * 2);
  for (let j = 0; j < nz; j++) {
    const z = zs[j];
    for (let i = 0; i < nx; i++) {
      const x = xs[i];
      const k = j * nx + i;
      const y = terrainHeight(x, z);
      pos[k * 3] = x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = z;
      // UV theo mét, chiều (x, -z) như mặt phẳng cũ để khung tiếp tuyến của normal map đúng
      uv[k * 2] = x;
      uv[k * 2 + 1] = -z;
      const r = riverInfo(x, z);
      if (r) {
        rv[k * 2] = y < r.wl - 0.05 ? 1 : 0;                       // dưới mặt nước
        rv[k * 2 + 1] = 1 - smooth(r.w, r.w + 3.5, r.d);          // dải bờ ướt
      }
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let o = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx[o++] = a; idx[o++] = c; idx[o++] = b; idx[o++] = b; idx[o++] = c; idx[o++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aRiver', new THREE.BufferAttribute(rv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

/** Tầm nhìn từ góc photo mode đã chọn (55, -75) về phía thác: giữ thoáng, không trồng cây chắn. */
export function inRiverView(x, z) {
  const ox = x - 54.86, oz = z + 74.9;
  const t = ox * RV_D.x + oz * RV_D.z, s = ox * RV_P.x + oz * RV_P.z;
  return t > -2 && t < 58 && Math.abs(s) < 4 + t * 0.32;
}

/** Điểm ngẫu nhiên dọc sông, lệch khỏi tâm off (m, có dấu = bờ trái/phải) so với mép nước. */
// ---------- Màn bên thác nước ----------
// Chỗ đứng (toạ độ khu rừng) + hướng nhìn gốc, và vị trí bia level 1-10 dạng [ngang phải, dọc (âm = phía trước)].
export const FALLS_SPOT = { x: 49.93, z: -77.24, yaw: -2.202 };
// (đã thử ném tự động: cả 3 loại rìu Viking / Double / Tomahawk đều cắm được bia ở mọi level)
export const FALLS_TARGETS = [[7, -13], [10.5, -16.8], [13, -17], [12, -20], [-11.5, -25.9], [-8, -30], [12, -31], [-12.9, -30.4], [9.7, -34], [-7.7, -32.3]];
const _fy = FALLS_SPOT.yaw;
const FALLS_PTS = FALLS_TARGETS.map(([gx, gz]) => ({
  x: FALLS_SPOT.x + Math.cos(_fy) * gx + Math.sin(_fy) * gz,
  z: FALLS_SPOT.z - Math.sin(_fy) * gx + Math.cos(_fy) * gz
}));
/** Toạ độ khu rừng của bia level n (1..10) ở màn thác. */
export const fallsTarget = n => FALLS_PTS[Math.min(n, FALLS_PTS.length) - 1];
/** true nếu (x, z) nằm trên hành lang ném từ chỗ đứng tới một bia của màn thác (giữ thoáng tầm nhìn). */
export function inFallsLane(x, z, pad = 1) {
  for (const t of FALLS_PTS) {
    const ex = t.x - FALLS_SPOT.x, ez = t.z - FALLS_SPOT.z, l2 = ex * ex + ez * ez;
    let k = ((x - FALLS_SPOT.x) * ex + (z - FALLS_SPOT.z) * ez) / l2;
    if (k < -0.08 || k > 1.12) continue;
    k = Math.max(0, Math.min(1, k));
    if (Math.hypot(x - FALLS_SPOT.x - ex * k, z - FALLS_SPOT.z - ez * k) < 1.8 + pad) return true;
  }
  return false;
}

export function riverSpot(rnd, offMin, offMax, upperChance = 0.25) {
  const path = rnd() < upperChance ? RIVER_UPPER : RIVER_LOWER;
  const i = Math.floor(rnd() * (path.length - 1));
  const a = path[i], b = path[i + 1];
  const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
  const side = rnd() < 0.5 ? -1 : 1;
  const off = side * (a.w + offMin + rnd() * (offMax - offMin));
  return { x: a.x - tz / l * off, z: a.z + tx / l * off, wl: a.wl, w: a.w, dirX: tx / l, dirZ: tz / l };
}
