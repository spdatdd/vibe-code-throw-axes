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

/** Độ cao mặt đất (m) tại toạ độ thế giới (x, z). */
export function terrainHeight(x, z) {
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

/** Lưới mặt đất: dày ở giữa (~1 m/ô), thưa dần ra xa (tới ~9 m/ô), đã nâng theo terrainHeight. */
export function createTerrainGeometry(half = 340, seg = 220) {
  const map = u => half * (0.3 * u + 0.7 * u * u * u);
  const n = seg + 1;
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    const z = map(j / seg * 2 - 1);
    for (let i = 0; i < n; i++) {
      const x = map(i / seg * 2 - 1);
      const k = j * n + i;
      pos[k * 3] = x;
      pos[k * 3 + 1] = terrainHeight(x, z);
      pos[k * 3 + 2] = z;
      // UV theo mét, chiều (x, -z) như mặt phẳng cũ để khung tiếp tuyến của normal map đúng
      uv[k * 2] = x;
      uv[k * 2 + 1] = -z;
    }
  }
  const idx = [];
  for (let j = 0; j < seg; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
