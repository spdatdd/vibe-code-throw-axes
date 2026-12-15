// Chi tiết nền rừng chân thực, tất cả từ Poly Haven (CC0), xuất qua Blender, texture riêng ở assets/forest_floor:
// - forest_logs.glb: khúc gỗ đổ (Dead Tree Trunk 02), gốc cây cụt (Tree Stump 01), rễ cây (Root Cluster 02), cành khô (Dry Branches Medium 01)
// - forest_plants.glb: dương xỉ (Fern 02), bụi cây thấp (Shrub 02), hoa bồ công anh (Dandelion 01)
// Mỗi mảnh mesh là 1 InstancedMesh; gốc toạ độ mỗi mảnh là tâm đáy nên đặt thẳng lên terrainHeight.
import { scene } from './scene.js';
import { laneCenterX, terrainHeight } from './terrain.js';

const KINDS = [
  { key: 'dead_tree_trunk_02', glb: 'logs', tex: 1 },
  { key: 'tree_stump_01', glb: 'logs', tex: 1 },
  { key: 'root_cluster_02', glb: 'logs', tex: 1 },
  { key: 'dry_branches_medium_01', glb: 'logs', tex: 1 },
  { key: 'fern_02', glb: 'plants', plant: true },
  { key: 'shrub_02', glb: 'plants', plant: true, castShadow: true },
  { key: 'dandelion_01', glb: 'plants', plant: true }
];

function makeMat(kind) {
  const loader = new THREE.TextureLoader();
  const map = loader.load(`assets/forest_floor/${kind.key}_color.webp`);
  const normalMap = loader.load(`assets/forest_floor/${kind.key}_normal.webp`);
  map.flipY = normalMap.flipY = false;
  map.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({
    map, normalMap, roughness: kind.plant ? 0.75 : 0.9, metalness: 0,
    side: kind.plant ? THREE.DoubleSide : THREE.FrontSide,
    alphaTest: kind.plant ? 0.45 : 0
  });
  // lá cây hơi sáng hơn (ánh sáng xuyên lá), gỗ giữ nguyên
  if (kind.plant) m.color.setScalar(1.12);
  return m;
}

/** Lấy các mảnh mesh theo tên object Blender (tiền tố = key), đã áp transform của node. */
function pieces(root, key) {
  const out = [];
  root.updateMatrixWorld(true);
  root.traverse(n => {
    if (!n.isMesh || !n.name.startsWith(key)) return;
    const g = n.geometry.clone();
    g.applyMatrix4(n.matrixWorld);
    g.computeBoundingBox();
    out.push({ name: n.name, geometry: g, box: g.boundingBox.clone(), items: [] });
  });
  return out;
}

/**
 * Rải chi tiết nền rừng.
 * @param {{logs: THREE.Object3D, plants: THREE.Object3D}} glbs
 * @param {{trees: {x:number,z:number}[], rocks: {x:number,z:number}[], rnd: () => number,
 *   addCollider: (x:number, y:number, z:number, box:object, rotY:number, k:number) => void}} ctx
 */
export function buildGroundDetail(glbs, ctx) {
  const { trees, rocks, rnd, addCollider } = ctx;
  const P = {};
  for (const kind of KINDS) {
    P[kind.key] = { kind, parts: pieces(glbs[kind.glb], kind.key) };
  }
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();
  const busy = []; // vật lớn đã đặt: {x, z, r}
  const free = (x, z, r) =>
    !busy.some(b => Math.hypot(b.x - x, b.z - z) < b.r + r) &&
    !rocks.some(o => Math.hypot(o.x - x, o.z - z) < 1.6 + r) &&
    !(z > 2 && Math.abs(x - laneCenterX(z)) < 7.5) &&                       // chừa chỗ sau lưng người chơi
    !(Math.abs(Math.abs(x) - 3.25) < 1.2 && Math.abs(z + 14.4) < 1.6); // đống lửa
  const nearTree = (x, z, r) => trees.some(t => Math.hypot(t.x - x, t.z - z) < r);
  const put = (key, part, x, z, rotY, k, sink = 0, tilt = 0) => {
    const y = terrainHeight(x, z) - sink;
    _e.set(tilt * (rnd() - 0.5), rotY, tilt * (rnd() - 0.5));
    _q.setFromEuler(_e);
    _p.set(x, y, z);
    _s.setScalar(k);
    part.items.push(new THREE.Matrix4().compose(_p, _q, _s));
    return y;
  };
  const side = () => (rnd() < 0.5 ? -1 : 1);

  // 1) Khúc gỗ đổ: nằm ngang trong rừng, có va chạm (rìu ném trượt sẽ va vào)
  {
    const part = P.dead_tree_trunk_02.parts[0];
    for (let i = 0, tries = 0; i < 12 && tries < 400; tries++) {
      const z = 30 - rnd() * 125, x = laneCenterX(z) + side() * (6.5 + rnd() * 20);
      const k = 0.75 + rnd() * 0.45;
      if (!free(x, z, 2.2 * k) || nearTree(x, z, 1.4)) continue;
      // song song hoặc chéo với đường để không chĩa vào làn ném
      const rotY = (rnd() - 0.5) * 0.6 + (rnd() < 0.5 ? 0 : Math.PI);
      const y = put('log', part, x, z, Math.PI / 2 + rotY, k, 0.12 * k);
      addCollider(x, y, z, part.box, Math.PI / 2 + rotY, k);
      busy.push({ x, z, r: 2.1 * k });
      i++;
    }
  }
  // 2) Gốc cây cụt: rễ bám đất, có va chạm
  {
    const part = P.tree_stump_01.parts[0];
    for (let i = 0, tries = 0; i < 14 && tries < 400; tries++) {
      const z = 30 - rnd() * 125, x = laneCenterX(z) + side() * (5 + rnd() * 22);
      const k = 0.8 + rnd() * 0.5;
      if (!free(x, z, 0.9 * k) || nearTree(x, z, 1.6)) continue;
      const rotY = rnd() * Math.PI * 2;
      const y = put('stump', part, x, z, rotY, k, 0.05);
      addCollider(x, y, z, part.box, rotY, k);
      busy.push({ x, z, r: 0.9 * k });
      i++;
    }
  }
  // 3) Rễ cây nổi quanh gốc: mảnh lớn ở các cây gần đường, mảnh nhỏ bò ra xa hơn
  {
    const big = P.root_cluster_02.parts.find(p => p.name.includes('_a')) || P.root_cluster_02.parts[0];
    const small = P.root_cluster_02.parts.filter(p => p !== big);
    for (const t of trees) {
      if (Math.abs(t.x) > 26 || t.z < -110) continue;
      put('root', big, t.x, t.z, rnd() * Math.PI * 2, 0.9 + rnd() * 0.5, 0.04);
      for (let j = 0; j < 2; j++) {
        if (!small.length || rnd() < 0.35) continue;
        const a = rnd() * Math.PI * 2, d = 0.6 + rnd() * 0.5;
        put('root', small[Math.floor(rnd() * small.length)], t.x + Math.cos(a) * d, t.z + Math.sin(a) * d, -a + Math.PI / 2, 1 + rnd() * 0.5, 0.02);
      }
    }
  }
  // 4) Cành khô rải rác, cả ở mép đường ném
  {
    const parts = P.dry_branches_medium_01.parts;
    for (let i = 0; i < 110; i++) {
      const z = 20 - rnd() * 115, x = laneCenterX(z) + side() * (2.6 + Math.pow(rnd(), 1.3) * 20);
      if (z > 2 && Math.abs(x - laneCenterX(z)) < 7.5) continue;
      put('branch', parts[i % parts.length], x, z, rnd() * Math.PI * 2, 0.8 + rnd() * 0.6, 0.02, 0.15);
    }
  }
  // 5) Dương xỉ: mọc thành cụm, dày quanh gốc cây
  {
    const parts = P.fern_02.parts;
    for (let i = 0, tries = 0; i < 260 && tries < 2000; tries++) {
      let x, z;
      if (rnd() < 0.6 && trees.length) {
        const t = trees[Math.floor(rnd() * trees.length)];
        const a = rnd() * Math.PI * 2, d = 0.9 + rnd() * 2.2;
        x = t.x + Math.cos(a) * d; z = t.z + Math.sin(a) * d;
      } else {
        z = 30 - rnd() * 125; x = laneCenterX(z) + side() * (4.2 + rnd() * 28);
      }
      if (Math.abs(x - laneCenterX(z)) < 4.2 || !free(x, z, 0.4)) continue;
      put('fern', parts[i % parts.length], x, z, rnd() * Math.PI * 2, 1.4 + rnd() * 1.0, 0.03);
      i++;
    }
  }
  // 6) Bụi cây thấp 1-1.5 m: tầng giữa giữa cỏ và cây lớn
  {
    const parts = P.shrub_02.parts;
    for (let i = 0, tries = 0; i < 95 && tries < 1500; tries++) {
      const z = 34 - rnd() * 130, x = laneCenterX(z) + side() * (6 + Math.pow(rnd(), 0.8) * 30);
      if (!free(x, z, 0.9) || nearTree(x, z, 1.0)) continue;
      put('shrub', parts[i % parts.length], x, z, rnd() * Math.PI * 2, 0.8 + rnd() * 0.6, 0.05);
      busy.push({ x, z, r: 0.6 });
      i++;
    }
  }
  // 7) Hoa dại (bồ công anh) lốm đốm ở bãi cỏ sát đường
  {
    const parts = P.dandelion_01.parts;
    for (let i = 0, tries = 0; i < 240 && tries < 1500; tries++) {
      const z = 4 - rnd() * 95, x = laneCenterX(z) + side() * (2.9 + Math.pow(rnd(), 1.6) * 12);
      if (!free(x, z, 0.15)) continue;
      put('flower', parts[i % parts.length], x, z, rnd() * Math.PI * 2, 1.6 + rnd() * 1.4, 0.01);
      i++;
    }
  }

  for (const key in P) {
    const { kind, parts } = P[key];
    const mat = makeMat(kind);
    for (const part of parts) {
      if (!part.items.length) continue;
      const inst = new THREE.InstancedMesh(part.geometry, mat, part.items.length);
      part.items.forEach((m, j) => inst.setMatrixAt(j, m));
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = !kind.plant || !!kind.castShadow;
      inst.receiveShadow = true;
      inst.frustumCulled = false;
      scene.add(inst);
    }
  }
}
