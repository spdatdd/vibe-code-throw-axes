import { state, addScore } from './state.js';
import { tr } from './i18n.js';
import { SFX } from './audio.js';
import { scene, cam } from './scene.js';
import { makeToonMaterial } from './shaders.js';
import { ENV_COLLIDERS } from './assets.js';
import { pop, updHUD } from './hud.js';

// ================= CHẾ ĐỘ ARCADE: NÉM VỠ BIA =================
// Bia gỗ xuất hiện ngẫu nhiên trên sân; ném đủ lực thì bia nứt toác từ điểm chạm, rìu bay xuyên qua.
// Hết giờ thì tổng kết. Bia vàng cộng thêm thời gian.

export const ARCADE_TIME = 60;
const GOLD_TIME_BONUS = 3;

const outlineMat = new THREE.MeshBasicMaterial({ color: 0x111827, side: THREE.BackSide });
const discGeo = new THREE.CylinderGeometry(1, 1, 1, 32);
const postGeo = new THREE.BoxGeometry(1, 1, 1);
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const woodMat = makeToonMaterial(0x8b5a2b);
const splinterMat = makeToonMaterial(0xc28f5c);

// Bia gỗ dày, mặt bia vẽ vòng tròn bằng canvas; mảnh vỡ cắt từ chính tấm bia nên texture khớp liền.
const TGT_DEPTH = 0.12;
export const BREAK_POWER = 0.35; // dưới ngưỡng lực này rìu chỉ bật ra, bia không vỡ
export const SUPER_POWER = 0.85; // từ ngưỡng này: siêu lực, vỡ tung & điểm x1.5
const BULL_FRAC = 0.16; // hồng tâm: < 16% bán kính
const INNER_FRAC = 0.45; // vòng trong: < 45% bán kính

// Loại bia: bán kính, điểm gốc, bảng màu vòng (tỉ lệ bán kính → màu), màu gỗ cạnh
const KINDS = {
  normal: {
    r: 0.65, pts: 50, base: '#d4a373', side: 0xc28f5c,
    rings: [[0.96, '#3b2416'], [0.9, '#e6be8a'], [0.72, '#1f1f1f'], [0.56, '#f3efe6'], [0.38, '#c83228'], [0.22, '#f3efe6'], [0.11, '#c83228']]
  },
  small: {
    r: 0.45, pts: 100, base: '#d4a373', side: 0xc28f5c,
    rings: [[0.96, '#3b2416'], [0.9, '#e6be8a'], [0.72, '#1e3a8a'], [0.56, '#f3efe6'], [0.38, '#2563eb'], [0.22, '#f3efe6'], [0.11, '#facc15']]
  },
  moving: {
    r: 0.6, pts: 80, base: '#d4a373', side: 0xc28f5c,
    rings: [[0.96, '#3b2416'], [0.9, '#e6be8a'], [0.72, '#581c87'], [0.56, '#f3efe6'], [0.38, '#9333ea'], [0.22, '#f3efe6'], [0.11, '#f472b6']]
  },
  gold: {
    r: 0.5, pts: 150, base: '#f59e0b', side: 0xd97706, emissive: 0x3a1d00,
    rings: [[0.96, '#78350f'], [0.9, '#fde68a'], [0.72, '#b45309'], [0.56, '#fef3c7'], [0.38, '#f59e0b'], [0.22, '#fffbeb'], [0.11, '#dc2626']]
  }
};

function makeFaceTexture(cfg) {
  const size = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const c = size / 2;
  ctx.fillStyle = cfg.base;
  ctx.fillRect(0, 0, size, size);
  // Vân gỗ ngang
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(90,50,20,0.08)' : 'rgba(255,235,200,0.08)';
    ctx.fillRect(0, Math.random() * size, size, 2 + Math.random() * 6);
  }
  // Các vòng bia + viền mực đen kiểu comic
  for (const [rr, color] of cfg.rings) {
    ctx.beginPath();
    ctx.arc(c, c, rr * c, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(17,19,28,0.55)';
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(60,30,10,0.14)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 45; i++) {
    const y = (i / 45) * size;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(size * 0.33, y + Math.sin(i) * 6, size * 0.66, y - Math.cos(i) * 6, size, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// Vật liệu [mặt bia, cạnh gỗ] cho từng loại — tạo một lần
for (const cfg of Object.values(KINDS)) {
  cfg.mats = [
    makeToonMaterial({ color: 0xffffff, map: makeFaceTexture(cfg), emissive: cfg.emissive || 0 }),
    makeToonMaterial(cfg.side)
  ];
}

/** Gán UV theo tọa độ mặt phẳng (x, y) để mảnh vỡ khớp đúng texture của bia gốc. */
function applyPlanarUV(geo, r) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const nor = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(nor.getZ(i)) > 0.5) uv.setXY(i, pos.getX(i) / (2 * r) + 0.5, pos.getY(i) / (2 * r) + 0.5);
  }
  uv.needsUpdate = true;
}

const discCache = {};
function targetDiscGeo(kind) {
  if (discCache[kind]) return discCache[kind];
  const r = KINDS[kind].r;
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r, 0, Math.PI * 2, false);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: TGT_DEPTH, bevelEnabled: false, curveSegments: 40 });
  applyPlanarUV(geo, r);
  geo.translate(0, 0, -TGT_DEPTH / 2);
  return (discCache[kind] = geo);
}

const targets = [];
const shards = [];
let spawnCd = 0;
let throwBreaks = 0;
let lastHudSec = -1;

function readBest() {
  try {
    return +localStorage.getItem('axeArcadeBest3d') || 0;
  } catch (e) {
    return 0;
  }
}

function buildTarget(kind, withPost, y) {
  const cfg = KINDS[kind];
  const g = new THREE.Group();
  const face = new THREE.Group();
  const outline = new THREE.Mesh(discGeo, outlineMat);
  outline.rotation.x = Math.PI / 2;
  outline.scale.set(cfg.r * 1.07, TGT_DEPTH + 0.04, cfg.r * 1.07);
  face.add(outline);
  face.add(new THREE.Mesh(targetDiscGeo(kind), cfg.mats));
  g.add(face);
  if (withPost) {
    const h = y - cfg.r * 0.6;
    const post = new THREE.Mesh(postGeo, woodMat);
    post.scale.set(0.08, h, 0.08);
    post.position.set(0, -h / 2 - cfg.r * 0.6, -0.1);
    const pOut = new THREE.Mesh(postGeo, outlineMat);
    pOut.scale.set(1.35, 1.02, 1.35);
    post.add(pOut);
    g.add(post);
  }
  return { g, face };
}

function overlapsEnv(x, y, z, r) {
  for (const c of ENV_COLLIDERS) {
    let b = c.box;
    if (!b && c.kind === 'bonfire') {
      b = {
        minX: c.obj.position.x - c.halfX, maxX: c.obj.position.x + c.halfX,
        minY: 0, maxY: c.maxY,
        minZ: c.obj.position.z - c.halfZ, maxZ: c.obj.position.z + c.halfZ
      };
    }
    if (!b) continue;
    if (x + r > b.minX - 0.3 && x - r < b.maxX + 0.3 &&
        y - r < b.maxY + 0.2 &&
        z + r > b.minZ - 0.4 && z - r < b.maxZ + 0.4) return true;
  }
  return false;
}

// Bia arcade đứng yên: không sinh loại 'moving' (bia chạy ngang)
function pickKind() {
  const goldAlive = targets.some(t => t.kind === 'gold');
  const roll = Math.random();
  if (!goldAlive && roll < 0.1) return 'gold';
  if (roll < 0.5) return 'small';
  return 'normal';
}

function spawnTarget() {
  const kind = pickKind();
  const cfg = KINDS[kind];
  const el = state.arcade.elapsed;
  const maxD = Math.min(15, 11 + el * 0.1); // bia gần: 7–11m, xa dần tới tối đa 15m
  const halfFov = THREE.MathUtils.degToRad(cam.fov * 0.5);
  for (let tries = 0; tries < 25; tries++) {
    const d = 7 + Math.random() * (maxD - 7);
    const z = -d;
    // Bia gần nên giữ trong vùng giữa màn hình, tránh bị rìu đang cầm (bên phải) che
    const halfW = Math.min(d * Math.tan(halfFov) * cam.aspect * 0.6, d * 0.24, 3);
    const amp = kind === 'moving' ? Math.min(1.8, halfW * 0.6) : 0;
    const span = Math.max(0.3, halfW - amp);
    const x = -span + Math.random() * span * 1.55; // bên phải hẹp hơn vì rìu cầm tay che
    const y = kind === 'moving' || kind === 'gold'
      ? 1.6 + Math.random() * 1.6
      : 1.2 + Math.random() * 1.3;
    if (targets.some(t => Math.hypot(t.baseX - x, t.baseY - y, t.z - z) < 1.6 + t.amp + amp)) continue;
    if (overlapsEnv(x, y, z, cfg.r + amp)) continue;
    const { g, face } = buildTarget(kind, kind === 'normal' || kind === 'small', y);
    g.position.set(x, y, z);
    g.scale.setScalar(0.01);
    scene.add(g);
    targets.push({
      kind, g, face, r: cfg.r, z,
      baseX: x, baseY: y, amp,
      spd: 0.7 + Math.random() * 0.6,
      ph: Math.random() * Math.PI * 2,
      t: 0,
      life: kind === 'gold' ? 5.5 : Infinity,
      dying: 0
    });
    return true;
  }
  return false;
}

/** Tạo một mảnh bia từ đa giác (tọa độ cục bộ của mặt bia) và cho văng ra xa điểm chạm. */
function spawnShard(t, points, hx, hy, powerF, rotZ) {
  const cfg = KINDS[t.kind];
  let cx = 0, cy = 0;
  for (const p of points) { cx += p.x; cy += p.y; }
  cx /= points.length;
  cy /= points.length;
  const shape = new THREE.Shape();
  shape.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i].x, points[i].y);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: TGT_DEPTH, bevelEnabled: false, curveSegments: 2 });
  applyPlanarUV(geo, t.r);
  geo.translate(-cx, -cy, -TGT_DEPTH / 2);

  const m = new THREE.Mesh(geo, cfg.mats);
  const out = new THREE.Mesh(geo, outlineMat);
  out.scale.setScalar(1.07);
  m.add(out);
  const c = Math.cos(rotZ), s = Math.sin(rotZ);
  const o = t.g.position;
  m.position.set(o.x + cx * c - cy * s, o.y + cx * s + cy * c, o.z);
  m.rotation.z = rotZ;
  scene.add(m);

  // Hướng văng: tỏa ra từ điểm chạm, hơi bật lên và bị rìu đẩy về phía sau
  const dx = cx - hx, dy = cy - hy;
  const dist = Math.hypot(dx, dy) + 0.1;
  const burst = (1.8 + Math.random() * 2.2) * powerF;
  const ux = (dx / dist) * c - (dy / dist) * s;
  const uy = (dx / dist) * s + (dy / dist) * c;
  shards.push({
    m, geo,
    v: new THREE.Vector3(
      ux * burst + (Math.random() - 0.5) * 1.0,
      uy * burst + 1.2 + Math.random() * 1.8,
      (-1.4 - Math.random() * 2.6) * powerF
    ),
    w: new THREE.Vector3((Math.random() - 0.5) * 10 * powerF, (Math.random() - 0.5) * 10 * powerF, (Math.random() - 0.5) * 8 * powerF),
    l: 1.6 + Math.random() * 0.6,
    floor: 0.04 + Math.random() * 0.03
  });
}

/**
 * Bia nứt toác từ đúng điểm rìu chạm: bắn các tia từ điểm chạm ra mép bia,
 * cắt thành mảnh tam giác bên trong + mảnh hình quạt bên ngoài, kèm dăm gỗ.
 * (lx, ly): điểm chạm trong tọa độ mặt bia; power: lực ném 0..1.
 */
function shatter(t, lx, ly, power) {
  const R = t.r;
  const isSuper = power >= SUPER_POWER;
  const powerF = 0.8 + power * 0.65;
  const rotZ = t.face.rotation.z;

  let hx = lx, hy = ly;
  const hd = Math.hypot(hx, hy);
  if (hd > R * 0.75) { hx *= (R * 0.75) / hd; hy *= (R * 0.75) / hd; }

  const rayCount = isSuper ? 11 : 9;
  const rays = [];
  for (let i = 0; i < rayCount; i++) {
    const ang = (i / rayCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.24;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const b = hx * dx + hy * dy;
    const cc = hx * hx + hy * hy - R * R;
    const tMax = -b + Math.sqrt(Math.max(0, b * b - cc));
    const mid = 0.36 + Math.random() * 0.2;
    const ex = hx + dx * tMax, ey = hy + dy * tMax;
    rays.push({
      mid: new THREE.Vector2(hx + dx * tMax * mid, hy + dy * tMax * mid),
      edge: new THREE.Vector2(ex, ey),
      edgeAng: Math.atan2(ey, ex)
    });
  }
  const center = new THREE.Vector2(hx, hy);
  for (let i = 0; i < rayCount; i++) {
    const cur = rays[i], nxt = rays[(i + 1) % rayCount];
    spawnShard(t, [center, cur.mid, nxt.mid], hx, hy, powerF, rotZ);
    let dA = nxt.edgeAng - cur.edgeAng;
    while (dA <= 0) dA += Math.PI * 2;
    const outer = [cur.mid, cur.edge];
    for (let k = 1; k < 3; k++) {
      const a = cur.edgeAng + (dA * k) / 3;
      outer.push(new THREE.Vector2(Math.cos(a) * R, Math.sin(a) * R));
    }
    outer.push(nxt.edge, nxt.mid);
    spawnShard(t, outer, hx, hy, powerF, rotZ);
  }

  // Dăm gỗ bắn ra từ điểm chạm
  const o = t.g.position;
  const c = Math.cos(rotZ), s = Math.sin(rotZ);
  const wx = o.x + hx * c - hy * s, wy = o.y + hx * s + hy * c;
  const nSpl = isSuper ? 28 : 18;
  for (let i = 0; i < nSpl; i++) {
    const m = new THREE.Mesh(unitBox, splinterMat);
    m.scale.set(0.03 + Math.random() * 0.05, 0.1 + Math.random() * 0.16, 0.025);
    m.position.set(wx + (Math.random() - 0.5) * 0.25, wy + (Math.random() - 0.5) * 0.25, o.z + 0.06);
    m.rotation.z = Math.random() * Math.PI;
    scene.add(m);
    shards.push({
      m,
      v: new THREE.Vector3(
        (Math.random() - 0.5) * 7 * powerF,
        (1.2 + Math.random() * 4.5) * powerF,
        (Math.random() - 0.7) * 6 * powerF
      ),
      w: new THREE.Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18),
      l: 1.0 + Math.random() * 0.6,
      floor: 0.03
    });
  }
}

function disposeShard(sh) {
  scene.remove(sh.m);
  if (sh.geo) sh.geo.dispose();
}

function removeTarget(t) {
  scene.remove(t.g);
  const i = targets.indexOf(t);
  if (i >= 0) targets.splice(i, 1);
}

export function clearArcade() {
  for (const t of targets) scene.remove(t.g);
  targets.length = 0;
  for (const sh of shards) disposeShard(sh);
  shards.length = 0;
  document.body.classList.remove('arcade-on');
}

export function startArcadeRun() {
  clearArcade();
  state.arcade = {
    time: ARCADE_TIME,
    elapsed: 0,
    bonusTime: 0,
    broken: 0,
    bestThrow: 0,
    best: readBest(),
    over: false
  };
  throwBreaks = 0;
  spawnCd = 0;
  lastHudSec = -1;
  document.body.classList.add('arcade-on');
  spawnTarget();
}

/** Lưu kỷ lục arcade; trả về true nếu là kỷ lục mới. */
export function commitArcadeBest() {
  const a = state.arcade;
  if (!a || state.autoThrow || a.best >= state.score || state.score <= 0) return false;
  a.best = state.score;
  try {
    localStorage.setItem('axeArcadeBest3d', String(a.best));
  } catch (e) {}
  return true;
}

/** Bot tự ném: chọn bia để nhắm — ưu tiên bia vàng còn kịp, sau đó bia gần nhất. */
export function pickBotTarget(minLife = 2) {
  let best = null;
  let bestScore = Infinity;
  for (const t of targets) {
    if (t.dying || t.life < minLife) continue;
    const score = -t.z + (t.kind === 'gold' ? -100 : 0) + (t.amp ? 2 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

/** Dự đoán tâm bia sau `ahead` giây (theo đúng công thức chuyển động trong updateArcade). */
export function predictTargetPos(t, ahead) {
  const tt = t.t + ahead;
  if (t.amp) {
    return {
      x: t.baseX + Math.sin(tt * t.spd + t.ph) * t.amp,
      y: t.baseY + Math.sin(tt * 1.7 + t.ph) * 0.18,
      z: t.z
    };
  }
  return {
    x: t.baseX,
    y: t.baseY,
    z: t.z
  };
}

export function arcadeOnLaunch() {
  throwBreaks = 0;
}

/** Gọi khi một cú ném đã kết thúc hẳn (rìu nằm yên / bay mất). */
export function arcadeThrowDone() {
  if (throwBreaks === 0) state.streak = 0;
  spawnCd = 0.4; // bia mới hiện ra một nhịp sau khi cú ném kết thúc
  throwBreaks = 0;
  updHUD();
}

/**
 * Dùng cho vệt ngắm: đoạn quỹ đạo (p0 → p1) có cắt mặt bia arcade nào không.
 * Trả về { f, x, y, z, bull } (f = tỉ lệ trên đoạn) của bia gần nhất, hoặc null.
 */
export function arcadeAimHit(px, py, pz, nx, ny, nz) {
  let best = null;
  for (const t of targets) {
    if (t.dying) continue;
    const c = t.g.position;
    const planeZ = c.z + 0.06;
    if (!(pz > planeZ && nz <= planeZ)) continue;
    const f = (pz - planeZ) / (pz - nz);
    const x = px + (nx - px) * f;
    const y = py + (ny - py) * f;
    const d = Math.hypot(x - c.x, y - c.y);
    if (d > t.r) continue;
    if (!best || f < best.f) best = { f, x, y, z: planeZ + 0.04, bull: d <= t.r * BULL_FRAC };
  }
  return best;
}

const SLAB = 0.08; // nửa bề dày mặt bia theo trục Z

/**
 * Kiểm tra từng điểm va chạm thật của rìu (pts: x,y,z liên tiếp) với mặt bia.
 * Dùng thêm vị trí điểm ở bước trước (prev) để không bị "xuyên" qua bia mỏng khi rìu bay nhanh.
 * Đủ lực: bia vỡ, rìu bay tiếp. Thiếu lực: trả về 'weak' để vật lý cho rìu bật ra.
 */
export function arcadeHits(a, pts, prev, n) {
  let result = null;
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (t.dying || t.g.scale.x < 0.6) continue;
    if (a.arcWeak && a.arcWeak.includes(t)) continue;
    const c = t.g.position;
    const r2 = t.r * t.r;
    let hx = 0, hy = 0, hit = false;
    for (let k = 0; k < n && !hit; k++) {
      const x = pts[k * 3], y = pts[k * 3 + 1], z = pts[k * 3 + 2];
      if (Math.abs(z - c.z) <= SLAB) {
        hit = (x - c.x) ** 2 + (y - c.y) ** 2 <= r2;
        hx = x; hy = y;
      } else if (prev) {
        const pz = prev[k * 3 + 2];
        if ((pz - c.z) * (z - c.z) < 0) {
          const f = (pz - c.z) / (pz - z);
          hx = prev[k * 3] + (x - prev[k * 3]) * f;
          hy = prev[k * 3 + 1] + (y - prev[k * 3 + 1]) * f;
          hit = (hx - c.x) ** 2 + (hy - c.y) ** 2 <= r2;
        }
      }
    }
    if (!hit) continue;
    // Điểm chạm trong tọa độ mặt bia (mặt bia vàng có thể đang xoay)
    const rz = t.face.rotation.z;
    const dx = hx - c.x, dy = hy - c.y;
    const lx = dx * Math.cos(rz) + dy * Math.sin(rz);
    const ly = -dx * Math.sin(rz) + dy * Math.cos(rz);
    const power = a.power ?? 1;
    if (power < BREAK_POWER) {
      (a.arcWeak ||= []).push(t);
      weakHit(t, hx, hy);
      result = 'weak';
    } else {
      breakTarget(t, a, lx, ly, power);
    }
  }
  return result;
}

function weakHit(t, hx, hy) {
  t.shake = 0.25;
  pop(tr('tooWeak'), new THREE.Vector3(hx, hy + 0.5, t.z + 0.1), '#7dd3fc', 24);
}

function breakTarget(t, a, lx, ly, power) {
  const cfg = KINDS[t.kind];
  const isSuper = power >= SUPER_POWER;
  if (throwBreaks === 0) state.streak++;
  throwBreaks++;
  state.arcade.broken++;
  const d = Math.hypot(lx, ly);
  const bull = d < t.r * BULL_FRAC;
  const ringMul = bull ? 2 : d < t.r * INNER_FRAC ? 1.5 : 1;
  const dist = -t.z;
  const distMul = 1 + Math.max(0, dist - 9) / 12;
  const comboMul = state.streak >= 3 ? 2 : state.streak === 2 ? 1.5 : 1;
  const multiMul = throwBreaks; // bia thứ 2 trong cùng cú ném x2, thứ 3 x3...
  const superMul = isSuper ? 1.5 : 1;
  const add = Math.round((cfg.pts * ringMul * superMul * distMul * comboMul * multiMul) / 5) * 5;
  addScore(add);
  state.arcade.bestThrow = Math.max(state.arcade.bestThrow, throwBreaks);

  const p = t.g.position.clone();
  const hot = bull || t.kind === 'gold';
  pop('+' + add, p, hot ? '#ffd23f' : '#fff', hot ? 36 : 28);
  const up = (h) => p.clone().add(new THREE.Vector3(0, h, 0));
  if (bull) pop('BULLSEYE!', up(1.0), '#ff4b3e', 34);
  if (isSuper) pop(tr('superHit'), up(bull ? 1.5 : 1.0), '#ff7b54', 30);
  if (throwBreaks >= 2) {
    pop(throwBreaks === 2 ? 'DOUBLE!' : throwBreaks === 3 ? 'TRIPLE!' : 'x' + throwBreaks + '!', up(0.7), '#ff8a3d', 32);
  } else if (state.streak >= 2) {
    pop('COMBO x' + comboMul, up(0.6), '#ff8a3d', 22);
  }
  if (t.kind === 'gold') {
    state.arcade.time += GOLD_TIME_BONUS;
    state.arcade.bonusTime += GOLD_TIME_BONUS;
    pop('+' + GOLD_TIME_BONUS + 's', up(-0.6), '#4ade80', 30);
  }
  if (a && a.mode === 'fall') pop(tr('ricochet'), up(1.4), '#38bdf8', 24);

  SFX.shatter(state.streak + throwBreaks - 1, t.kind === 'gold' || isSuper || bull);
  shatter(t, lx, ly, power);
  removeTarget(t);
  if (a) a.v.multiplyScalar(isSuper ? 0.8 : 0.6);
  state.hitstop = Math.max(state.hitstop, isSuper || bull || t.kind === 'gold' || throwBreaks >= 2 ? 0.07 : 0.04);
  state.shake = Math.max(state.shake, isSuper ? 0.6 : 0.35);
  try { navigator.vibrate?.(isSuper ? [40, 30, 60] : 45); } catch (e) {}
  const hudEl = document.getElementById('hud');
  if (hudEl) {
    hudEl.classList.remove('bump');
    void hudEl.offsetWidth;
    hudEl.classList.add('bump');
  }
  updHUD();
}

/** Cập nhật bia, mảnh vỡ và đồng hồ. Trả về true khi hết giờ và cú ném cuối đã xong. */
export function updateArcade(dt) {
  const a = state.arcade;
  if (!a) return false;

  if (state.phase === 'play' && !a.over) {
    a.time = Math.max(0, a.time - dt);
    a.elapsed += dt;
    if (a.time <= 0) state.axesLeft = 0;
    const sec = Math.ceil(a.time);
    if (sec !== lastHudSec) {
      lastHudSec = sec;
      if (sec <= 5 && sec > 0) SFX.tick();
      updHUD();
    }

    const maxAlive = 1; // chỉ 1 bia trên sân mỗi lần
    // Chỉ đếm & sinh bia mới khi cú ném hiện tại đã xong hẳn (rìu không còn bay/lăn)
    const throwBusy = state.cur || state.thr || state.settle > 0;
    if (!throwBusy) spawnCd -= dt;
    if (a.time > 0 && targets.length < maxAlive && spawnCd <= 0 && !throwBusy) {
      spawnCd = spawnTarget() ? 0.6 : 0.2;
    }
  }

  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    t.t += dt;
    const grow = t.dying ? Math.max(0, 1 - t.dying / 0.3) : Math.min(1, t.t / 0.28);
    const s = grow < 1 ? grow * (1 + 0.25 * Math.sin(grow * Math.PI)) : 1;
    t.g.scale.setScalar(Math.max(0.01, s));
    if (t.amp) {
      t.g.position.x = t.baseX + Math.sin(t.t * t.spd + t.ph) * t.amp;
      t.g.position.y = t.baseY + Math.sin(t.t * 1.7 + t.ph) * 0.18;
    }
    // Rung bia khi bị ném thiếu lực
    if (t.shake > 0) {
      t.shake -= dt;
      const mag = Math.max(0, t.shake) * 0.25;
      t.face.position.set((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag, 0);
    } else if (t.face.position.x || t.face.position.y) {
      t.face.position.set(0, 0, 0);
    }
    if (t.kind === 'gold') {
      t.face.rotation.z += dt * 2.5;
      t.life -= dt;
      t.face.visible = t.life > 1.5 || Math.sin(t.t * 22) > -0.3;
      if (t.life <= 0 && !t.dying) t.dying = 0.0001;
    }
    if (t.dying) {
      t.dying += dt;
      if (t.dying >= 0.3) removeTarget(t);
    }
  }

  for (const s of shards) {
    s.v.y -= 12 * dt;
    s.m.position.addScaledVector(s.v, dt);
    if (s.m.position.y < s.floor) {
      s.m.position.y = s.floor;
      s.v.y = Math.abs(s.v.y) * 0.35;
      s.v.x *= 0.7;
      s.v.z *= 0.7;
      s.w.multiplyScalar(0.7);
    }
    s.m.rotation.x += s.w.x * dt;
    s.m.rotation.y += s.w.y * dt;
    s.m.rotation.z += s.w.z * dt;
    s.l -= dt;
    if (s.l < 0.3) s.m.scale.multiplyScalar(Math.max(0, 1 - dt * 7));
    if (s.l <= 0) disposeShard(s);
  }
  for (let i = shards.length - 1; i >= 0; i--) if (shards[i].l <= 0) shards.splice(i, 1);

  return state.phase === 'play' && !a.over && a.time <= 0 && !state.cur && !state.thr && state.settle <= 0;
}
