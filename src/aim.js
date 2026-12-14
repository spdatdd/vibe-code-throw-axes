import { MAX_PULL } from './constants.js';

// Quãng kéo dọc (px) cho cả dải độ cao 0..1: dài hơn MAX_PULL để thanh độ cao bớt nhạy.
export const EL_PULL = 260;

// Góc ném (rad) theo độ cao el 0..1. Góc tối đa = mức 70% của dải cũ (0.05 + 0.7*0.65 ≈ 29°)
// để cả thanh độ cao đều dùng được; góc khi chưa kéo vẫn như cũ (≈ 16°).
export const PIT_MIN = 0.05;
export const PIT_RANGE = 0.455;
// Độ cao khi chưa kéo lên/xuống
export const EL_DEFAULT = 0.5;
export const elPitch = el => PIT_MIN + el * PIT_RANGE;

/** Tính vector vận tốc và góc ngắm từ thao tác kéo chuột/chạm (có xét khối lượng rìu). */
export function aimVec(dx, dy, hold = 0, mass = 1) {
  const u = hold % 2;
  const p = u <= 1 ? u : 2 - u;
  const el = Math.max(0, Math.min(1, EL_DEFAULT + dy / EL_PULL));
  const yaw = Math.max(-1, Math.min(1, -dx / MAX_PULL)) * 0.45;
  const pit = elPitch(el);
  const sp = (10 + p * 18) / Math.sqrt(mass);
  return {
    v: new THREE.Vector3(
      sp * Math.cos(pit) * Math.sin(yaw),
      sp * Math.sin(pit),
      -sp * Math.cos(pit) * Math.cos(yaw)
    ),
    p,
    el,
    yaw,
    pit,
    sp
  };
}

/** Tính tọa độ đầu lưỡi rìu trong không gian thế giới. */
export function tipOf(a, ty = a.tipY, tz = a.tipZ) {
  const c = Math.cos(a.th);
  const s = Math.sin(a.th);
  const ly = ty * c + tz * s;
  const lz = ty * s - tz * c;
  const psi = Math.atan2(-a.v.x, -a.v.z);
  return new THREE.Vector3(
    a.p.x + lz * Math.sin(psi),
    a.p.y + ly,
    a.p.z + lz * Math.cos(psi)
  );
}

/** Bước tích phân cố định dùng chung cho rìu đang bay và vệt ngắm (180 bước/giây). */
export const FLIGHT_H = 1 / 180;

/** Tốc độ xoay ban đầu của rìu khi rời tay (rad/s). */
export function launchSpin(a, mass) {
  return -(4.0 + a.p * 13.5) * (0.85 + a.pit * 0.55) / Math.pow(mass, 0.35);
}

/** Một bước bay: trọng lực, lực cản, mô-men xoay. s cần có p, v, th, sp. */
export function flightStep(s, h, grav, drag, mass) {
  s.v.y -= grav * h;
  s.v.multiplyScalar(1 - (drag / mass) * h);
  s.p.addScaledVector(s.v, h);
  // Trọng lực tác động lên trọng tâm lệch ở đầu rìu + lực cản khí động tạo mô-men xoắn tăng tốc xoay
  s.sp -= (grav * 0.35 * Math.cos(s.th) + Math.max(0, -s.v.y) * 0.12) * h / mass;
  s.th += s.sp * h;
}
