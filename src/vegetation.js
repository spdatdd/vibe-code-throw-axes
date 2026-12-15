// Mật độ thảm thực vật chỉnh được trong Cài đặt: mọi cây/cỏ/bụi được dựng sẵn ở mật độ tối đa,
// thứ tự instance được xáo ngẫu nhiên nên chỉ cần giảm mesh.count là thưa đều khắp rừng (không cần dựng lại).
import { state } from './state.js';

const list = [];

/** Đăng ký InstancedMesh thực vật; `core` instance đầu luôn hiện (cây có va chạm sát đường ném). */
export function registerVeg(mesh, core = 0) {
  const total = mesh.count;
  const m = mesh.instanceMatrix.array;
  const c = mesh.instanceColor ? mesh.instanceColor.array : null;
  for (let i = total - 1; i > core; i--) {
    const j = core + Math.floor(Math.random() * (i - core + 1));
    for (let k = 0; k < 16; k++) { const t = m[i * 16 + k]; m[i * 16 + k] = m[j * 16 + k]; m[j * 16 + k] = t; }
    if (c) for (let k = 0; k < 3; k++) { const t = c[i * 3 + k]; c[i * 3 + k] = c[j * 3 + k]; c[j * 3 + k] = t; }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  const e = { mesh, core, total };
  list.push(e);
  apply(e, state.vegDensity);
}

function apply(e, d) {
  e.mesh.count = Math.min(e.total, e.core + Math.round((e.total - e.core) * d));
}

/** d: 0.1..1 (1 = dày nhất). */
export function setVegDensity(d) {
  state.vegDensity = d;
  try { localStorage.setItem('axeVeg', String(d)); } catch (err) {}
  for (const e of list) apply(e, d);
}
