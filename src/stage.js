// Màn chơi đặt ở nơi khác trong khu rừng (vd. bên thác nước).
// Toàn bộ logic ném rìu luôn coi người chơi đứng ở gốc toạ độ, nhìn về -z, bia ở (0, y, -d).
// Thay vì viết lại logic đó, ta gom cả cảnh môi trường (địa hình, cây, sông, đá...) vào nhóm `env`
// rồi dời + xoay nhóm này sao cho chỗ đứng chọn sẵn nằm ở gốc toạ độ và hướng tới bia trùng -z.
// Truy vấn độ cao mặt đất và hộp va chạm của môi trường được đổi toạ độ tương ứng.
import { terrainHeight } from './terrain.js';
import { ENV_COLLIDERS } from './assets.js';

export const env = new THREE.Group();
env.name = 'environment';

let active = false;
let baseColliders = null;          // bản gốc (toạ độ môi trường) của các hộp va chạm môi trường
const _v = new THREE.Vector3();

/** Gom các object môi trường (đã nằm trong scene) vào nhóm env. */
export function groupEnvironment(scene, objs) {
  if (!env.parent) scene.add(env);
  for (const o of objs) if (o && o !== env) env.attach(o);
}

/** Toạ độ thế giới → toạ độ môi trường (chỉ xoay quanh trục Y + dời). */
export function worldToEnv(v) {
  return active ? env.worldToLocal(v) : v;
}
/** Hướng (vector) thế giới → hướng trong môi trường. */
export function dirToEnv(v) {
  return active ? v.applyAxisAngle(THREE.Object3D.DefaultUp, -env.rotation.y) : v;
}

/** Độ cao mặt đất tại toạ độ THẾ GIỚI (x, z) — dùng cho vật lý rìu. */
export function groundHeight(x, z) {
  if (!active) return terrainHeight(x, z);
  _v.set(x, 0, z);
  env.worldToLocal(_v);
  return terrainHeight(_v.x, _v.z) + env.position.y;
}

const isEnvCollider = c => c.kind !== 'stand' && c.kind !== 'rail';

/**
 * Đặt chỗ đứng: spot = { x, z, yaw } trong toạ độ môi trường (yaw: hướng nhìn, như pmCam.yaw),
 * null = trở về màn gốc (đường mòn ở gốc toạ độ).
 */
export function setStage(spot) {
  if (!baseColliders) baseColliders = ENV_COLLIDERS.filter(isEnvCollider);
  // bỏ hộp môi trường cũ, giữ hộp của giá bia / đường ray
  for (let i = ENV_COLLIDERS.length - 1; i >= 0; i--) if (isEnvCollider(ENV_COLLIDERS[i])) ENV_COLLIDERS.splice(i, 1);

  if (!spot) {
    active = false;
    env.position.set(0, 0, 0);
    env.rotation.set(0, 0, 0);
    env.updateMatrixWorld(true);
    ENV_COLLIDERS.push(...baseColliders);
    return;
  }
  active = true;
  const h0 = terrainHeight(spot.x, spot.z);
  env.rotation.set(0, -spot.yaw, 0);
  _v.set(spot.x, h0, spot.z).applyAxisAngle(THREE.Object3D.DefaultUp, -spot.yaw);
  env.position.set(-_v.x, -h0, -_v.z);
  env.updateMatrixWorld(true);

  // hộp va chạm: biến đổi 8 góc rồi lấy hộp bao thẳng trục (chỉ những hộp quanh khu chơi)
  const m = env.matrixWorld;
  for (const c of baseColliders) {
    const b = c.box;
    if (!b) continue;                                           // lửa trại ở đường mòn gốc: bỏ qua
    _v.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2).applyMatrix4(m);
    if (_v.x * _v.x + _v.z * _v.z > 90 * 90) continue;
    const nb = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let k = 0; k < 8; k++) {
      _v.set(k & 1 ? b.maxX : b.minX, k & 2 ? b.maxY : b.minY, k & 4 ? b.maxZ : b.minZ).applyMatrix4(m);
      nb.minX = Math.min(nb.minX, _v.x); nb.maxX = Math.max(nb.maxX, _v.x);
      nb.minY = Math.min(nb.minY, _v.y); nb.maxY = Math.max(nb.maxY, _v.y);
      nb.minZ = Math.min(nb.minZ, _v.z); nb.maxZ = Math.max(nb.maxZ, _v.z);
    }
    // hộp xoay bị phình ra: thu lại một chút về tâm
    const sx = (nb.maxX - nb.minX) * 0.12, sz = (nb.maxZ - nb.minZ) * 0.12;
    nb.minX += sx; nb.maxX -= sx; nb.minZ += sz; nb.maxZ -= sz;
    ENV_COLLIDERS.push({ kind: c.kind, box: nb });
  }
}

export const stageActive = () => active;
