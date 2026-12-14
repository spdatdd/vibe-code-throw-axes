import { state, addScore } from './state.js';
import { tr } from './i18n.js';
import { SFX } from './audio.js';
import { scene, cam } from './scene.js';
import { makeToonMaterial } from './shaders.js';
import { ENV_COLLIDERS } from './assets.js';
import { pop, updHUD } from './hud.js';

// ================= CHẾ ĐỘ ARCADE: NÉM VỠ BIA =================
// Bia gỗ xuất hiện ngẫu nhiên trên sân; rìu chạm là bia nứt toác từ điểm chạm, rìu bay xuyên qua.
// Hết giờ thì tổng kết. Bia vàng cộng thêm thời gian.

export const ARCADE_TIME = 60;
const GOLD_TIME_BONUS = 3;

const outlineMat = new THREE.MeshBasicMaterial({ color: 0x111827, side: THREE.BackSide });
const discGeo = new THREE.CylinderGeometry(1, 1, 1, 32);
const postGeo = new THREE.BoxGeometry(1, 1, 1);
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const standMat = makeToonMaterial(0x4a2c17);
const splinterMat = makeToonMaterial(0xc28f5c);

// Bia gỗ dày, mặt bia vẽ vòng tròn bằng canvas; mảnh vỡ cắt từ chính tấm bia nên texture khớp liền.
const TGT_DEPTH = 0.16;
export const SUPER_POWER = 0.85; // từ ngưỡng này: siêu lực, vỡ tung & điểm x1.5
const MIN_DIST = 16; // bia Arcade luôn xa hơn 16m
const MAX_DIST = 22;
const BULL_FRAC = 0.16; // hồng tâm: < 16% bán kính
const INNER_FRAC = 0.45; // vòng trong: < 45% bán kính

// Bảng màu mặt bia theo ảnh mẫu: viền gỗ, vòng nâu mảnh, gỗ, vòng đen, kem, đỏ, kem, hồng tâm đỏ
const WOOD_FACE = { wood: '#c98d55', rim: '#3a2414', black: '#1f1b18', cream: '#c9ad88', red: '#b3261e', bull: '#b3261e' };
const GOLD_FACE = { wood: '#e3a63c', rim: '#6b3d0c', black: '#8a520e', cream: '#f6dc8f', red: '#d9480f', bull: '#b3261e' };

// Loại bia: bán kính, điểm gốc, bảng màu mặt, màu gỗ cạnh
const KINDS = {
  normal: { r: 1.3, pts: 50, face: WOOD_FACE, side: 0xb57a45 },
  small: { r: 0.9, pts: 100, face: WOOD_FACE, side: 0xb57a45 },
  moving: { r: 1.2, pts: 80, face: WOOD_FACE, side: 0xb57a45 },
  gold: { r: 1.0, pts: 150, face: GOLD_FACE, side: 0xd9962f, emissive: 0x3a1d00 }
};

function makeFaceTexture(cfg) {
  const f = cfg.face;
  const size = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const c = size / 2;
  const ring = (rr, color) => {
    ctx.beginPath();
    ctx.arc(c, c, rr * c, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  ctx.fillStyle = f.wood;
  ctx.fillRect(0, 0, size, size);
  ring(0.955, f.rim);
  ring(0.93, f.wood);
  ring(0.72, f.black);
  ring(0.56, f.cream);
  ring(0.38, f.red);
  ring(0.22, f.cream);
  ring(0.11, f.bull);
  // Vân gỗ ngang chạy suốt mặt bia (phủ lên cả các vòng sơn)
  for (let y = 0; y < size; y += 3 + Math.random() * 5) {
    const dark = Math.random() < 0.65;
    ctx.fillStyle = dark
      ? `rgba(70,35,10,${0.06 + Math.random() * 0.1})`
      : `rgba(255,230,190,${0.04 + Math.random() * 0.06})`;
    ctx.fillRect(0, y, size, 1 + Math.random() * 1.6);
  }
  // Mép ngoài sẫm màu
  ctx.beginPath();
  ctx.arc(c, c, c - 3, 0, Math.PI * 2);
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(80,45,18,0.75)';
  ctx.stroke();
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

// Kỷ lục Arcade tách theo độ khó; mức Dễ giữ khoá cũ để không mất kỷ lục đã có
const bestKey = () => (state.difficulty === 'easy' ? 'axeArcadeBest3d' : 'axeArcadeBest3d_' + state.difficulty);

function readBest() {
  try {
    return +localStorage.getItem(bestKey()) || 0;
  } catch (e) {
    return 0;
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();

/** Thanh gỗ (kèm viền đen) nối từ điểm a tới điểm b. */
function beam(parent, ax, ay, az, bx, by, bz, thick) {
  const a = new THREE.Vector3(ax, ay, az);
  _dir.set(bx - ax, by - ay, bz - az);
  const len = _dir.length();
  const m = new THREE.Mesh(postGeo, standMat);
  m.scale.set(thick, len, thick);
  m.position.copy(a).addScaledVector(_dir, 0.5);
  m.quaternion.setFromUnitVectors(_up, _dir.normalize());
  const out = new THREE.Mesh(postGeo, outlineMat);
  out.scale.set(1.4, 1 + 0.04 / len, 1.4);
  m.add(out);
  parent.add(m);
}

/**
 * Giá đỡ theo ảnh mẫu: bia đặt thấp, hai chân trước ngắn choãi ra hai bên và một chân chống
 * phía sau, phần trên của chân khuất sau mặt bia. Tọa độ cục bộ theo tâm bia; mặt đất ở -y.
 */
function buildStand(r, y) {
  const st = new THREE.Group();
  const t = Math.max(0.055, r * 0.1);
  // Hai chân trước: chân hơi nhô ra trước, đầu trên chụm vào sau lưng bia
  beam(st, -r * 0.74, -y, 0.04, -r * 0.5, -r * 0.1, -0.12, t);
  beam(st, r * 0.74, -y, 0.04, r * 0.5, -r * 0.1, -0.12, t);
  // Chân chống phía sau
  beam(st, 0, -y, -0.3 - y * 0.35, 0, r * 0.1, -0.14, t);
  return st;
}

function buildTarget(kind, y) {
  const cfg = KINDS[kind];
  const g = new THREE.Group();
  const face = new THREE.Group();
  const outline = new THREE.Mesh(discGeo, outlineMat);
  outline.rotation.x = Math.PI / 2;
  outline.scale.set(cfg.r * 1.07, TGT_DEPTH + 0.04, cfg.r * 1.07);
  face.add(outline);
  face.add(new THREE.Mesh(targetDiscGeo(kind), cfg.mats));
  g.add(face);
  const stand = buildStand(cfg.r, y);
  g.add(stand);
  return { g, face, stand };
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
  const maxD = Math.min(MAX_DIST, 20 + el * 0.05); // bia xa: 16–20m, xa dần tới tối đa 22m
  const halfFov = THREE.MathUtils.degToRad(cam.fov * 0.5);
  for (let tries = 0; tries < 25; tries++) {
    const d = MIN_DIST + Math.random() * (maxD - MIN_DIST);
    const z = -d;
    // Bia gần nên giữ trong vùng giữa màn hình, tránh bị rìu đang cầm (bên phải) che
    const halfW = Math.min(d * Math.tan(halfFov) * cam.aspect * 0.6, d * 0.24, 3);
    const amp = kind === 'moving' ? Math.min(1.8, halfW * 0.6) : 0;
    const span = Math.max(0.3, halfW - amp);
    const x = -span + Math.random() * span * 1.55; // bên phải hẹp hơn vì rìu cầm tay che
    // Bia đặt thấp trên giá như ảnh mẫu: mép dưới bia cách đất ~0.35–0.8 bán kính
    const y = cfg.r * (1.35 + Math.random() * 0.45);
    if (targets.some(t => Math.hypot(t.baseX - x, t.baseY - y, t.z - z) < 1.6 + t.amp + amp)) continue;
    if (overlapsEnv(x, y, z, cfg.r + amp)) continue;
    const { g, face, stand } = buildTarget(kind, y);
    g.position.set(x, y, z);
    g.scale.setScalar(0.01);
    scene.add(g);
    targets.push({
      kind, g, face, stand, r: cfg.r, z,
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

const _q = new THREE.Quaternion();
const _sc = new THREE.Vector3();
const _p = new THREE.Vector3();
const _axis = new THREE.Vector3();

/** Giá đỡ gãy theo bia: mỗi chân gãy làm hai khúc, đổ xuống và văng ra (khúc trên văng mạnh hơn). */
function breakStand(t, power) {
  const powerF = 0.7 + power * 0.6;
  t.g.scale.setScalar(1);
  t.g.updateMatrixWorld(true);
  const c = t.g.position;
  for (const leg of t.stand.children) {
    leg.matrixWorld.decompose(_p, _q, _sc);
    _axis.set(0, 1, 0).applyQuaternion(_q);
    const len = _sc.y;
    const cut = 0.4 + Math.random() * 0.2; // vị trí gãy dọc theo chân
    const parts = [[0, cut], [cut, 1]];
    parts.forEach(([u0, u1], idx) => {
      const pl = (u1 - u0) * len;
      const m = new THREE.Mesh(postGeo, standMat);
      m.scale.set(_sc.x, pl, _sc.z);
      const out = new THREE.Mesh(postGeo, outlineMat);
      out.scale.set(1.4, 1 + 0.04 / pl, 1.4);
      m.add(out);
      m.quaternion.copy(_q);
      m.position.copy(_p).addScaledVector(_axis, ((u0 + u1) / 2 - 0.5) * len);
      scene.add(m);
      const upper = idx === 1;
      const ox = m.position.x - c.x;
      const kick = (upper ? 1.6 : 0.6) * powerF;
      shards.push({
        m,
        v: new THREE.Vector3(
          Math.sign(ox || Math.random() - 0.5) * (0.6 + Math.random()) * kick,
          (upper ? 1.5 + Math.random() * 1.5 : 0.4 + Math.random() * 0.6) * powerF,
          (-0.8 - Math.random() * 1.6) * kick
        ),
        w: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 9).multiplyScalar(upper ? 1 : 0.5),
        l: 1.8 + Math.random() * 0.5,
        floor: _sc.x * 0.5 + 0.02
      });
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
    localStorage.setItem(bestKey(), String(a.best));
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

/** Mặt phẳng Z xa nhất cần mô phỏng cho vệt ngắm (bia xa nhất đang có, hoặc tầm tối đa). */
export function arcadeAimFarZ() {
  let z = 0;
  for (const t of targets) if (!t.dying) z = Math.min(z, t.z);
  return (z || -MAX_DIST) - 0.5;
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
 * Rìu chạm bia là bia vỡ (không bị dội lại), rìu bay tiếp.
 */
export function arcadeHits(a, pts, prev, n) {
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (t.dying || t.g.scale.x < 0.6) continue;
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
    breakTarget(t, a, lx, ly, a.power ?? 1);
  }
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
  const distMul = 1 + Math.max(0, dist - MIN_DIST) / 12;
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
  breakStand(t, power);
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
