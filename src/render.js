import { $, AXE_TYPES, CAM_Y, DRAG, GRAV, ORIGIN, TR_R } from './constants.js';
import { state } from './state.js';
import { arcadeAimFarZ, arcadeAimHit } from './arcade.js';

// Màu thanh lực: xanh → vàng → đỏ (từ 85%: siêu lực trong Arcade)
function powColor(p) {
  return p < 0.6 ? '#8fd14f' : p < 0.85 ? '#ffd23f' : '#e8452b';
}
import { tr } from './i18n.js';
import { R, scene, cam } from './scene.js';
import { getAxeShape, makeAxe, T, TR } from './assets.js';
import { canAim } from './hud.js';
import { FLIGHT_H, aimVec, flightStep, launchSpin, tipOf } from './aim.js';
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
const MAX_SIM_STEPS = 1200; // ~6.7 giây bay ở FLIGHT_H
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

const _aimFlight = { p: new THREE.Vector3(), v: new THREE.Vector3(), th: 0, sp: 0, roll: 0, rollSp: 0 };
const MAX_SHAPE_PTS = 32;
let _aimPts = new Float32Array(MAX_SHAPE_PTS * 3);
let _aimPrev = new Float32Array(MAX_SHAPE_PTS * 3);

/** Đặt các điểm hình rìu vào không gian thế giới, cùng phép biến đổi với stepAxe. Trả về y thấp nhất. */
function aimShapePts(s, shape, out) {
  const cTh = Math.cos(s.th), sTh = Math.sin(s.th);
  const cRl = Math.cos(s.roll), sRl = Math.sin(s.roll);
  const psi = Math.atan2(-s.v.x, -s.v.z);
  const cPsi = Math.cos(psi), sPsi = Math.sin(psi);
  let minY = s.p.y;
  for (let i = 0; i < shape.length; i++) {
    const pt = shape[i];
    const y1 = pt.y * cTh - pt.z * sTh;
    const z1 = pt.y * sTh + pt.z * cTh;
    const x2 = pt.x * cRl - y1 * sRl;
    const y2 = pt.x * sRl + y1 * cRl;
    const wy = s.p.y + y2;
    out[i * 3] = s.p.x + x2 * cPsi + z1 * sPsi;
    out[i * 3 + 1] = wy;
    out[i * 3 + 2] = s.p.z - x2 * sPsi + z1 * cPsi;
    if (wy < minY) minY = wy;
  }
  return minY;
}

/** Điểm (lx, ly) trên mặt bia có trúng cây rìu đang cắm sẵn không (rìu mới sẽ bị dội ra). */
function hitsStuckAxe(lx, ly) {
  for (const o of state.stuck) if (Math.hypot(o.lx - lx, o.ly - ly) < 0.18) return true;
  return false;
}

/** Góc lưỡi rìu khi chạm bia có đủ để cắm vào không (giống điều kiện okAng trong stepAxe). */
function aimStickAngle(typeKey, th) {
  if (typeKey === 'axe_double') return Math.abs(Math.sin(th)) > 0.12 || Math.cos(th) > -0.25;
  if (typeKey === 'axe_tomahawk') return Math.cos(th + 0.35) > -0.40;
  return Math.cos(th) > -0.60;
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
  const hitZ = arcade ? arcadeAimFarZ() : T.position.z + state.targetFrontZ;
  const distToTarget = Math.max(4, ORIGIN.z - hitZ);
  // Chấm chỉ vẽ tới 80% quãng đường (Arcade: tới bia xa nhất); vẫn mô phỏng tiếp để tìm điểm chạm
  const stopZ = arcade ? hitZ : ORIGIN.z - distToTarget * AIM_PREVIEW_RATIO;
  const groundY = 0.05; // giống ngưỡng chạm đất trong stepAxe
  const typeKey = cfg ? cfg.key : 'axe';
  const shape = getAxeShape(typeKey);
  const nPts = Math.min(shape.length, MAX_SHAPE_PTS);
  const grav = state.phys.grav;
  const drag = state.phys.drag;
  const cR = Math.cos(TR.rotation.z), sR = Math.sin(TR.rotation.z);

  // Mô phỏng giống hệt rìu thật: cùng bước FLIGHT_H, cùng xoay/nghiêng, va chạm theo từng điểm hình rìu
  const s = _aimFlight;
  s.p.copy(ORIGIN);
  s.v.copy(a.v);
  s.th = 0.9;
  s.sp = launchSpin(a, effMass);
  s.roll = -a.yaw * 0.18;
  s.rollSp = (-a.yaw * 0.35) / effMass;
  simX[0] = s.p.x;
  simY[0] = s.p.y;
  simZ[0] = s.p.z;
  simS[0] = 0;

  let simCount = 1;
  let recording = true;
  let landKind = null;
  let landX = 0, landY = 0, landZ = 0;
  let minY = aimShapePts(s, shape, _aimPts);

  for (let i = 0; i < MAX_SIM_STEPS && !landKind; i++) {
    const px = s.p.x, py = s.p.y, pz = s.p.z;
    const prevMinY = minY;
    const tmp = _aimPrev; _aimPrev = _aimPts; _aimPts = tmp;
    flightStep(s, FLIGHT_H, grav, drag, effMass);
    s.roll += s.rollSp * FLIGHT_H * 0.25;
    minY = aimShapePts(s, shape, _aimPts);

    // f: vị trí trên bước này (0..1) nơi rìu chạm bia hoặc đất
    let f = 2;
    if (arcade) {
      // Arcade: bất kỳ điểm nào của rìu quét qua mặt bia đều làm bia vỡ
      let best = null;
      for (let k = 0; k < nPts; k++) {
        const o = k * 3;
        const ah = arcadeAimHit(_aimPrev[o], _aimPrev[o + 1], _aimPrev[o + 2], _aimPts[o], _aimPts[o + 1], _aimPts[o + 2]);
        if (ah && (!best || ah.f < best.f)) best = ah;
      }
      if (best) {
        f = best.f;
        landKind = best.bull ? 'bull' : 'target';
        landX = best.x; landY = best.y; landZ = best.z;
      }
    } else {
      // Classic: như stepAxe — lấy trung bình các điểm lưỡi cắm sâu nhất, chiếu ngược về mặt bia
      let minBladeZ = Infinity, body = false;
      for (let k = 0; k < nPts; k++) {
        const o = k * 3;
        const wz = _aimPts[o + 2];
        if (wz > hitZ || wz < hitZ - 0.45) continue;
        if (Math.hypot(_aimPts[o] - T.position.x, _aimPts[o + 1] - T.position.y) > TR_R) continue;
        if (shape[k].blade) { if (wz < minBladeZ) minBladeZ = wz; } else body = true;
      }
      if (minBladeZ < Infinity || body) {
        f = 1;
        let hx = 0, hy = 0, hz = 0;
        if (minBladeZ < Infinity) {
          let cnt = 0;
          for (let k = 0; k < nPts; k++) {
            const o = k * 3;
            const wz = _aimPts[o + 2];
            if (!shape[k].blade || wz > hitZ || wz > minBladeZ + 0.025) continue;
            if (Math.hypot(_aimPts[o] - T.position.x, _aimPts[o + 1] - T.position.y) > TR_R) continue;
            hx += _aimPts[o]; hy += _aimPts[o + 1]; hz += _aimPts[o + 2]; cnt++;
          }
          hx /= cnt; hy /= cnt; hz /= cnt;
          if (s.v.z < -0.1 && hz < hitZ) {
            const tBack = (hitZ - hz) / s.v.z;
            hx += s.v.x * tBack;
            hy += s.v.y * tBack;
          }
        } else {
          hx = s.p.x; hy = s.p.y;
        }
        // Toạ độ trên mặt bia (bia có thể xoay), giống stepAxe
        const lx = (hx - T.position.x) * cR + (hy - T.position.y) * sR;
        const ly = -(hx - T.position.x) * sR + (hy - T.position.y) * cR;
        if (minBladeZ < Infinity && aimStickAngle(typeKey, s.th) && !hitsStuckAxe(lx, ly)) {
          const dT = Math.hypot(hx - T.position.x, hy - T.position.y);
          landKind = dT <= 0.17 ? 'bull' : 'target';
        } else {
          landKind = 'bounce'; // cán chạm bia, sai góc, hoặc trúng rìu đang cắm: rìu bị dội ra
        }
        landX = T.position.x + lx * cR - ly * sR;
        landY = T.position.y + lx * sR + ly * cR;
        landZ = hitZ + 0.04;
      }
    }
    // Chạm đất: bất kỳ điểm nào của rìu (lưỡi, cán, đuôi cán) xuống tới mặt đất
    if (!landKind && prevMinY >= groundY && minY < groundY) {
      f = (prevMinY - groundY) / (prevMinY - minY);
      landKind = 'ground';
      let lowK = 0;
      for (let k = 1; k < nPts; k++) if (_aimPts[k * 3 + 1] < _aimPts[lowK * 3 + 1]) lowK = k;
      landX = _aimPts[lowK * 3];
      landY = groundY + 0.01;
      landZ = _aimPts[lowK * 3 + 2];
    }

    if (recording) {
      if (pz > stopZ && s.p.z <= stopZ) f = Math.min(f, (pz - stopZ) / (pz - s.p.z));
      const k = Math.min(1, f);
      const nx = px + (s.p.x - px) * k;
      const ny = py + (s.p.y - py) * k;
      const nz = pz + (s.p.z - pz) * k;
      simX[simCount] = nx;
      simY[simCount] = ny;
      simZ[simCount] = nz;
      simS[simCount] = simS[simCount - 1] + Math.hypot(nx - px, ny - py, nz - pz);
      simCount++;
      if (f <= 1) recording = false;
    }
  }

  const totalS = simS[simCount - 1];
  if (simCount < 2 || totalS < 0.2) {
    hideAimDots();
    return;
  }

  const stepLen = Math.max(0.75, distToTarget * 0.058);
  const phase = (state.time * 1.2) % 1;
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
    const fadeOut = 1 - smoothstep(0.6, 1.0, u);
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

  // Màu chấm báo trước kết quả: xanh trúng, vàng hồng tâm (Arcade), đỏ trượt / dội ra
  const hitTarget = landKind === 'target' || landKind === 'bull';
  const outCol = landKind === 'bull' && arcade ? 0xffd23f : hitTarget ? 0x4ade80 : 0xff6b4a;
  aimDotsMesh.material.uniforms.uOutcome.value.setHex(outCol);
  aimDotsMesh.material.uniforms.uOutcomeAmt.value = 1;

  // Cập nhật vòng tâm 3D tại điểm rơi/chạm dự đoán
  aimMarkerMat.uniforms.uTime.value = state.time;
  if (hitTarget || landKind === 'bounce') {
    if (arcade) {
      aimMarkerMesh.position.set(landX, landY, landZ);
      aimMarkerMesh.scale.setScalar(landKind === 'bull' ? 0.23 : 0.26);
      aimMarkerMat.uniforms.uSoft.value = 0;
    } else {
      // Classic: vùng sai số — chỉ biết đại khái chỗ trúng. Lực càng gần tối đa vùng càng rộng,
      // tâm vùng trôi chậm quanh điểm chạm thật để không lộ đúng vị trí
      const R = 0.34 + 0.36 * smoothstep(0.55, 1.0, a.p);
      const t = state.time;
      aimMarkerMesh.position.set(
        landX + R * 0.42 * Math.sin(t * 0.83 + 1.7),
        landY + R * 0.42 * Math.sin(t * 0.61 + 0.4),
        landZ
      );
      aimMarkerMesh.scale.setScalar(R);
      aimMarkerMat.uniforms.uSoft.value = 1;
    }
    aimMarkerMesh.rotation.set(0, 0, 0);
    aimMarkerMat.uniforms.uColor.value.setHex(outCol);
    aimMarkerMesh.visible = true;
  } else if (landKind === 'ground') {
    aimMarkerMesh.position.set(landX, landY, landZ);
    aimMarkerMesh.rotation.set(-Math.PI / 2, 0, 0);
    const camDist = Math.hypot(landX - cam.position.x, landY - cam.position.y, landZ - cam.position.z);
    aimMarkerMesh.scale.setScalar(Math.min(0.68, 0.24 + camDist * 0.013));
    aimMarkerMat.uniforms.uColor.value.setHex(0xff6b4a);
    aimMarkerMat.uniforms.uSoft.value = 0;
    aimMarkerMesh.visible = true;
  } else {
    aimMarkerMesh.visible = false;
  }
}

/** Đầu lưỡi rìu (cùng công thức tipOf), không cấp phát. */
const _bandTip = { x: 0, y: 0, z: 0 };
function aimTipOf(s, ty, tz) {
  const c = Math.cos(s.th);
  const sn = Math.sin(s.th);
  const ly = ty * c + tz * sn;
  const lz = ty * sn - tz * c;
  const psi = Math.atan2(-s.v.x, -s.v.z);
  _bandTip.x = s.p.x + lz * Math.sin(psi);
  _bandTip.y = s.p.y + ly;
  _bandTip.z = s.p.z + lz * Math.cos(psi);
}

// Dải lực trúng bia trên thanh lực: thử nhanh nhiều mức lực với hướng ngắm hiện tại
const BAND_SAMPLES = 25;
const _bandHit = new Uint8Array(BAND_SAMPLES);
const _band = { p: new THREE.Vector3(), v: new THREE.Vector3(), th: 0, sp: 0 };

/** Lực p (0..1) với hướng ngắm (dx, dy) có cắm vào bia không. Mô phỏng nhanh theo đầu lưỡi rìu. */
function bandSampleHits(dx, dy, p, effMass, cfg, arcade, hitZ) {
  const a = aimVec(dx, dy, p, effMass);
  const s = _band;
  s.p.copy(ORIGIN);
  s.v.copy(a.v);
  s.th = 0.9;
  s.sp = launchSpin(a, effMass);
  aimTipOf(s, cfg.tipY, cfg.tipZ);
  for (let i = 0; i < MAX_SIM_STEPS; i++) {
    const px = _bandTip.x, py = _bandTip.y, pz = _bandTip.z;
    flightStep(s, FLIGHT_H, state.phys.grav, state.phys.drag, effMass);
    aimTipOf(s, cfg.tipY, cfg.tipZ);
    if (arcade) {
      if (arcadeAimHit(px, py, pz, _bandTip.x, _bandTip.y, _bandTip.z)) return true;
      if (_bandTip.z < hitZ - 1) return false;
    } else if (pz > hitZ && _bandTip.z <= hitZ) {
      const f = (pz - hitZ) / (pz - _bandTip.z);
      const hx = px + (_bandTip.x - px) * f;
      const hy = py + (_bandTip.y - py) * f;
      if (Math.hypot(hx - T.position.x, hy - T.position.y) > TR_R * 0.92 || !aimStickAngle(cfg.key, s.th)) return false;
      const cR = Math.cos(TR.rotation.z), sR = Math.sin(TR.rotation.z);
      const lx = (hx - T.position.x) * cR + (hy - T.position.y) * sR;
      const ly = -(hx - T.position.x) * sR + (hy - T.position.y) * cR;
      return !hitsStuckAxe(lx, ly);
    }
    if (s.p.y < 0.05 || _bandTip.y < 0.05) return false;
  }
  return false;
}

let bandKey = '';
function updatePowerBand(dx, dy, effMass, cfg) {
  const arcade = state.gameMode === 'arcade';
  const hitZ = arcade ? arcadeAimFarZ() : T.position.z + state.targetFrontZ;
  for (let i = 0; i < BAND_SAMPLES; i++) {
    _bandHit[i] = bandSampleHits(dx, dy, i / (BAND_SAMPLES - 1), effMass, cfg, arcade, hitZ) ? 1 : 0;
  }
  // Lấy đoạn liên tục dài nhất các mức lực trúng bia
  let bestLo = -1, bestHi = -1;
  for (let i = 0; i < BAND_SAMPLES; i++) {
    if (!_bandHit[i]) continue;
    let j = i;
    while (j + 1 < BAND_SAMPLES && _bandHit[j + 1]) j++;
    if (j - i > bestHi - bestLo) { bestLo = i; bestHi = j; }
    i = j;
  }
  let key = 'none';
  if (bestLo >= 0) {
    const step = 1 / (BAND_SAMPLES - 1);
    const lo = Math.max(0, bestLo * step - step * 0.5);
    const hi = Math.min(1, bestHi * step + step * 0.5);
    key = (lo * 100).toFixed(1) + '|' + ((hi - lo) * 100).toFixed(1);
  }
  if (key === bandKey) return;
  bandKey = key;
  if (key === 'none') {
    powBand.style.display = 'none';
  } else {
    const [b, h] = key.split('|');
    powBand.style.display = 'block';
    powBand.style.bottom = b + '%';
    powBand.style.height = h + '%';
  }
}

function hidePowerBand() {
  if (bandKey !== 'none') {
    bandKey = 'none';
    powBand.style.display = 'none';
  }
}

const pow = $('pow');
const pi = pow.firstElementChild;
const powBand = document.createElement('b');
powBand.className = 'pow-band';
pow.appendChild(powBand);
const elv = $('elv');
const ei = elv.firstElementChild;
const spinInfo = $('spinInfo');

function predictTurns(a, cfg) {
  const effMass = cfg.mass * state.phys.inertia;
  const hitZ = state.tg.z + state.targetFrontZ + cfg.tipZ;
  const s = { p: ORIGIN.clone(), v: a.v.clone(), th: 0.9, sp: launchSpin(a, effMass) };
  for (let i = 0; i < MAX_SIM_STEPS && s.p.z > hitZ && s.p.y > 0; i++) {
    flightStep(s, FLIGHT_H, state.phys.grav, state.phys.drag, effMass);
  }
  const th = s.th, p = s.p;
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
    updatePowerBand(state.aim.dx, state.aim.dy, effMass, cfg);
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
    hidePowerBand();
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
