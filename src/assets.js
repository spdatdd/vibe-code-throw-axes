import { AXE_TYPES, TR_R } from './constants.js';
import { state } from './state.js';
import { R, scene, cam, bonfires, terrainShaderUniforms } from './scene.js';
import { createStoneTexture, createWoodTexture } from './textures.js';
import { makeToonMaterial } from './shaders.js';
import { MeshoptDecoder } from './meshopt_decoder.module.js';
import { GRASS_BILLBOARDS, TREE_BILLBOARDS, createTreeBillboardMesh } from './forest.js';
import { FALL, inFallsLane, inRiverView, laneCenterX, riverInfo, riverSpot, terrainHeight } from './terrain.js';
import { addWaterObstacle, buildRiver } from './river.js';
import { registerVeg } from './vegetation.js';
import { buildGroundDetail } from './groundDetail.js';

// ================= TẢI MODEL GLB TỪ ASSETS =================
export const ASSETS = {};

function enableShadow(obj, cast = true, receive = true) {
  obj.traverse(n => {
    if (n.isMesh && !(n.userData && n.userData.isCollider)) {
      n.castShadow = cast;
      n.receiveShadow = receive;
    }
  });
}

const detailTex = createStoneTexture('#ffffff');

const bladeTex = (() => {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const ctx = cv.getContext('2d');
  const gr = ctx.createLinearGradient(0, 0, 256, 256);
  gr.addColorStop(0, '#eef6fc');
  gr.addColorStop(0.5, '#dce8f2');
  gr.addColorStop(1, '#f4faff');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 256, 256);
  // Vân mài thép mịn, sắc bén (không có vân gỗ/đá)
  for (let i = 0; i < 64; i++) {
    const y = i * 4;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(170,195,218,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  t.anisotropy = 4;
  return t;
})();

function colorByPart(obj, fn, emissive = 0, sharpMat = false, isMetalFn = null, isEdgeFn = null) {
  const matOpts = {
    vertexColors: true,
    map: detailTex,
    emissive,
    side: THREE.DoubleSide
  };
  const woodMat = makeToonMaterial(matOpts);
  const metalMat = sharpMat
    ? makeToonMaterial({
        vertexColors: true,
        map: bladeTex,
        emissive: 0x162230,
        side: THREE.DoubleSide
      })
    : woodMat;
  const edgeMat = sharpMat
    ? makeToonMaterial({
        vertexColors: true,
        map: bladeTex,
        emissive: 0x26384a,
        side: THREE.DoubleSide
      })
    : woodMat;
  const box = new THREE.Box3().setFromObject(obj);
  const sz = new THREE.Vector3();
  const mn = box.min;
  box.getSize(sz);
  const c = new THREE.Color();
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const nm = new THREE.Vector3();

  obj.traverse(n => {
    if (!n.isMesh || !n.geometry) return;
    const g = n.geometry.index ? n.geometry.toNonIndexed() : n.geometry.clone();
    g.computeVertexNormals();
    const pos = g.attributes.position;
    if (!g.attributes.uv) {
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uv[i * 2] = (pos.getX(i) + pos.getZ(i)) * 1.4;
        uv[i * 2 + 1] = pos.getY(i) * 1.4;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    const nor = g.attributes.normal;
    const col = new Float32Array(pos.count * 3);
    const edgeTris = [];
    const metalTris = [];
    const woodTris = [];
    for (let i = 0; i < pos.count; i += 3) {
      v0.fromBufferAttribute(pos, i).applyMatrix4(n.matrixWorld);
      v1.fromBufferAttribute(pos, i + 1).applyMatrix4(n.matrixWorld);
      v2.fromBufferAttribute(pos, i + 2).applyMatrix4(n.matrixWorld);
      vc.copy(v0).add(v1).add(v2).multiplyScalar(1 / 3);
      nm.fromBufferAttribute(nor, i);
      const nx = (vc.x - mn.x) / Math.max(sz.x, 0.001);
      const ny = (vc.y - mn.y) / Math.max(sz.y, 0.001);
      const nz = (vc.z - mn.z) / Math.max(sz.z, 0.001);
      c.setHex(fn(vc, nm, nx, ny, nz));
      if (sharpMat && isMetalFn) {
        const grp = (isEdgeFn && isEdgeFn(vc)) ? edgeTris : isMetalFn(vc) ? metalTris : woodTris;
        grp.push(i, c.r, c.g, c.b);
      } else {
        for (let k = 0; k < 3; k++) {
          col[(i + k) * 3] = c.r;
          col[(i + k) * 3 + 1] = c.g;
          col[(i + k) * 3 + 2] = c.b;
        }
      }
    }
    if (sharpMat && isMetalFn && g.clearGroups) {
      const uvAttr = g.attributes.uv;
      const newPos = new Float32Array(pos.count * 3);
      const newNor = new Float32Array(pos.count * 3);
      const newUv = new Float32Array(pos.count * 2);
      const writeTri = (srcIdx, dstIdx, r, gCol, b) => {
        for (let k = 0; k < 3; k++) {
          const s = srcIdx + k;
          const d = dstIdx + k;
          newPos[d * 3] = pos.getX(s); newPos[d * 3 + 1] = pos.getY(s); newPos[d * 3 + 2] = pos.getZ(s);
          newNor[d * 3] = nor.getX(s); newNor[d * 3 + 1] = nor.getY(s); newNor[d * 3 + 2] = nor.getZ(s);
          newUv[d * 2] = uvAttr.getX(s); newUv[d * 2 + 1] = uvAttr.getY(s);
          col[d * 3] = r; col[d * 3 + 1] = gCol; col[d * 3 + 2] = b;
        }
      };
      let cursor = 0;
      for (let t = 0; t < edgeTris.length; t += 4) {
        writeTri(edgeTris[t], cursor, edgeTris[t + 1], edgeTris[t + 2], edgeTris[t + 3]);
        cursor += 3;
      }
      const edgeVerts = cursor;
      for (let t = 0; t < metalTris.length; t += 4) {
        writeTri(metalTris[t], cursor, metalTris[t + 1], metalTris[t + 2], metalTris[t + 3]);
        cursor += 3;
      }
      const metalVerts = cursor - edgeVerts;
      for (let t = 0; t < woodTris.length; t += 4) {
        writeTri(woodTris[t], cursor, woodTris[t + 1], woodTris[t + 2], woodTris[t + 3]);
        cursor += 3;
      }
      g.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(newNor, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
      g.clearGroups();
      if (edgeVerts > 0) g.addGroup(0, edgeVerts, 0);
      if (metalVerts > 0) g.addGroup(edgeVerts, metalVerts, 1);
      if (cursor - edgeVerts - metalVerts > 0) g.addGroup(edgeVerts + metalVerts, cursor - edgeVerts - metalVerts, 2);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      n.geometry = g;
      n.material = [edgeMat, metalMat, woodMat];
    } else {
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      n.geometry = g;
      n.material = woodMat;
    }
  });
  return obj;
}

function normModel(raw, targetSize, rot = { x: 0, y: 0, z: 0 }, bottomZero = false) {
  const w = new THREE.Group();
  const inner = raw.clone();
  inner.rotation.set(rot.x, rot.y, rot.z);
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const sz = new THREE.Vector3();
  const ct = new THREE.Vector3();
  box.getSize(sz);
  box.getCenter(ct);
  const sc = targetSize / Math.max(sz.x, sz.y, sz.z, 0.001);
  inner.scale.setScalar(sc);
  inner.position.set(-ct.x * sc, bottomZero ? -box.min.y * sc : -ct.y * sc, -ct.z * sc);
  w.add(inner);
  return w;
}

export function loadGLBs(onProgress) {
  const loader = new THREE.GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const files = {
    axe: 'assets/model/axe.glb',
    axe_double: 'assets/model/axe_double.glb',
    axe_tomahawk: 'assets/model/axe_tomahawk.glb',
    target_real: 'assets/model/target_real.glb',
    target_stump_real: 'assets/model/target_stump_real.glb',
    target_stand: 'assets/model/target_stand.glb',
    rocks_real: 'assets/model/rocks_real.glb',
    forest_logs: 'assets/model/forest_logs.glb',
    forest_plants: 'assets/model/forest_plants.glb'
  };
  const entries = Object.entries(files);
  let done = 0;
  return Promise.all(
    entries.map(([k, url]) =>
      new Promise((res, rej) => {
        loader.load(
          url,
          g => {
            ASSETS[k] = g.scene;
            done++;
            if (onProgress) onProgress(done, entries.length, k);
            res();
          },
          undefined,
          rej
        );
      })
    )
  );
}

const AXE_PIVOT_Z = -0.08;

function isBladePoint(typeKey, x, y, z) {
  if (typeKey === 'axe_double') return Math.abs(y) > 0.055 && z < 0.12;
  if (typeKey === 'axe_tomahawk') return y < -0.035 && z < 0.14;
  return z < -0.22 || (Math.abs(y) > 0.055 && z < 0.12);
}

function buildBaseAxe(typeKey) {
  const raw = ASSETS[typeKey] || ASSETS.axe;
  const rot = typeKey === 'axe'
    ? { x: 0, y: -Math.PI / 2, z: 0 }
    : typeKey === 'axe_double'
      ? { x: -Math.PI / 2, y: Math.PI / 2, z: 0 }
      : { x: -Math.PI / 2, y: -Math.PI / 2, z: 0 };
  const m = normModel(raw, 0.92, rot, false);
  m.updateMatrixWorld(true);
  // Phủ toàn bộ phần đầu & lưỡi kim loại của cả 3 rìu bằng metalMat; mép cắt mỏng (isEdge) dùng edgeMat sáng bóng
  const isMetal = v => (
    typeKey === 'axe_double' ? (v.z < -0.18 || (Math.abs(v.y) > 0.052 && v.z < 0.14))
      : typeKey === 'axe_tomahawk' ? (v.z < -0.16 || (v.y < -0.032 && v.z < 0.15))
        : (v.z < 0.02 || (Math.abs(v.y) > 0.045 && v.z < 0.14))
  );
  const isEdge = v => isBladePoint(typeKey, v.x, v.y, v.z) && (
    typeKey === 'axe_double' ? (Math.abs(v.x) < 0.011 || Math.abs(v.y) > 0.27)
      : typeKey === 'axe_tomahawk' ? (Math.abs(v.x) < 0.010 || v.y < -0.13)
        : ((Math.abs(v.x) < 0.014 && (v.z < -0.26 || v.y < -0.10)) || v.z < -0.41)
  );
  colorByPart(m, (v) => {
    if (isEdge(v)) return 0xeaf4fc;
    if (typeKey === 'axe_double') {
      return isBladePoint(typeKey, v.x, v.y, v.z) ? 0x6e7e8e : isMetal(v) ? 0x4b5563 : v.z > 0.18 ? 0x422410 : 0x6d4222;
    }
    if (typeKey === 'axe_tomahawk') {
      return isBladePoint(typeKey, v.x, v.y, v.z) ? 0x6e7e8e : isMetal(v) ? 0x4b5563 : v.z > 0.16 ? 0x422410 : 0x8a582e;
    }
    return isBladePoint(typeKey, v.x, v.y, v.z) ? 0x6e7e8e : isMetal(v) ? 0x4b5563 : v.z > 0.18 ? 0x422410 : 0x8c592e;
  }, 0x0a0e14, true, isMetal, isEdge);
  applyRealAxeMaterials(m);
  m.position.z = AXE_PIVOT_Z;
  return m;
}

// ===== Rìu chân thực: giữ nguyên hình khối (va chạm/điểm cắm không đổi), chỉ thay bề mặt =====
// Thép rèn + gỗ sồi thật (assets/axe, sinh bởi .claude/skills/realistic-target/scripts/make_axe_textures.py).
// Kim loại cần ảnh môi trường để phản chiếu: dựng 1 bầu trời gradient nhỏ rồi lọc PMREM, chỉ dùng cho rìu.
let realAxeMats = null;
function getRealAxeMats() {
  if (realAxeMats) return realAxeMats;
  const loader = new THREE.TextureLoader();
  const tex = file => {
    const t = loader.load(`assets/axe/${file}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const envScene = new THREE.Scene();
  const envGeo = new THREE.SphereGeometry(10, 32, 16);
  const envCol = [];
  const ep = envGeo.attributes.position;
  for (let i = 0; i < ep.count; i++) {
    const y = ep.getY(i) / 10;
    // trời xanh sáng ở trên, chân trời trắng ấm, mặt đất rừng nâu xanh ở dưới
    const c = y > 0
      ? new THREE.Color(0.95, 0.95, 0.92).lerp(new THREE.Color(0.45, 0.62, 0.9), Math.pow(y, 0.6))
      : new THREE.Color(0.6, 0.6, 0.5).lerp(new THREE.Color(0.16, 0.2, 0.1), Math.pow(-y, 0.5));
    envCol.push(c.r, c.g, c.b);
  }
  envGeo.setAttribute('color', new THREE.Float32BufferAttribute(envCol, 3));
  envScene.add(new THREE.Mesh(envGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sunSpot = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 5.5, 4.5) }));
  sunSpot.position.set(-5, 7, 4);
  envScene.add(sunSpot);
  const pmrem = new THREE.PMREMGenerator(R);
  const envMap = pmrem.fromScene(envScene, 0.02).texture;
  pmrem.dispose();

  const steelMap = tex('steel_color');
  const steelNor = tex('steel_normal');
  realAxeMats = {
    edge: new THREE.MeshStandardMaterial({
      map: steelMap, normalMap: steelNor, normalScale: new THREE.Vector2(0.25, 0.25),
      color: new THREE.Color(1.9, 1.9, 1.95), metalness: 1, roughness: 0.18, envMap, envMapIntensity: 1.2
    }),
    metal: new THREE.MeshStandardMaterial({
      map: steelMap, normalMap: steelNor, normalScale: new THREE.Vector2(0.8, 0.8),
      color: new THREE.Color(1.15, 1.15, 1.2), metalness: 0.9, roughness: 0.48, envMap, envMapIntensity: 1.0
    }),
    // Màu đỉnh (nâu gỗ / chuôi sẫm) nhân với ảnh vân gỗ sồi sáng màu
    wood: new THREE.MeshStandardMaterial({
      map: tex('wood_color'), normalMap: tex('wood_normal'), normalScale: new THREE.Vector2(0.6, 0.6),
      vertexColors: true, color: new THREE.Color(0.82, 0.68, 0.58), metalness: 0, roughness: 0.62, envMap, envMapIntensity: 0.35
    })
  };
  return realAxeMats;
}

/** Thay vật liệu hoạt hình của rìu bằng vật liệu PBR, chiếu lại UV theo hộp để texture không bị kéo giãn. */
function applyRealAxeMaterials(root) {
  const mats = getRealAxeMats();
  root.updateMatrixWorld(true);
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  root.traverse(n => {
    if (!n.isMesh || !n.geometry || !Array.isArray(n.material)) return;
    const g = n.geometry;
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    // nhóm 0 = mép lưỡi, 1 = thép, 2 = gỗ (xem colorByPart)
    const groupOf = i => {
      for (const gr of g.groups) if (i >= gr.start && i < gr.start + gr.count) return gr.materialIndex;
      return 2;
    };
    for (let i = 0; i < pos.count; i += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, i + k).applyMatrix4(n.matrixWorld);
      nrm.crossVectors(e1.subVectors(v[1], v[0]), e2.subVectors(v[2], v[0]));
      const ax = Math.abs(nrm.x), ay = Math.abs(nrm.y), az = Math.abs(nrm.z);
      const wood = groupOf(i) === 2;
      // gỗ: thớ chạy dọc cán (trục z); thép: 1 lần lặp texture ~ 0.3 m
      const k = wood ? 2.2 : 3.2;
      for (let j = 0; j < 3; j++) {
        const p = v[j];
        let a, b;
        if (wood) {
          a = p.z * k * 0.5;
          b = (ax > ay ? p.y : p.x) * k * 2;
        } else if (ax >= ay && ax >= az) { a = p.z * k; b = p.y * k; }
        else if (ay >= az) { a = p.z * k; b = p.x * k; }
        else { a = p.x * k; b = p.y * k; }
        uv.setXY(i + j, a, b);
      }
    }
    uv.needsUpdate = true;
    smoothNormals(g, groupOf, Math.cos(THREE.MathUtils.degToRad(50)));
    n.material = [mats.edge, mats.metal, mats.wood];
  });
}

/** Làm mượt pháp tuyến của lưới không đánh chỉ số: gộp các đỉnh trùng vị trí cùng nhóm vật liệu, giữ cạnh gắt hơn ngưỡng. */
function smoothNormals(g, groupOf, cosLimit) {
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const faceN = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    const fn = new THREE.Vector3().crossVectors(b.sub(a), c.sub(a));
    faceN.push(fn.lengthSq() > 0 ? fn.normalize() : fn.set(0, 0, 1));
  }
  const buckets = new Map();
  for (let i = 0; i < pos.count; i++) {
    const key = `${groupOf(i)}_${Math.round(pos.getX(i) * 1e4)}_${Math.round(pos.getY(i) * 1e4)}_${Math.round(pos.getZ(i) * 1e4)}`;
    let arr = buckets.get(key);
    if (!arr) buckets.set(key, (arr = []));
    arr.push(i);
  }
  const sum = new THREE.Vector3();
  for (const arr of buckets.values()) {
    for (const i of arr) {
      const ni = faceN[(i / 3) | 0];
      sum.set(0, 0, 0);
      for (const j of arr) {
        const nj = faceN[(j / 3) | 0];
        if (ni.dot(nj) >= cosLimit) sum.add(nj);
      }
      sum.normalize();
      nor.setXYZ(i, sum.x, sum.y, sum.z);
    }
  }
  nor.needsUpdate = true;
}

const axeBoundsCache = {};

function emptyBox() {
  return { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
}

function expandBox(b, x, y, z) {
  if (x < b.minX) b.minX = x;
  if (y < b.minY) b.minY = y;
  if (z < b.minZ) b.minZ = z;
  if (x > b.maxX) b.maxX = x;
  if (y > b.maxY) b.maxY = y;
  if (z > b.maxZ) b.maxZ = z;
}

function boxCorners(b, blade) {
  if (!Number.isFinite(b.minX)) return [];
  const xs = [b.minX, b.maxX];
  const ys = [b.minY, b.maxY];
  const zs = [b.minZ, b.maxZ];
  const out = [];
  for (const x of xs) for (const y of ys) for (const z of zs) out.push({ x, y, z, blade });
  return out;
}

/** Tính và cache các khối hộp bao bọc (lưỡi + thân/cán) và tập điểm va chạm cho từng loại rìu. */
function getAxeBounds(typeKey = AXE_TYPES[state.axeIdx].key) {
  if (axeBoundsCache[typeKey]) return axeBoundsCache[typeKey];
  const m = buildBaseAxe(typeKey);
  m.updateMatrixWorld(true);

  const isDouble = typeKey === 'axe_double';
  const bladeBox = emptyBox();
  const topBladeBox = emptyBox();
  const botBladeBox = emptyBox();
  const bodyBox = emptyBox();
  const doubleBladeVerts = isDouble ? [] : null;
  const v = new THREE.Vector3();
  m.traverse(n => {
    if (!n.isMesh || !n.geometry || !n.geometry.attributes || !n.geometry.attributes.position) return;
    const pos = n.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(n.matrixWorld);
      const mz = v.z - AXE_PIVOT_Z;
      const isBlade = isBladePoint(typeKey, v.x, v.y, mz);
      if (isBlade) {
        if (isDouble) {
          expandBox(v.y >= 0 ? topBladeBox : botBladeBox, v.x, v.y, v.z);
          if (Math.abs(v.y) > 0.08) doubleBladeVerts.push({ y: v.y, z: v.z });
        } else {
          expandBox(bladeBox, v.x, v.y, v.z);
        }
      } else if (mz > -0.10) {
        expandBox(bodyBox, v.x, v.y, v.z);
      }
    }
  });

  const padBox = (b, px, py, pzMin, pzMax) => {
    if (!Number.isFinite(b.minX)) return;
    b.minX -= px; b.minY -= py; b.minZ -= pzMin;
    b.maxX += px; b.maxY += py; b.maxZ += pzMax;
  };

  let bladeBoxes;
  let bladePts;
  if (isDouble) {
    padBox(topBladeBox, 0.02, 0.02, 0.02, 0.01);
    padBox(botBladeBox, 0.02, 0.02, 0.02, 0.01);
    bladeBoxes = [botBladeBox, topBladeBox].filter(b => Number.isFinite(b.minX));
    // Lấy mẫu dọc mép cắt cong thực tế của cả 2 lưỡi tại x = 0 để tránh góc hộp rỗng làm lệch điểm cắm
    bladePts = [];
    for (const side of [-1, 1]) {
      const sideVerts = doubleBladeVerts.filter(p => side * p.y > 0.08);
      if (!sideVerts.length) continue;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of sideVerts) {
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      const bins = 6;
      for (let b = 0; b < bins; b++) {
        const z0 = minZ + ((maxZ - minZ) * b) / bins;
        const z1 = minZ + ((maxZ - minZ) * (b + 1)) / bins;
        let best = null;
        for (const p of sideVerts) {
          if (p.z >= z0 && p.z <= z1) {
            if (!best || side * p.y > side * best.y) best = p;
          }
        }
        if (best) {
          bladePts.push({
            x: 0,
            y: best.y + side * 0.012,
            z: best.z - 0.01,
            blade: true,
            bladeSide: side
          });
        }
      }
    }
  } else {
    // Nới khối bao lưỡi rộng hơn một chút để tăng độ nhạy trúng đích
    padBox(bladeBox, 0.04, 0.05, 0.06, 0.03);
    bladeBoxes = Number.isFinite(bladeBox.minX) ? [bladeBox] : [];
    bladePts = boxCorners(bladeBox, true);
  }

  if (Number.isFinite(bodyBox.minX)) {
    const cx = (bodyBox.minX + bodyBox.maxX) * 0.5;
    const cy = (bodyBox.minY + bodyBox.maxY) * 0.5;
    bodyBox.minX = Math.max(bodyBox.minX, cx - 0.045);
    bodyBox.maxX = Math.min(bodyBox.maxX, cx + 0.045);
    bodyBox.minY = Math.max(bodyBox.minY, cy - 0.05);
    bodyBox.maxY = Math.min(bodyBox.maxY, cy + 0.05);
  }

  let pts = [...bladePts, ...boxCorners(bodyBox, false)];
  if (!pts.length) {
    const cfg = AXE_TYPES.find(x => x.key === typeKey) || AXE_TYPES[0];
    pts = [
      { x: 0, y: cfg.tipY, z: -cfg.tipZ, blade: true },
      { x: 0, y: 0, z: 0, blade: false }
    ];
  }

  axeBoundsCache[typeKey] = { bladeBox, bladeBoxes, bodyBox, pts };
  return axeBoundsCache[typeKey];
}

const colliderMatCache = {};
function getColliderMat(color, wireframe = false) {
  const k = color + (wireframe ? '_w' : '_s');
  if (!colliderMatCache[k]) {
    colliderMatCache[k] = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: wireframe ? 0.45 : 0.24,
      depthWrite: false,
      wireframe
    });
  }
  return colliderMatCache[k];
}

function addBoxOverlay(parent, b, color, wireframe = false) {
  if (!Number.isFinite(b.minX)) return;
  const sx = Math.max(0.05, b.maxX - b.minX);
  const sy = Math.max(0.05, b.maxY - b.minY);
  const sz = Math.max(0.05, b.maxZ - b.minZ);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), getColliderMat(color, wireframe));
  mesh.position.set((b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5, (b.minZ + b.maxZ) * 0.5);
  mesh.visible = state.showHitbox;
  mesh.userData = { isCollider: true };
  parent.add(mesh);
}

/** Bật/tắt hiển thị toàn bộ lớp Hitbox / Collider Overlay trong scene và tay cầm. */
export function setHitboxVisible(v) {
  state.showHitbox = v;
  for (const root of [scene, cam]) {
    root.traverse(n => {
      if (n.userData && n.userData.isCollider) n.visible = v;
    });
  }
}

// Cache mẫu rìu theo loại: dựng model (tô màu từng tam giác trên CPU) chỉ 1 lần,
// các lần sau clone() dùng chung geometry & material → không giật khung khi ném, không rò rỉ bộ nhớ GPU.
const axeTemplateCache = {};

function getAxeTemplate(typeKey) {
  if (axeTemplateCache[typeKey]) return axeTemplateCache[typeKey];
  const g = new THREE.Group();
  const m = buildBaseAxe(typeKey);
  enableShadow(m, true, false);
  g.add(m);

  // Màu theo chức năng: Đỏ = Lưỡi rìu (Hitbox cắm), Vàng = Cán/Thân (Bounce Box)
  const { bladeBoxes, bodyBox } = getAxeBounds(typeKey);
  const colLayer = new THREE.Group();
  colLayer.userData = { isCollider: true };
  for (const bb of bladeBoxes) addBoxOverlay(colLayer, bb, 0xff3d5a);
  addBoxOverlay(colLayer, bodyBox, 0xffc400);
  g.add(colLayer);

  axeTemplateCache[typeKey] = g;
  return g;
}

/** Dựng sẵn mẫu cho mọi loại rìu (gọi lúc tải game) để lần ném đầu tiên không bị khựng. */
export function prebuildAxes() {
  for (const cfg of AXE_TYPES) getAxeTemplate(cfg.key);
}

export function makeAxe(typeKey = AXE_TYPES[state.axeIdx].key) {
  const g = getAxeTemplate(typeKey).clone();
  g.traverse(n => {
    if (n.userData && n.userData.isCollider) n.visible = state.showHitbox;
  });
  return g;
}

/** Trả về các điểm góc của khối hộp 3D bao bọc (16 điểm) để kiểm tra đụng độ nhanh. */
export function getAxeShape(typeKey = AXE_TYPES[state.axeIdx].key) {
  return getAxeBounds(typeKey).pts;
}

// Bia: nhóm T (vị trí) > TR (xoay quanh trục Z) + giá đỡ target_stand
export const T = new THREE.Group();
export const TR = new THREE.Group();
scene.add(T);
T.add(TR);

export const standGrp = new THREE.Group();
scene.add(standGrp);

export const standPost = new THREE.Group();
standGrp.add(standPost);

export const cartGrp = new THREE.Group();
export const cartWheels = [];
standGrp.add(cartGrp);

export const railGrp = new THREE.Group();
scene.add(railGrp);

export const ENV_COLLIDERS = [];

function localBounds(obj) {
  const b = emptyBox();
  const v = new THREE.Vector3();
  obj.updateMatrixWorld(true);
  obj.traverse(n => {
    if (!n.isMesh || !n.geometry || !n.geometry.attributes || !n.geometry.attributes.position) return;
    const pos = n.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(n.matrixWorld);
      expandBox(b, v.x, v.y, v.z);
    }
  });
  return b;
}

function offsetBox(b, pos) {
  return {
    minX: b.minX + pos.x, minY: b.minY + pos.y, minZ: b.minZ + pos.z,
    maxX: b.maxX + pos.x, maxY: b.maxY + pos.y, maxZ: b.maxZ + pos.z
  };
}

let targetMeshes = [];

const woodTex = createWoodTexture('#633d1f');
const ironTex = createStoneTexture('#6b7682');

// Bia gỗ chân thực: khoanh gỗ dựng trong Blender (vỏ cây Poly Haven, mặt gỗ bake từ vân gỗ thật,
// vòng điểm sơn đúng bán kính RINGS, vết rìu bổ). Model chỉ chứa hình khối + tên vật liệu,
// texture nạp riêng ở đây để tấm gỗ và khúc gỗ dùng chung.
let realTargetMats = null;
function getRealTargetMats() {
  if (realTargetMats) return realTargetMats;
  const loader = new THREE.TextureLoader();
  const tex = (file, repeat = false) => {
    const t = loader.load(`assets/target/${file}.webp`);
    t.anisotropy = 8;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  const faceNormal = tex('face_normal');
  realTargetMats = {
    tg_face: new THREE.MeshStandardMaterial({
      map: tex('face_color'), normalMap: faceNormal, normalScale: new THREE.Vector2(0.9, 0.9),
      roughness: 0.82, metalness: 0
    }),
    tg_back: new THREE.MeshStandardMaterial({
      map: tex('back_color'), normalMap: faceNormal, normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.88, metalness: 0
    }),
    tg_bark: new THREE.MeshStandardMaterial({
      map: tex('bark_color', true), normalMap: tex('bark_normal', true), normalScale: new THREE.Vector2(1.2, 1.2),
      roughness: 0.95, metalness: 0
    })
  };
  return realTargetMats;
}

export function setTargetModel(lvlNum) {
  for (const m of targetMeshes) TR.remove(m);
  targetMeshes = [];
  // Màn lẻ: tấm gỗ mỏng; màn chẵn: khúc gỗ dày (mặt trước nhô ra xa hơn)
  const useStump = lvlNum % 2 === 0;
  state.targetFrontZ = useStump ? 0.15 : 0.06;
  const raw = useStump ? ASSETS.target_stump_real : ASSETS.target_real;
  // Đường kính model = 2*TR_R nên UV mặt bia khớp đúng bán kính vòng điểm trong RINGS
  const board = normModel(raw, TR_R * 2, { x: 0, y: 0, z: 0 }, false);
  const mats = getRealTargetMats();
  board.traverse(n => {
    if (!n.isMesh) return;
    const name = n.material && n.material.name;
    n.material = mats[name] || mats.tg_bark;
  });

  board.position.z = -0.08;
  enableShadow(board, true, true);
  TR.add(board);
  targetMeshes.push(board);

  // Lớp phủ đụng độ của bia: Xanh lá = Vùng cắm hợp lệ (Target Zone)
  const tgCol = new THREE.Mesh(
    new THREE.CylinderGeometry(TR_R, TR_R, 0.24, 24),
    getColliderMat(0x4cff72)
  );
  tgCol.rotation.x = Math.PI / 2;
  tgCol.position.z = state.targetFrontZ - 0.12;
  tgCol.visible = state.showHitbox;
  tgCol.userData = { isCollider: true };
  TR.add(tgCol);
  targetMeshes.push(tgCol);
}

const RAIL_SPAN = 5.0;
const RAIL_STOP_HALF = 0.05;
let railMaxAmpX = 1.9;

/** Biên độ di chuyển tối đa để bệ xe chạy hết chiều dài đường ray mà không chạm/xuyên thanh chặn. */
export function getRailMaxAmpX() {
  return railMaxAmpX;
}

/** Tạo/ẩn đường ray nằm ngang hết chiều rộng con đường (5m) cho bệ đỡ bia từ màn 4. */
export function setTargetRail(ampX, z) {
  while (railGrp.children.length) railGrp.remove(railGrp.children[0]);
  for (let i = ENV_COLLIDERS.length - 1; i >= 0; i--) {
    if (ENV_COLLIDERS[i].kind === 'rail') ENV_COLLIDERS.splice(i, 1);
  }
  const active = ampX > 0;
  cartGrp.visible = active;
  standPost.position.y = active ? 0.14 : 0;
  if (!active) {
    railGrp.visible = false;
    return;
  }
  railGrp.visible = true;
  railGrp.position.set(0, 0, z - 0.32);

  // Con đường (lane) rộng 5m (x từ -2.5 đến +2.5)
  const span = RAIL_SPAN;
  const railMat = makeToonMaterial({ map: ironTex });
  const tieMat = makeToonMaterial({ map: woodTex, color: 0x9c7b5c });
  const stopMat = makeToonMaterial({ map: ironTex, color: 0xb84b1a });

  for (const rz of [-0.22, 0.22]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(span, 0.06, 0.07), railMat);
    bar.position.set(0, 0.05, rz);
    bar.castShadow = bar.receiveShadow = true;
    railGrp.add(bar);
  }
  const tieGeo = new THREE.BoxGeometry(0.14, 0.04, 0.72);
  const count = 11;
  for (let i = 0; i <= count; i++) {
    const tx = -span * 0.5 + (span * i) / count;
    const tie = new THREE.Mesh(tieGeo, tieMat);
    tie.position.set(tx, 0.02, 0);
    tie.castShadow = tie.receiveShadow = true;
    railGrp.add(tie);
  }
  const stopGeo = new THREE.BoxGeometry(0.10, 0.14, 0.62);
  for (const sx of [-span * 0.5, span * 0.5]) {
    const stop = new THREE.Mesh(stopGeo, stopMat);
    stop.position.set(sx, 0.07, 0);
    stop.castShadow = stop.receiveShadow = true;
    railGrp.add(stop);
  }

  const railLb = { minX: -span * 0.5, maxX: span * 0.5, minY: 0, maxY: 0.14, minZ: -0.36, maxZ: 0.36 };
  addBoxOverlay(railGrp, railLb, 0x9e7bff, true);
  ENV_COLLIDERS.push({ kind: 'rail', box: offsetBox(railLb, railGrp.position) });
}

export function buildEnvironment() {
  ENV_COLLIDERS.length = 0;

  for (const bf of bonfires) {
    ENV_COLLIDERS.push({ kind: 'bonfire', obj: bf.g, halfX: 0.52, maxY: 0.85, halfZ: 0.52 });
  }

  // Giá đỡ bia từ target_stand.glb + xe đẩy có 4 bánh lăn trên đường ray
  while (standPost.children.length) standPost.remove(standPost.children[0]);
  while (cartGrp.children.length) cartGrp.remove(cartGrp.children[0]);
  cartWheels.length = 0;

  const st = normModel(ASSETS.target_stand, 2.4, { x: 0, y: 0, z: 0 }, true);
  // Thu gọn nhẹ chiều ngang/sâu của 4 chân trụ để nằm gọn trong bệ xe
  st.scale.set(0.75, 1, 0.70);
  st.updateMatrixWorld(true);
  colorByPart(st, (v, nm, nx, ny) => (ny < 0.15 ? 0x3f2612 : 0x5e3b1d));
  const stLb = localBounds(st);
  // Giới hạn khối bao chân bia nằm dưới và phía sau mặt bia để không đè lên vùng cắm bia
  stLb.maxY = Math.min(stLb.maxY, 1.45);
  stLb.maxZ = Math.min(stLb.maxZ, 0.17);
  enableShadow(st, true, true);
  standPost.add(st);
  addBoxOverlay(standPost, stLb, 0x9e7bff);
  ENV_COLLIDERS.push({ kind: 'stand', local: stLb, obj: standGrp, post: standPost });

  const deckMat = makeToonMaterial({ map: woodTex });
  const wheelMat = makeToonMaterial({ map: ironTex, color: 0x707d8a });
  const spokeMat = makeToonMaterial({ color: 0x9aa7b4 });
  const deckW = Math.max(1.05, (Number.isFinite(stLb.minX) ? stLb.maxX - stLb.minX : 0.9) + 0.18);
  const deckD = Math.max(0.72, (Number.isFinite(stLb.minZ) ? stLb.maxZ - stLb.minZ : 0.56) + 0.18);
  const deckCx = Number.isFinite(stLb.minX) ? (stLb.minX + stLb.maxX) * 0.5 : 0;
  const deckCz = Number.isFinite(stLb.minZ) ? (stLb.minZ + stLb.maxZ) * 0.5 : 0;
  const cartHalfX = Math.abs(deckCx) + deckW * 0.5;
  railMaxAmpX = Math.max(0.5, RAIL_SPAN * 0.5 - RAIL_STOP_HALF - cartHalfX - 0.02);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(deckW, 0.08, deckD), deckMat);
  deck.position.set(deckCx, 0.14, deckCz);
  deck.castShadow = deck.receiveShadow = true;
  cartGrp.add(deck);
  const wGeo = new THREE.CylinderGeometry(0.10, 0.10, 0.06, 12);
  const sGeo = new THREE.BoxGeometry(0.14, 0.03, 0.07);
  for (const wx of [deckCx - deckW * 0.36, deckCx + deckW * 0.36]) {
    for (const wz of [-0.22, 0.22]) {
      const wg = new THREE.Group();
      wg.position.set(wx, 0.10, wz);
      const wMesh = new THREE.Mesh(wGeo, wheelMat);
      wMesh.rotation.x = Math.PI / 2;
      wMesh.castShadow = wMesh.receiveShadow = true;
      const spMesh = new THREE.Mesh(sGeo, spokeMat);
      spMesh.castShadow = true;
      wg.add(wMesh, spMesh);
      cartGrp.add(wg);
      cartWheels.push(wg);
    }
  }
  cartGrp.visible = state.tg.ampX > 0;

  // Cụm đá rêu + rừng thông gộp bằng InstancedMesh để giảm draw calls
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;

  const transformedBounds = (baseBox, rotY, k, ky = k) => {
    const c = Math.cos(rotY);
    const sn = Math.sin(rotY);
    const b = emptyBox();
    for (const bx of [baseBox.minX, baseBox.maxX]) {
      for (const by of [baseBox.minY, baseBox.maxY]) {
        for (const bz of [baseBox.minZ, baseBox.maxZ]) {
          const rx = (bx * c + bz * sn) * k;
          const rz = (-bx * sn + bz * c) * k;
          expandBox(b, rx, by * ky, rz);
        }
      }
    }
    return b;
  };

  const instPos = new THREE.Vector3();
  const instQuat = new THREE.Quaternion();
  const instScale = new THREE.Vector3();
  const instEuler = new THREE.Euler();
  const instMat = new THREE.Matrix4();

  // Đá rêu chân thực: 6 hòn từ bộ Poly Haven "Rock Moss Set 01" (CC0), giảm còn ~1400 tam giác/hòn,
  // dùng chung 1 texture màu + normal. Gốc toạ độ của mỗi hòn là mặt đất nên phần chân đá lún nhẹ xuống đất.
  const rockMat = (() => {
    const loader = new THREE.TextureLoader();
    const map = loader.load('assets/rocks/rock_color.webp');
    const normalMap = loader.load('assets/rocks/rock_normal.webp');
    map.anisotropy = normalMap.anisotropy = 4;
    // UV của glTF có gốc ở góc trên: không lật ảnh, nếu không sẽ lấy nhầm ô trống (đen) trong atlas
    map.flipY = normalMap.flipY = false;
    return new THREE.MeshStandardMaterial({
      map, normalMap, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.92, metalness: 0,
      color: new THREE.Color(0.98, 1.02, 1.04)
    });
  })();
  const rockVariants = [];
  ASSETS.rocks_real.updateMatrixWorld(true);
  ASSETS.rocks_real.traverse(n => {
    if (!n.isMesh || !n.geometry) return;
    const g = n.geometry.clone();
    g.applyMatrix4(n.matrixWorld);
    g.computeBoundingBox();
    const bb = g.boundingBox;
    const sz = new THREE.Vector3();
    bb.getSize(sz);
    const k = 1 / Math.max(sz.x, sz.y, sz.z);
    g.translate(-(bb.min.x + bb.max.x) / 2, 0, -(bb.min.z + bb.max.z) / 2);
    g.scale(k, k, k);
    g.computeBoundingBox();
    const b = g.boundingBox;
    rockVariants.push({
      geometry: g,
      baseBox: { minX: b.min.x, maxX: b.max.x, minY: Math.max(0, b.min.y), maxY: b.max.y, minZ: b.min.z, maxZ: b.max.z },
      items: []
    });
  });
  const ROCK_COUNT = 40;
  const rocks = [];

  for (let i = 0; i < ROCK_COUNT; i++) {
    const z = -rnd() * 100 + 6;
    const x = laneCenterX(z) + (rnd() < 0.5 ? -1 : 1) * (3.6 + Math.pow(rnd(), 1.3) * 14);
    const k = 1.1 + rnd() * 0.9;
    const rotY = rnd() * Math.PI * 2;
    const v = rockVariants[i % rockVariants.length];
    // lún nhẹ theo độ dốc để chân đá không hở trên đất gồ ghề
    const gy = Math.min(terrainHeight(x - 0.6 * k, z), terrainHeight(x + 0.6 * k, z),
      terrainHeight(x, z - 0.6 * k), terrainHeight(x, z + 0.6 * k), terrainHeight(x, z));
    instPos.set(x, gy, z);
    instEuler.set(0, rotY, 0);
    instQuat.setFromEuler(instEuler);
    instScale.setScalar(k);
    v.items.push(new THREE.Matrix4().compose(instPos, instQuat, instScale));

    const lb = transformedBounds(v.baseBox, rotY, k);
    const boxAnchor = new THREE.Group();
    boxAnchor.position.set(x, gy, z);
    addBoxOverlay(boxAnchor, lb, 0x9e7bff, true);
    scene.add(boxAnchor);
    ENV_COLLIDERS.push({ kind: 'rock', box: offsetBox(lb, boxAnchor.position) });
    rocks.push({ x, z });
  }
  // Đá ven sông: đá cuội hai bờ, tảng đá giữa dòng và đá lớn đổ dưới chân thác
  {
    const steep = (x, z) => Math.abs(terrainHeight(x + 1, z) - terrainHeight(x - 1, z)) + Math.abs(terrainHeight(x, z + 1) - terrainHeight(x, z - 1));
    const addRock = (x, z, k, sink) => {
      if (inFallsLane(x, z, k * 0.6)) return;               // màn thác: không chắn đường ném
      const v = rockVariants[Math.floor(rnd() * rockVariants.length)];
      const rotY = rnd() * Math.PI * 2;
      // bám theo đất ngay dưới tâm đá (lấy điểm thấp nhất quanh chân sẽ kéo đá ở mép bờ chìm xuống lòng sông)
      const hc = terrainHeight(x, z);
      const gy = Math.max(Math.min(terrainHeight(x - 0.5 * k, z), terrainHeight(x + 0.5 * k, z), terrainHeight(x, z - 0.5 * k), terrainHeight(x, z + 0.5 * k)), hc - 0.2 * k) + (0.2 - sink) * k; // model đá dẹt, gốc ở giữa: nâng lên cho nhô khỏi đất
      instPos.set(x, gy, z);
      instEuler.set((rnd() - 0.5) * 0.4, rotY, (rnd() - 0.5) * 0.4);
      instQuat.setFromEuler(instEuler);
      instScale.set(k * (0.9 + rnd() * 0.3), k * (1.1 + rnd() * 0.7), k * (0.9 + rnd() * 0.3));
      v.items.push(new THREE.Matrix4().compose(instPos, instQuat, instScale));
      rocks.push({ x, z });
    };
    for (let i = 0; i < 420; i++) {                        // cuội & đá hai bờ, sát mép nước, thành từng cụm
      const sp = riverSpot(rnd, 0.0, 3.0, 0.3);
      if (steep(sp.x, sp.z) > 5) continue;
      addRock(sp.x, sp.z, 0.9 + Math.pow(rnd(), 1.8) * 2.2, 0.12);
      // vài viên nhỏ quây quanh viên lớn
      for (let j = 0, m = Math.floor(rnd() * 3); j < m; j++) {
        const a = rnd() * Math.PI * 2, d = 0.7 + rnd() * 1.2;
        addRock(sp.x + Math.cos(a) * d * 1.3, sp.z + Math.sin(a) * d * 1.3, 0.45 + rnd() * 0.6, 0.15);
      }
    }
    for (let i = 0; i < 90; i++) {                         // tảng đá lớn rải trên bờ, xa mép nước hơn
      const sp = riverSpot(rnd, 2.5, 9, 0.3);
      if (steep(sp.x, sp.z) > 5) continue;
      addRock(sp.x, sp.z, 1.8 + rnd() * 1.8, 0.25);
    }
    for (let i = 0; i < 26; i++) {                         // tảng đá giữa dòng nhô lên khỏi mặt nước
      const sp = riverSpot(rnd, -sp0(), 0, 0.2);
      const k = 1.3 + rnd() * 1.0;
      addRock(sp.x, sp.z, k, 0.1);
      addWaterObstacle(sp.x, sp.z, k * 0.45);                // nước va vào đá tạo gợn sóng (river.js)
    }
    for (let i = 0; i < 16; i++) {                         // đá lớn sụp dưới chân vách thác
      const u = -4 - rnd() * 8, v = (rnd() < 0.5 ? -1 : 1) * (FALL.w + 2 + rnd() * 10);
      addRock(FALL.x + FALL.d.x * u + FALL.p.x * v, FALL.z + FALL.d.z * u + FALL.p.z * v, 1.6 + rnd() * 2.2, 0.2);
    }
    function sp0() { return 1.2 + rnd() * 2.5; }
  }
  for (const v of rockVariants) {
    if (!v.items.length) continue;
    const inst = new THREE.InstancedMesh(v.geometry, rockMat, v.items.length);
    inst.castShadow = inst.receiveShadow = true;
    inst.frustumCulled = false;
    v.items.forEach((m, j) => inst.setMatrixAt(j, m));
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);
  }

  // Rừng nguyên sinh chân thực: cây Poly Haven render sẵn thành billboard (xem forest.js)
  // h: chiều cao trong game (m); w: tỉ lệ xuất hiện
  const SPECIES = TREE_BILLBOARDS.map(spec => {
    const broad = spec.file === 'jacaranda';
    return {
      spec,
      w: broad ? 0.7 : 1,
      h: broad ? [16, 24] : [22, 38],
      spawns: []
    };
  });
  const wSum = SPECIES.reduce((a, sp) => a + sp.w, 0);
  const pickSpecies = () => {
    let r = rnd() * wSum;
    for (const sp of SPECIES) if ((r -= sp.w) <= 0) return sp;
    return SPECIES[0];
  };

  // Rừng dày bao quanh: cây dày đặc sát hai bên đường và cả phía sau người chơi, thưa dần ra xa
  const TREE_COUNT = 1120;                                   // tối đa; thanh Mật độ trong Cài đặt ẩn bớt
  const placed = [];
  for (let tries = 0; placed.length < TREE_COUNT && tries < TREE_COUNT * 15; tries++) {
    const sp = pickSpecies();
    const height = sp.h[0] + rnd() * (sp.h[1] - sp.h[0]);
    const s = height / sp.spec.h;
    // Tán cây không được chìa vào vùng bia (|x| <= 3); cây tán rộng tự lùi ra xa đường
    const halfW = sp.spec.w * s * 0.5;
    const minAbsX = Math.max(6.2, 4.2 + halfW * 0.8);
    const side = rnd() < 0.5 ? -1 : 1;
    const rx = side * (minAbsX + Math.pow(rnd(), 1.9) * 52);
    const z = 38 - rnd() * 158;
    const x = laneCenterX(z) + rx; // bám theo đường mòn uốn lượn
    // Khoảng trống phía sau người chơi rộng hơn đường ném một chút để không che camera
    if (z > 2 && Math.abs(rx) < 7.5) continue;
    const minGap = Math.abs(rx) < 18 ? 2.3 : 3.4;
    if (placed.some(p => Math.hypot(p.x - x, p.z - z) < minGap)) continue;
    if (rocks.some(r => Math.hypot(r.x - x, r.z - z) < 2.2)) continue;
    const riv = riverInfo(x, z);
    if (riv && riv.d < riv.w + 2.5) continue;               // không mọc giữa lòng sông
    if (inRiverView(x, z)) continue;                        // giữ thoáng tầm nhìn về phía thác
    if (inFallsLane(x, z, 1.2 + halfW * 0.5)) continue;     // màn thác: không chắn đường ném
    // cây sát đường ném luôn hiện và có va chạm; cây xa hơn thưa/dày theo Cài đặt
    const core = Math.abs(rx) < 14;
    placed.push({ x, z, core });
    sp.spawns.push({ x, z, s, halfW, core, y: terrainHeight(x, z) - 0.15 });
  }

  // Rừng ven sông và trên cao nguyên đầu thác
  for (let i = 0, tries = 0; i < 380 && tries < 5000; tries++) {
    const r = riverSpot(rnd, 3.5, 34, 0.3);
    const ri = riverInfo(r.x, r.z);
    if (ri && ri.d < ri.w + 3) continue;
    const g = Math.abs(terrainHeight(r.x + 1.5, r.z) - terrainHeight(r.x - 1.5, r.z)) + Math.abs(terrainHeight(r.x, r.z + 1.5) - terrainHeight(r.x, r.z - 1.5));
    if (g > 3.5) continue;                                    // không mọc trên vách đá
    if (inRiverView(r.x, r.z)) continue;
    if (inFallsLane(r.x, r.z, 4)) continue;
    if (placed.some(p => Math.hypot(p.x - r.x, p.z - r.z) < 3.2)) continue;
    const sp = pickSpecies();
    const height = sp.h[0] + rnd() * (sp.h[1] - sp.h[0]);
    const s = height / sp.spec.h;
    placed.push({ x: r.x, z: r.z, core: false });
    sp.spawns.push({ x: r.x, z: r.z, s, halfW: sp.spec.w * s * 0.5, core: false, y: terrainHeight(r.x, r.z) - 0.15 });
    i++;
  }

  for (const sp of SPECIES) {
    if (!sp.spawns.length) continue;
    sp.spawns.sort((a, b) => b.core - a.core);
    const mesh = createTreeBillboardMesh(sp.spec, sp.spawns.length);
    scene.add(mesh);
    sp.spawns.forEach((t, i) => {
      instPos.set(t.x, t.y, t.z);
      instQuat.identity();
      instScale.setScalar(t.s);
      instMat.compose(instPos, instQuat, instScale);
      mesh.setMatrixAt(i, instMat);
      if (!t.core) return;

      // Va chạm: hộp quanh thân và tán (thu hẹp vì ảnh có nhiều khoảng trống giữa cành)
      const r = Math.max(0.6, t.halfW * 0.55);
      const lb = { minX: -r, maxX: r, minY: 0, maxY: sp.spec.h * t.s, minZ: -r, maxZ: r };
      const boxAnchor = new THREE.Group();
      boxAnchor.position.set(t.x, t.y, t.z);
      addBoxOverlay(boxAnchor, lb, 0x9e7bff, true);
      scene.add(boxAnchor);
      ENV_COLLIDERS.push({ kind: 'tree', box: offsetBox(lb, boxAnchor.position) });
    });
    mesh.instanceMatrix.needsUpdate = true;
    registerVeg(mesh, sp.spawns.filter(t => t.core).length);
  }

  // Cỏ dại chân thực: cụm cỏ Poly Haven render thành billboard (xem forest.js), 2 tam giác/bụi, gió chạy trên GPU
  {
    const GRASS_COUNT = 5200;
    const kinds = GRASS_BILLBOARDS.map(spec => ({ spec, items: [] }));
    let placedGrass = 0;
    for (let tries = 0; placedGrass < GRASS_COUNT && tries < GRASS_COUNT * 4; tries++) {
      const side = rnd() < 0.5 ? -1 : 1;
      const nearLane = rnd() < 0.7;
      const z = 2 - Math.pow(rnd(), 1.15) * 90;
      const x = laneCenterX(z) + side * (2.7 + (nearLane ? Math.pow(rnd(), 1.4) * 9 : rnd() * 22));
      // chừa chỗ đống lửa hai bên bia
      if (Math.abs(Math.abs(x) - 3.25) < 0.85 && Math.abs(z + 14.4) < 1.2) continue;
      if (rocks.some(r => Math.hypot(r.x - x, r.z - z) < 1.0)) continue;
      const kind = kinds[Math.floor(rnd() * kinds.length)];
      kind.items.push({ x, z, y: terrainHeight(x, z) - 0.03, s: 1.5 + rnd() * 1.1 });
      placedGrass++;
    }
    // cỏ ven sông, dày sát mép nước
    for (let i = 0; i < 1800; i++) {
      const r = riverSpot(rnd, 0.6, 16 * Math.pow(rnd(), 1.5) + 1, 0.3);
      const ri = riverInfo(r.x, r.z);
      if (ri && ri.d < ri.w + 0.5) continue;
      const kind = kinds[Math.floor(rnd() * kinds.length)];
      kind.items.push({ x: r.x, z: r.z, y: terrainHeight(r.x, r.z) - 0.03, s: 1.4 + rnd() * 1.2 });
    }
    for (const kind of kinds) {
      if (!kind.items.length) continue;
      const mesh = createTreeBillboardMesh(kind.spec, kind.items.length, { dir: 'grass', sway: 0.35, castShadow: false, brightness: 1.35 });
      kind.items.forEach((t, i) => {
        instPos.set(t.x, t.y, t.z);
        instQuat.identity();
        instScale.setScalar(t.s);
        instMat.compose(instPos, instQuat, instScale);
        mesh.setMatrixAt(i, instMat);
      });
      mesh.instanceMatrix.needsUpdate = true;
      scene.add(mesh);
      registerVeg(mesh);
    }
  }

  // Sông, thác nước (river.js)
  buildRiver();

  // Chi tiết nền rừng: gỗ đổ, gốc cây cụt, rễ, cành khô, dương xỉ, bụi thấp, hoa dại (xem groundDetail.js)
  buildGroundDetail({ logs: ASSETS.forest_logs, plants: ASSETS.forest_plants }, {
    trees: placed,
    rocks,
    rnd,
    addCollider: (x, y, z, box, rotY, k) => {
      const base = { minX: box.min.x, maxX: box.max.x, minY: Math.max(0, box.min.y), maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z };
      const lb = transformedBounds(base, rotY, k);
      const boxAnchor = new THREE.Group();
      boxAnchor.position.set(x, y, z);
      addBoxOverlay(boxAnchor, lb, 0x9e7bff, true);
      scene.add(boxAnchor);
      ENV_COLLIDERS.push({ kind: 'rock', box: offsetBox(lb, boxAnchor.position) });
    }
  });
}
