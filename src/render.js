import { $, AXE_TYPES, CAM_Y, DRAG, GRAV, ORIGIN, TR_R } from './constants.js';
import { state } from './state.js';
import { arcadeAimHit, BREAK_POWER, SUPER_POWER } from './arcade.js';

// Màu thanh lực; ở Arcade theo ngưỡng phá bia: xanh (chưa đủ) → vàng (vỡ) → đỏ (siêu lực)
function powColor(p) {
  if (state.gameMode === 'arcade') return p < BREAK_POWER ? '#38bdf8' : p < SUPER_POWER ? '#ffd23f' : '#e8452b';
  return p < 0.6 ? '#8fd14f' : p < 0.85 ? '#ffd23f' : '#e8452b';
}
import { tr } from './i18n.js';
import { R, scene, cam } from './scene.js';
import { makeAxe, T } from './assets.js';
import { canAim } from './hud.js';
import { aimVec, tipOf } from './aim.js';
import { getReplayState } from './replay.js';
import { createAimDotMaterial, createAimMarkerMaterial, createTrailMaterial } from './shaders.js';

// ================= HIỂN THỊ & TAY CẦM RÌU =================
const axePivot = new THREE.Group();
let ready = new THREE.Group();

const MAX_TRAIL = 64;
const trailPos = new Float32Array(MAX_TRAIL * 2 * 3);
const trailCol = new Float32Array(MAX_TRAIL * 2 * 3);
const trailUv = new Float32Array(MAX_TRAIL * 2 * 2);
const trailIdx = [];
for (let i = 0; i < MAX_TRAIL - 1; i++) {
  const a = i * 2;
  const b = a + 1;
  const c = a + 2;
  const d = a + 3;
  trailIdx.push(a, b, c, b, d, c);
}
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
trailGeo.setAttribute('uv', new THREE.BufferAttribute(trailUv, 2));
trailGeo.setIndex(trailIdx);
trailGeo.setDrawRange(0, 0);

const trail = new THREE.Mesh(trailGeo, createTrailMaterial());
trail.frustumCulled = false;
trail.visible = false;
scene.add(trail);

let trPts = [];
let trailTypeKey = null;
let trailStreak = null;
const _trIn = new THREE.Vector3();
const _trC1 = new THREE.Color();
const _trC2 = new THREE.Color();
const _trC3 = new THREE.Color();
const _trRainbow = new THREE.Color();

const TRAIL_PALETTES = {
  axe: [0xffffff, 0xffffff, 0xffffff],
  axe_double: [0xffffff, 0xffffff, 0xffffff],
  axe_tomahawk: [0xffffff, 0xffffff, 0xffffff]
};

const MAX_AIM_DOTS = 40;
const MAX_SIM_STEPS = 280;
const AIM_PREVIEW_RATIO = 0.80;
const aimDotPos = new Float32Array(MAX_AIM_DOTS * 4 * 3);
const aimDotMeta = new Float32Array(MAX_AIM_DOTS * 4 * 3);
const aimDotCorner = new Float32Array(MAX_AIM_DOTS * 4 * 2);
const aimDotIdx = [];
for (let i = 0; i < MAX_AIM_DOTS; i++) {
  const ci = i * 8;
  aimDotCorner[ci] = -1;     aimDotCorner[ci + 1] = -1;
  aimDotCorner[ci + 2] = 1;  aimDotCorner[ci + 3] = -1;
  aimDotCorner[ci + 4] = 1;  aimDotCorner[ci + 5] = 1;
  aimDotCorner[ci + 6] = -1; aimDotCorner[ci + 7] = 1;
  const v0 = i * 4;
  aimDotIdx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
}
const aimDotGeo = new THREE.BufferGeometry();
aimDotGeo.setAttribute('position', new THREE.BufferAttribute(aimDotPos, 3));
aimDotGeo.setAttribute('aMeta', new THREE.BufferAttribute(aimDotMeta, 3));
aimDotGeo.setAttribute('aCorner', new THREE.BufferAttribute(aimDotCorner, 2));
aimDotGeo.setIndex(aimDotIdx);
aimDotGeo.setDrawRange(0, 0);

const aimDotsMesh = new THREE.Mesh(aimDotGeo, createAimDotMaterial());
aimDotsMesh.frustumCulled = false;
aimDotsMesh.renderOrder = 4;
aimDotsMesh.visible = false;
scene.add(aimDotsMesh);

const aimMarkerMat = createAimMarkerMaterial();
const aimMarkerMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), aimMarkerMat);
aimMarkerMesh.frustumCulled = false;
aimMarkerMesh.renderOrder = 5;
aimMarkerMesh.visible = false;
scene.add(aimMarkerMesh);

const simX = new Float32Array(MAX_SIM_STEPS + 1);
const simY = new Float32Array(MAX_SIM_STEPS + 1);
const simZ = new Float32Array(MAX_SIM_STEPS + 1);
const simS = new Float32Array(MAX_SIM_STEPS + 1);
const dotTmpX = new Float32Array(MAX_AIM_DOTS);
const dotTmpY = new Float32Array(MAX_AIM_DOTS);
const dotTmpZ = new Float32Array(MAX_AIM_DOTS);
const dotTmpR = new Float32Array(MAX_AIM_DOTS);
const dotTmpA = new Float32Array(MAX_AIM_DOTS);
const dotTmpU = new Float32Array(MAX_AIM_DOTS);

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function hideAimDots() {
  if (aimDotsMesh.visible) {
    aimDotsMesh.visible = false;
    aimDotGeo.setDrawRange(0, 0);
  }
  aimMarkerMesh.visible = false;
}

function updateAimDots(a, effMass, cfg) {
  const arcade = state.gameMode === 'arcade';
  const hitZ = arcade ? -9 : T.position.z + state.targetFrontZ;
  const distToTarget = Math.max(4, ORIGIN.z - hitZ);
  const stopZ = ORIGIN.z - distToTarget * AIM_PREVIEW_RATIO;
  const targetCheckZ = hitZ + (cfg ? cfg.tipZ * 0.5 : 0.22);
  const groundY = 0.04;
  const h = 0.01;
  const dragK = 1 - (state.phys.drag / effMass) * h;

  const p = _aimPos.copy(ORIGIN);
  const v = _aimVel.copy(a.v);
  simX[0] = p.x;
  simY[0] = p.y;
  simZ[0] = p.z;
  simS[0] = 0;

  let simCount = 1;
  let landKind = null;
  let landX = 0, landY = 0, landZ = 0;
  let lastPx = p.x, lastPy = p.y, lastPz = p.z;

  for (let i = 0; i < MAX_SIM_STEPS; i++) {
    const px = p.x, py = p.y, pz = p.z;
    lastPx = px; lastPy = py; lastPz = pz;
    v.y -= state.phys.grav * h;
    v.multiplyScalar(dragK);
    p.addScaledVector(v, h);

    let nx = p.x, ny = p.y, nz = p.z;
    let done = false;
    let f = 1;
    let fGround = 2;
    let fStop = 2;
    if (ny <= groundY && py > groundY) {
      fGround = (py - groundY) / (py - ny);
      f = Math.min(f, fGround);
      done = true;
    }
    if (nz <= stopZ && pz > stopZ) {
      fStop = (pz - stopZ) / (pz - nz);
      f = Math.min(f, fStop);
      done = true;
    }
    if (arcade) {
      const ah = arcadeAimHit(px, py, pz, nx, ny, nz);
      if (ah && ah.f <= f) {
        f = ah.f;
        done = true;
        landKind = ah.bull ? 'bull' : 'target';
        landX = ah.x;
        landY = ah.y;
        landZ = ah.z;
        fGround = fStop = 2;
      }
    }
    if (done) {
      nx = px + (nx - px) * f;
      ny = py + (ny - py) * f;
      nz = pz + (nz - pz) * f;
      if (fGround <= fStop && fGround <= 1) {
        landKind = 'ground';
        landX = nx;
        landY = groundY + 0.01;
        landZ = nz;
      }
    }

    simX[simCount] = nx;
    simY[simCount] = ny;
    simZ[simCount] = nz;
    simS[simCount] = simS[simCount - 1] + Math.hypot(nx - px, ny - py, nz - pz);
    simCount++;
    if (done) break;
  }

  // Tiếp tục mô phỏng qua đoạn 80% để tìm vị trí rơi/chạm thực tế trên mặt bia hoặc mặt đất
  if (!landKind) {
    if (p.y <= groundY && lastPy > groundY) {
      const f = (lastPy - groundY) / (lastPy - p.y);
      landKind = 'ground';
      landX = lastPx + (p.x - lastPx) * f;
      landY = groundY + 0.01;
      landZ = lastPz + (p.z - lastPz) * f;
    } else {
      for (let i = 0; i < 380; i++) {
        const px = p.x, py = p.y, pz = p.z;
        v.y -= state.phys.grav * h;
        v.multiplyScalar(dragK);
        p.addScaledVector(v, h);

        if (arcade) {
          const ah = arcadeAimHit(px, py, pz, p.x, p.y, p.z);
          if (ah) {
            landKind = ah.bull ? 'bull' : 'target';
            landX = ah.x;
            landY = ah.y;
            landZ = ah.z;
            break;
          }
        } else if (pz > targetCheckZ && p.z <= targetCheckZ) {
          const f = (pz - targetCheckZ) / (pz - p.z);
          const hx = px + (p.x - px) * f;
          const hy = py + (p.y - py) * f;
          const dT = Math.hypot(hx - T.position.x, hy - T.position.y);
          if (dT <= TR_R) {
            landKind = dT <= 0.17 ? 'bull' : 'target';
            landX = hx;
            landY = hy;
            landZ = hitZ + 0.04;
            break;
          }
        }
        if (py > groundY && p.y <= groundY) {
          const f = (py - groundY) / (py - p.y);
          landKind = 'ground';
          landX = px + (p.x - px) * f;
          landY = groundY + 0.01;
          landZ = pz + (p.z - pz) * f;
          break;
        }
      }
    }
  }

  const totalS = simS[simCount - 1];
  if (simCount < 2 || totalS < 0.2) {
    hideAimDots();
    return;
  }

  const stepLen = Math.max(0.75, distToTarget * 0.058);
  const phase = (state.time * 2.0) % 1;
  let segIdx = 0;
  let dotCount = 0;

  for (let i = 0; i < MAX_AIM_DOTS; i++) {
    const s = (i + phase) * stepLen;
    if (s >= totalS) break;
    while (segIdx < simCount - 2 && simS[segIdx + 1] < s) segIdx++;
    const s0 = simS[segIdx];
    const s1 = simS[segIdx + 1];
    const frac = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
    const x = simX[segIdx] + (simX[segIdx + 1] - simX[segIdx]) * frac;
    const y = simY[segIdx] + (simY[segIdx + 1] - simY[segIdx]) * frac;
    const z = simZ[segIdx] + (simZ[segIdx + 1] - simZ[segIdx]) * frac;

    const u = s / totalS;
    const fadeIn = smoothstep(0.35 * stepLen, 1.35 * stepLen, s);
    const fadeOut = 1 - smoothstep(0.45, 1.0, u);
    const alpha = fadeIn * fadeOut * 0.96;
    if (alpha < 0.02) continue;

    const camDist = Math.hypot(x - cam.position.x, y - cam.position.y, z - cam.position.z);
    const radius = (0.022 + camDist * 0.0032) * (0.72 + 0.28 * fadeIn) * (1 - 0.35 * u * u);

    dotTmpX[dotCount] = x;
    dotTmpY[dotCount] = y;
    dotTmpZ[dotCount] = z;
    dotTmpR[dotCount] = radius;
    dotTmpA[dotCount] = alpha;
    dotTmpU[dotCount] = u;
    dotCount++;
  }

  if (dotCount === 0) {
    hideAimDots();
    return;
  }

  // Ghi từ xa về gần để alpha blending của các chấm trong suốt luôn chuẩn xác
  for (let d = 0; d < dotCount; d++) {
    const src = dotCount - 1 - d;
    const x = dotTmpX[src], y = dotTmpY[src], z = dotTmpZ[src];
    const r = dotTmpR[src], al = dotTmpA[src], u = dotTmpU[src];
    const base = d * 12;
    for (let k = 0; k < 4; k++) {
      const o = base + k * 3;
      aimDotPos[o] = x;
      aimDotPos[o + 1] = y;
      aimDotPos[o + 2] = z;
      aimDotMeta[o] = r;
      aimDotMeta[o + 1] = al;
      aimDotMeta[o + 2] = u;
    }
  }

  aimDotGeo.attributes.position.needsUpdate = true;
  aimDotGeo.attributes.aMeta.needsUpdate = true;
  aimDotGeo.setDrawRange(0, dotCount * 6);
  aimDotsMesh.visible = true;

  // Cập nhật vòng tâm 3D tại điểm rơi/chạm dự đoán
  if (landKind === 'target' || landKind === 'bull') {
    aimMarkerMesh.position.set(landX, landY, landZ);
    aimMarkerMesh.rotation.set(0, 0, 0);
    aimMarkerMesh.scale.setScalar(landKind === 'bull' ? 0.23 : 0.26);
    aimMarkerMat.uniforms.uColor.value.setHex(landKind === 'bull' ? 0xffd23f : 0x4ade80);
    aimMarkerMat.uniforms.uTime.value = state.time;
    aimMarkerMesh.visible = true;
  } else if (landKind === 'ground') {
    aimMarkerMesh.position.set(landX, landY, landZ);
    aimMarkerMesh.rotation.set(-Math.PI / 2, 0, 0);
    const camDist = Math.hypot(landX - cam.position.x, landY - cam.position.y, landZ - cam.position.z);
    aimMarkerMesh.scale.setScalar(Math.min(0.68, 0.24 + camDist * 0.013));
    aimMarkerMat.uniforms.uColor.value.setHex(0xff6b4a);
    aimMarkerMat.uniforms.uTime.value = state.time;
    aimMarkerMesh.visible = true;
  } else {
    aimMarkerMesh.visible = false;
  }
}

const pow = $('pow');
const pi = pow.firstElementChild;
const elv = $('elv');
const ei = elv.firstElementChild;
const spinInfo = $('spinInfo');

function predictTurns(a, cfg) {
  const effMass = cfg.mass * state.phys.inertia;
  const hitZ = state.tg.z + state.targetFrontZ + cfg.tipZ;
  const p = ORIGIN.clone();
  const v = a.v.clone();
  let sp = -(4.0 + a.p * 13.5) * (0.85 + a.pit * 0.55) / Math.pow(effMass, 0.35);
  let th = 0.9;
  const h = 0.02;
  for (let i = 0; i < 160 && p.z > hitZ && p.y > 0; i++) {
    v.y -= state.phys.grav * h;
    v.multiplyScalar(1 - (state.phys.drag / effMass) * h);
    p.addScaledVector(v, h);
    sp -= (state.phys.grav * 0.35 * Math.cos(th) + Math.max(0, -v.y) * 0.12) * h / effMass;
    th += sp * h;
  }
  return {
    turns: Math.abs(th - 0.9) / (Math.PI * 2),
    reached: p.z <= hitZ && p.y > 0.3
  };
}

export function buildHandModels() {
  const xScale = Math.min(1, Math.max(0.32, cam.aspect * 0.72));
  const zPull = (1 - Math.min(1, cam.aspect)) * 0.16;
  axePivot.position.set(0.24 * xScale, -0.22, -0.52 - zPull);
  axePivot.rotation.set(1.05, -0.15, 0);
  cam.add(axePivot);
  refreshReadyAxe();
}

export function refreshReadyAxe() {
  if (ready.parent) ready.parent.remove(ready);
  const cfg = AXE_TYPES[state.axeIdx];
  ready = makeAxe(cfg.key);
  ready.scale.setScalar(cfg.gripScale);
  axePivot.add(ready);
}

export function setReadyVisible(v) {
  ready.visible = v;
}

export function clearTrail() {
  trPts = [];
  trailTypeKey = null;
  trailStreak = null;
  trail.visible = false;
  trailGeo.setDrawRange(0, 0);
}

export function setTrailPoints(pts, typeKey = null, streak = null) {
  trPts = pts;
  trailTypeKey = typeKey;
  trailStreak = streak;
  if (trPts.length < 2) {
    trail.visible = false;
    trailGeo.setDrawRange(0, 0);
  }
}

export function pushTrailPoint(outPt, inPt = outPt) {
  trailTypeKey = null;
  trailStreak = null;
  trPts.push({ out: outPt.clone(), in: inPt.clone() });
  if (trPts.length > MAX_TRAIL) trPts.shift();
}

export function shiftTrailPoint() {
  if (!trPts.length) return;
  trPts.shift();
  if (trPts.length < 2) {
    trail.visible = false;
    trailGeo.setDrawRange(0, 0);
  }
}

function updateTrailMesh() {
  const n = trPts.length;
  if (n < 2) {
    trail.visible = false;
    trailGeo.setDrawRange(0, 0);
    return;
  }

  const activeKey = trailTypeKey || (AXE_TYPES[state.axeIdx] || AXE_TYPES[0]).key;
  const cfg = AXE_TYPES.find(x => x.key === activeKey) || AXE_TYPES[0];
  const streak = trailStreak !== null ? trailStreak : state.streak;
  const pal = TRAIL_PALETTES[cfg.key] || TRAIL_PALETTES.axe;

  _trC1.setHex(pal[0]);
  _trC2.setHex(pal[1]);
  _trC3.setHex(pal[2]);

  const widthBoost = 1 + Math.min(streak, 4) * 0.14;
  for (let i = 0; i < n; i++) {
    const sp = trPts[i];
    const pOut = sp.out;
    const u = i / (n - 1);
    const taper = Math.pow(u, 0.55) * widthBoost;
    _trIn.lerpVectors(pOut, sp.in, taper);

    const vi = i * 2;
    const pi = vi * 3;
    trailPos[pi] = _trIn.x;
    trailPos[pi + 1] = _trIn.y;
    trailPos[pi + 2] = _trIn.z;
    trailPos[pi + 3] = pOut.x;
    trailPos[pi + 4] = pOut.y;
    trailPos[pi + 5] = pOut.z;

    const ui = vi * 2;
    trailUv[ui] = u;
    trailUv[ui + 1] = 0;
    trailUv[ui + 2] = u;
    trailUv[ui + 3] = 1;

    const r = 1, g = 1, b = 1;

    trailCol[pi] = r;
    trailCol[pi + 1] = g;
    trailCol[pi + 2] = b;
    trailCol[pi + 3] = r;
    trailCol[pi + 4] = g;
    trailCol[pi + 5] = b;
  }

  trailGeo.attributes.position.needsUpdate = true;
  trailGeo.attributes.color.needsUpdate = true;
  trailGeo.attributes.uv.needsUpdate = true;
  trailGeo.setDrawRange(0, (n - 1) * 6);
  trail.visible = true;
}

const _pmFwd = new THREE.Vector3();
const _pmRgt = new THREE.Vector3();
const _pmEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _aimPos = new THREE.Vector3();
const _aimVel = new THREE.Vector3();

function animHand() {
  const k = 1 - Math.exp(-state.fdt * 14);
  if (Math.abs(60 - cam.fov) > 0.001) {
    cam.fov += (60 - cam.fov) * (1 - Math.exp(-state.fdt * 6));
    cam.updateProjectionMatrix();
  }
  const xScale = Math.min(1, Math.max(0.32, cam.aspect * 0.72));
  const zPull = (1 - Math.min(1, cam.aspect)) * 0.16;

  if (state.thr) {
    const t = state.thr.t;
    let px = 0.15, py = -0.22, pz = -0.52, rx = 1.05;
    const ry = -0.15;
    if (t < 0.5) {
      const u = t / 0.5, e = u * u * (3 - 2 * u);
      px = 0.15 + 0.22 * e; py = -0.22 + 0.18 * e; pz = -0.52 + 0.24 * e * xScale; rx = 1.05 + 0.75 * e; state.camDip = 0.06 * e;
    } else if (t < 0.85) {
      const u = (t - 0.5) / 0.35, e = u * u;
      px = 0.37 - 0.22 * e; py = -0.04 - 0.34 * e; pz = (-0.52 + 0.24 * xScale) - (0.18 + 0.24 * xScale) * e; rx = 1.80 - 1.55 * e; state.camDip = 0.06 - 0.20 * e;
    } else if (t < 1.85) {
      const u = (t - 0.85) / 1.0, e = 1 - Math.pow(1 - u, 2);
      px = 0.15; py = -0.38; pz = -0.70; rx = 0.25; state.camDip = -0.14 * (1 - 0.3 * e);
    } else {
      const u = Math.min(1, (t - 1.85) / 1.15), e = u * u * (3 - 2 * u);
      px = 0.15; py = -0.38 + 0.16 * e; pz = -0.70 + 0.18 * e; rx = 0.25 + 0.80 * e; state.camDip = -0.098 * (1 - e);
    }
    px *= xScale;
    pz -= zPull;
    const s = Math.min(1, state.fdt * 20);
    axePivot.position.x += (px - axePivot.position.x) * s;
    axePivot.position.y += (py - axePivot.position.y) * s;
    axePivot.position.z += (pz - axePivot.position.z) * s;
    axePivot.rotation.set(rx, ry, 0);
  } else {
    state.camDip += (0 - state.camDip) * k;
    let px = 0.24 * xScale, py = -0.22 + Math.sin(state.time * 2) * 0.008, pz = -0.52 - zPull, rx = 1.05, ry = -0.15;
    if (state.wp >= 0) {
      px = (0.24 + 0.12 * state.wp) * xScale;
      py = -0.22 + 0.16 * state.wp;
      pz = -0.52 - zPull + 0.18 * state.wp * xScale;
      rx = 1.05 + 0.55 * state.wp;
      ry = -0.15 - state.wy * 0.35;
    }
    axePivot.position.x += (px - axePivot.position.x) * k;
    axePivot.position.y += (py - axePivot.position.y) * k;
    axePivot.position.z += (pz - axePivot.position.z) * k;
    axePivot.rotation.set(rx, ry, 0);
  }
}

export function render() {
  if (state.photoMode) {
    const spd = 8 * state.fdt;
    _pmEuler.set(state.pmCam.pit, state.pmCam.yaw, 0, 'YXZ');
    _pmFwd.set(0, 0, -1).applyEuler(_pmEuler);
    _pmEuler.set(0, state.pmCam.yaw, 0, 'YXZ');
    _pmRgt.set(1, 0, 0).applyEuler(_pmEuler);
    const moveFwd = (state.keys['w'] || state.keys['arrowup'] ? 1 : 0) - (state.keys['s'] || state.keys['arrowdown'] ? 1 : 0) + state.pmJoy.y;
    const moveRgt = (state.keys['d'] || state.keys['arrowright'] ? 1 : 0) - (state.keys['a'] || state.keys['arrowleft'] ? 1 : 0) + state.pmJoy.x;
    if (moveFwd) state.pmCam.pos.addScaledVector(_pmFwd, moveFwd * spd);
    if (moveRgt) state.pmCam.pos.addScaledVector(_pmRgt, moveRgt * spd);
    if (state.keys['e']) state.pmCam.pos.y += spd;
    if (state.keys['q']) state.pmCam.pos.y -= spd;
    state.pmCam.pos.y = Math.max(0.55, state.pmCam.pos.y);
    cam.position.copy(state.pmCam.pos);
    cam.rotation.set(state.pmCam.pit, state.pmCam.yaw, 0, 'YXZ');
    axePivot.visible = false;
    pow.style.display = elv.style.display = spinInfo.style.display = 'none';
    hideAimDots();
    const distEl = $('hudDist');
  if (distEl) {
    const distTxt = Math.hypot(T.position.x, T.position.z + state.targetFrontZ).toFixed(1) + 'm';
    if (distEl.textContent !== distTxt) distEl.textContent = distTxt;
  }

  updateTrailMesh();
  R.render(scene, cam);
    return;
  }

  axePivot.visible = true;
  let on = false;
  state.wp = -1;
  ready.visible = canAim() || (!!state.thr && (!state.thr.launched || (state.thr.t >= 2.1 && !state.cur && state.axesLeft > 0)));
  cam.rotation.set((state.thr ? state.thr.cp : 0) + state.camDip, state.thr ? state.thr.cy : 0, 0, 'YXZ');

  if (state.aim) {
    on = true;
    const cfg = AXE_TYPES[state.axeIdx] || AXE_TYPES[0];
    const effMass = cfg.mass * state.phys.inertia;
    const a = aimVec(state.aim.dx, state.aim.dy, state.aim.hold, effMass);
    cam.rotation.set(0, -a.yaw * 0.5, 0, 'YXZ');
    updateAimDots(a, effMass, cfg);
    pi.style.height = a.p * 100 + '%';
    pi.style.background = powColor(a.p);
    ei.style.height = a.el * 100 + '%';
    state.wp = a.p;
    state.wy = a.yaw;
    if (state.devMode) {
      const pr = predictTurns(a, cfg);
      spinInfo.style.display = 'block';
      spinInfo.style.color = pr.reached ? '#8fd14f' : '#ffb36b';
      spinInfo.textContent = '🔄 ~' + pr.turns.toFixed(2) + tr('turnsUnit');
    } else {
      spinInfo.style.display = 'none';
    }
  } else {
    hideAimDots();
    if (state.autoThrow) {
      on = true;
      if (state.thr) {
        const cfg = AXE_TYPES[state.axeIdx] || AXE_TYPES[0];
        const a = aimVec(state.thr.dx, state.thr.dy, state.thr.hold, cfg.mass * state.phys.inertia);
        pi.style.height = a.p * 100 + '%';
        pi.style.background = powColor(a.p);
        ei.style.height = a.el * 100 + '%';
        if (state.devMode) {
          const pr = predictTurns(a, cfg);
          spinInfo.style.display = 'block';
          spinInfo.style.color = pr.reached ? '#8fd14f' : '#ffb36b';
          spinInfo.textContent = '🔄 ~' + pr.turns.toFixed(2) + tr('turnsUnit');
        }
      }
    }
    if (!state.devMode) {
      spinInfo.style.display = 'none';
    } else if (state.cur && state.cur.mode === 'fly') {
      spinInfo.style.display = 'block';
      spinInfo.style.color = '#ffffff';
      spinInfo.textContent = '🔄 ' + (Math.abs(state.cur.th - 0.9) / (Math.PI * 2)).toFixed(2) + tr('turnsUnit');
    } else if ((!state.autoThrow || !state.thr) && state.lastSpin && state.phase === 'play') {
      spinInfo.style.display = 'block';
      spinInfo.style.color = '#ffd36b';
      spinInfo.textContent = '🔄 ' + state.lastSpin + tr('turnsUnit');
    } else if (!state.autoThrow || !state.thr) {
      spinInfo.style.display = 'none';
    }
  }

  pow.style.display = elv.style.display = state.phase === 'play' ? 'block' : 'none';
  const { lastRec, repIdx } = getReplayState();

  const clampFollowCamAgainstTarget = (pos, tip, mode = 'fly') => {
    const frontSafeZ = T.position.z + state.targetFrontZ + 0.55;
    const backSafeZ = T.position.z - 0.5;
    if (mode === 'bounce' || mode === 'stick') {
      pos.z = Math.max(pos.z, frontSafeZ);
      return;
    }
    if (pos.z < frontSafeZ && pos.z > backSafeZ) {
      const dx = pos.x - T.position.x;
      const dy = pos.y - T.position.y;
      const r = Math.hypot(dx, dy);
      const minR = TR_R + 0.55;
      if (r < minR) {
        if (tip.z >= T.position.z - 0.25) {
          pos.z = frontSafeZ;
        } else if (r > 0.001) {
          pos.x = T.position.x + (dx / r) * minR;
          pos.y = Math.max(0.45, T.position.y + (dy / r) * minR);
        } else {
          pos.x = T.position.x + minR;
        }
      }
    }
  };

  if (repIdx >= 0 && lastRec) {
    const f = lastRec.frames[repIdx];
    if (state.followCam) {
      const tip = f.tip || f.p;
      const prevF = lastRec.frames[Math.max(0, repIdx - 1)];
      const nextF = lastRec.frames[Math.min(lastRec.frames.length - 1, repIdx + 1)];
      const dir = nextF.p.clone().sub(prevF.p);
      if (dir.lengthSq() > 1e-4) dir.normalize();
      else dir.set(0, 0, -1);
      const dst = tip.clone().addScaledVector(dir, -1.45).add(new THREE.Vector3(0.38, 0.36, 0));
      dst.y = Math.max(0.45, dst.y);
      clampFollowCamAgainstTarget(dst, tip, f.mode);
      cam.position.copy(dst);
      cam.lookAt(tip);
    } else {
      cam.position.set(0, CAM_Y, 0);
      cam.lookAt(0, CAM_Y, -15);
    }
    axePivot.visible = false;
    pow.style.display = elv.style.display = spinInfo.style.display = 'none';
  } else if (state.followCam && (state.cur || state.settle > 0)) {
    const k = 1 - Math.exp(-state.fdt * 10);
    if (state.cur) {
      const tip = tipOf(state.cur);
      const dir = state.cur.v.lengthSq() > 0.01 ? state.cur.v.clone().normalize() : new THREE.Vector3(0, 0, -1);
      if (state.cur.mode === 'bounce' && dir.z > 0) dir.z = -Math.abs(dir.z);
      const dst = tip.clone().addScaledVector(dir, -1.45).add(new THREE.Vector3(0.38, 0.36, 0));
      dst.y = Math.max(0.45, dst.y);
      clampFollowCamAgainstTarget(dst, tip, state.cur.mode);
      state.followPos.lerp(dst, k);
      clampFollowCamAgainstTarget(state.followPos, tip, state.cur.mode);
      state.followLook.lerp(tip, Math.min(1, state.fdt * 18));
    }
    cam.position.set(
      state.followPos.x + (Math.random() - 0.5) * state.shake * 0.08,
      state.followPos.y + (Math.random() - 0.5) * state.shake * 0.08,
      state.followPos.z
    );
    cam.lookAt(state.followLook);
    axePivot.visible = false;
  } else {
    cam.position.set(
      (Math.random() - 0.5) * state.shake * 0.1,
      CAM_Y + (Math.random() - 0.5) * state.shake * 0.1,
      0
    );
    animHand();
  }

  const distEl = $('hudDist');
  if (distEl) {
    const distTxt = Math.hypot(T.position.x, T.position.z + state.targetFrontZ).toFixed(1) + 'm';
    if (distEl.textContent !== distTxt) distEl.textContent = distTxt;
  }

  updateTrailMesh();
  R.render(scene, cam);
}
