import { state, addScore } from './state.js';
import { tr } from './i18n.js';
import { SFX } from './audio.js';
import { scene, cam } from './scene.js';
import { makeToonMaterial } from './shaders.js';
import { ENV_COLLIDERS } from './assets.js';
import { pop, updHUD } from './hud.js';

// ================= CHẾ ĐỘ ARCADE: NÉM VỠ BIA =================
// Bia nhỏ xuất hiện ngẫu nhiên trên sân; rìu bay xuyên qua làm vỡ bia (có thể vỡ nhiều bia một cú).
// Hết giờ thì tổng kết. Bia vàng cộng thêm thời gian.

export const ARCADE_TIME = 60;
const GOLD_TIME_BONUS = 3;

const outlineMat = new THREE.MeshBasicMaterial({ color: 0x111827, side: THREE.BackSide });
const discGeo = new THREE.CylinderGeometry(1, 1, 1, 32);
const postGeo = new THREE.BoxGeometry(1, 1, 1);
const shardGeo = new THREE.BoxGeometry(0.13, 0.1, 0.045);
const shardOutlineGeo = new THREE.BoxGeometry(0.155, 0.125, 0.07);
const woodMat = makeToonMaterial(0x8b5a2b);
const white = makeToonMaterial(0xf8fafc);

// Loại bia: bán kính, điểm gốc, màu (viền ngoài / vòng giữa / tâm)
const KINDS = {
  normal: { r: 0.65, pts: 50, mats: [makeToonMaterial(0xdc2626), white, makeToonMaterial(0xdc2626)] },
  small: { r: 0.45, pts: 100, mats: [makeToonMaterial(0x2563eb), white, makeToonMaterial(0xfacc15)] },
  moving: { r: 0.6, pts: 80, mats: [makeToonMaterial(0x9333ea), white, makeToonMaterial(0xf472b6)] },
  gold: {
    r: 0.5,
    pts: 150,
    mats: [
      makeToonMaterial(0xfbbf24, 0x92400e),
      makeToonMaterial(0xfef3c7, 0x78350f),
      makeToonMaterial(0xf59e0b, 0xb45309)
    ]
  }
};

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
  const add = (geo, mat, rr, depth, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = Math.PI / 2;
    m.scale.set(rr, depth, rr);
    m.position.z = z;
    face.add(m);
    return m;
  };
  add(discGeo, outlineMat, cfg.r * 1.09, 0.13, 0);
  add(discGeo, cfg.mats[0], cfg.r, 0.09, 0);
  add(discGeo, cfg.mats[1], cfg.r * 0.68, 0.02, 0.05);
  add(discGeo, cfg.mats[2], cfg.r * 0.34, 0.02, 0.06);
  g.add(face);
  if (withPost) {
    const h = y - cfg.r * 0.6;
    const post = new THREE.Mesh(postGeo, woodMat);
    post.scale.set(0.08, h, 0.08);
    post.position.set(0, -h / 2 - cfg.r * 0.6, -0.08);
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

function pickKind() {
  const el = state.arcade.elapsed;
  const goldAlive = targets.some(t => t.kind === 'gold');
  const roll = Math.random();
  if (!goldAlive && roll < 0.1) return 'gold';
  if (roll < 0.1 + Math.min(0.35, 0.12 + el * 0.005)) return 'moving';
  if (roll < 0.55) return 'small';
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

function shatter(t) {
  const cfg = KINDS[t.kind];
  const p = t.g.position;
  const n = t.kind === 'gold' ? 16 : 12;
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(shardGeo, cfg.mats[i % 3]);
    m.add(new THREE.Mesh(shardOutlineGeo, outlineMat));
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.4;
    const rr = t.r * (0.3 + Math.random() * 0.6);
    m.position.set(p.x + Math.cos(ang) * rr, p.y + Math.sin(ang) * rr, p.z);
    m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    m.scale.setScalar(0.7 + t.r * 1.4);
    scene.add(m);
    const sp = 2.5 + Math.random() * 3;
    shards.push({
      m,
      v: new THREE.Vector3(Math.cos(ang) * sp, Math.sin(ang) * sp + 2.2, -1 - Math.random() * 2.5),
      w: new THREE.Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18),
      l: 1.1 + Math.random() * 0.5
    });
  }
}

function removeTarget(t) {
  scene.remove(t.g);
  const i = targets.indexOf(t);
  if (i >= 0) targets.splice(i, 1);
}

export function clearArcade() {
  for (const t of targets) scene.remove(t.g);
  targets.length = 0;
  for (const s of shards) scene.remove(s.m);
  shards.length = 0;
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
    y: t.kind === 'gold' ? t.baseY + Math.sin(tt * 2.4) * 0.12 : t.baseY,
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
    if (!best || f < best.f) best = { f, x, y, z: planeZ + 0.04, bull: d <= t.r * 0.34 };
  }
  return best;
}

const SLAB = 0.08; // nửa bề dày mặt bia theo trục Z

/**
 * Kiểm tra từng điểm va chạm thật của rìu (pts: x,y,z liên tiếp) với mặt bia.
 * Dùng thêm vị trí điểm ở bước trước (prev) để không bị "xuyên" qua bia mỏng khi rìu bay nhanh.
 * Bia bị chạm sẽ vỡ, rìu tiếp tục bay.
 */
export function arcadeHits(a, pts, prev, n) {
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (t.dying || t.g.scale.x < 0.6) continue;
    const c = t.g.position;
    const r2 = t.r * t.r;
    let hit = false;
    for (let k = 0; k < n && !hit; k++) {
      const x = pts[k * 3], y = pts[k * 3 + 1], z = pts[k * 3 + 2];
      if (Math.abs(z - c.z) <= SLAB) {
        hit = (x - c.x) ** 2 + (y - c.y) ** 2 <= r2;
      } else if (prev) {
        const pz = prev[k * 3 + 2];
        if ((pz - c.z) * (z - c.z) < 0) {
          const f = (pz - c.z) / (pz - z);
          const ix = prev[k * 3] + (x - prev[k * 3]) * f;
          const iy = prev[k * 3 + 1] + (y - prev[k * 3 + 1]) * f;
          hit = (ix - c.x) ** 2 + (iy - c.y) ** 2 <= r2;
        }
      }
    }
    if (hit) breakTarget(t, a);
  }
}

function breakTarget(t, a) {
  const cfg = KINDS[t.kind];
  if (throwBreaks === 0) state.streak++;
  throwBreaks++;
  state.arcade.broken++;
  const dist = -t.z;
  const distMul = 1 + Math.max(0, dist - 9) / 12;
  const comboMul = state.streak >= 3 ? 2 : state.streak === 2 ? 1.5 : 1;
  const multiMul = throwBreaks; // bia thứ 2 trong cùng cú ném x2, thứ 3 x3...
  const add = Math.round((cfg.pts * distMul * comboMul * multiMul) / 5) * 5;
  addScore(add);
  state.arcade.bestThrow = Math.max(state.arcade.bestThrow, throwBreaks);

  const p = t.g.position.clone();
  pop('+' + add, p, t.kind === 'gold' ? '#ffd23f' : '#fff', t.kind === 'gold' ? 36 : 28);
  if (throwBreaks >= 2) {
    pop(throwBreaks === 2 ? 'DOUBLE!' : throwBreaks === 3 ? 'TRIPLE!' : 'x' + throwBreaks + '!',
      p.clone().add(new THREE.Vector3(0, 0.7, 0)), '#ff8a3d', 32);
  } else if (state.streak >= 2) {
    pop('COMBO x' + comboMul, p.clone().add(new THREE.Vector3(0, 0.6, 0)), '#ff8a3d', 22);
  }
  if (t.kind === 'gold') {
    state.arcade.time += GOLD_TIME_BONUS;
    state.arcade.bonusTime += GOLD_TIME_BONUS;
    pop('+' + GOLD_TIME_BONUS + 's', p.clone().add(new THREE.Vector3(0, -0.6, 0)), '#4ade80', 30);
  }
  if (a && a.mode === 'fall') pop(tr('ricochet'), p.clone().add(new THREE.Vector3(0, 1.1, 0)), '#38bdf8', 24);

  SFX.shatter(state.streak + throwBreaks - 1, t.kind === 'gold');
  shatter(t);
  removeTarget(t);
  if (a) a.v.multiplyScalar(0.88);
  state.hitstop = Math.max(state.hitstop, t.kind === 'gold' || throwBreaks >= 2 ? 0.06 : 0.035);
  state.shake = Math.max(state.shake, 0.35);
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
    } else if (t.kind === 'gold') {
      t.g.position.y = t.baseY + Math.sin(t.t * 2.4) * 0.12;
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
    if (s.m.position.y < 0.05) {
      s.m.position.y = 0.05;
      s.v.y = Math.abs(s.v.y) * 0.3;
      s.v.x *= 0.6;
      s.v.z *= 0.6;
    }
    s.m.rotation.x += s.w.x * dt;
    s.m.rotation.y += s.w.y * dt;
    s.m.rotation.z += s.w.z * dt;
    s.l -= dt;
    if (s.l < 0.25) s.m.scale.multiplyScalar(Math.max(0, 1 - dt * 8));
    if (s.l <= 0) scene.remove(s.m);
  }
  for (let i = shards.length - 1; i >= 0; i--) if (shards[i].l <= 0) shards.splice(i, 1);

  return state.phase === 'play' && !a.over && a.time <= 0 && !state.cur && !state.thr && state.settle <= 0;
}
