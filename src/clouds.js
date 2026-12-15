// Mây 3D dạng khối: mỗi đám mây là một cụm "bông" (puff) hình cầu mềm xếp theo hình dạng thật
// (mây tích đáy phẳng đỉnh vồng, mây tích tháp cao, mây tầng tích trải rộng, mây nhỏ rời rạc).
// Mỗi bông được tô như một quả cầu: sáng phía mặt trời, tối ở đáy và phía khuất trong đám mây,
// viền bạc khi nhìn ngược nắng. Vì là khối 3D thật nên camera di chuyển sẽ thấy thị sai và đổi hình dạng.
// Bông được sắp xếp xa → gần mỗi khung hình để trộn alpha đúng.

const VS = /* glsl */ `
  attribute vec4 aPuff;    // xyz tâm bông (thế giới), w bán kính
  attribute vec4 aInfo;    // x: độ cao tương đối trong mây 0..1, y: hướng ra phía mặt trời -1..1, z: hạt giống, w: độ phủ
  varying vec2 vQ;
  varying vec3 vR, vU, vF;
  varying vec4 vInfo;
  varying float vDist;
  void main() {
    vec3 cR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 cU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 wp = aPuff.xyz + (cR * position.x + cU * position.y) * aPuff.w * 2.6;
    vQ = position.xy * 2.0;
    vR = cR; vU = cU;
    vF = normalize(cameraPosition - aPuff.xyz);
    vInfo = aInfo;
    vDist = length(cameraPosition - aPuff.xyz);
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const FS = /* glsl */ `
  uniform vec3 uSunDir, uSunCol, uAmbTop, uAmbBot, uHorizon;
  uniform float uDark, uCover, uOpacity;
  varying vec2 vQ;
  varying vec3 vR, vU, vF;
  varying vec4 vInfo;
  varying float vDist;
  float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    float r = length(vQ);
    if (r > 1.0) discard;
    vec2 sd = vec2(vInfo.z * 17.0, vInfo.z * 31.0);
    // mép bông xù như súp lơ: nhiễu nhiều tầng làm mép lồi lõm
    float nz = n2(vQ * 2.2 + sd) * 0.5 + n2(vQ * 5.0 - sd) * 0.3 + n2(vQ * 11.0 + sd * 2.0) * 0.2;
    float edge = r + (nz - 0.5) * 0.55;
    float a = smoothstep(1.0, 0.25, edge) * 0.85;
    // xuất hiện theo độ phủ mây (mưa → nhiều mây)
    a *= smoothstep(vInfo.w - 0.08, vInfo.w + 0.02, uCover) * uOpacity;
    a *= 1.0 - smoothstep(330.0, 400.0, vDist);
    if (a < 0.01) discard;
    // pháp tuyến cầu giả trong hệ camera → thế giới
    float z = sqrt(max(0.0, 1.0 - r * r));
    vec3 N = normalize(vR * vQ.x + vU * vQ.y + vF * z + (vec3(n2(vQ * 4.0 + sd), n2(vQ * 4.0 - sd), 0.5) - 0.5) * 0.5);
    vec3 L = normalize(uSunDir);
    float lam = clamp(dot(N, L) * 0.6 + 0.4, 0.0, 1.0);
    // tự che bóng trong đám mây: bông phía khuất nắng và ở đáy tối hơn
    float occl = mix(0.35, 1.0, clamp(vInfo.y * 0.5 + 0.5, 0.0, 1.0));
    float hk = smoothstep(0.0, 0.9, vInfo.x);
    float sunAmt = lam * occl * mix(0.55, 1.0, hk);
    vec3 amb = mix(uAmbBot, uAmbTop, hk);
    vec3 col = amb + uSunCol * sunAmt;
    // viền bạc khi nhìn ngược nắng: ánh sáng xuyên qua mép mỏng
    float back = pow(max(dot(-vF, L), 0.0), 6.0);
    col += uSunCol * back * (1.0 - a) * 2.2 * smoothstep(0.3, 1.0, r) + uSunCol * back * 0.25;
    col *= 1.0 - uDark;
    // xa thì nhạt dần vào màu chân trời (không khí)
    col = mix(col, uHorizon, smoothstep(120.0, 380.0, vDist) * 0.6);
    gl_FragColor = vec4(col, a);
  }
`;

const rand = (() => { let s = 7351; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

/** Sinh danh sách bông cho 1 đám mây theo kiểu: trả [{x,y,z,r}] trong hệ toạ độ của đám mây (đáy y = 0). */
function shape(type, size) {
  const P = [];
  const add = (x, y, z, r) => P.push({ x, y: Math.max(y, r * 0.35), z, r });
  if (type === 'strato') {
    // mây tầng tích: lớp rộng, mỏng, nhiều cuộn
    const n = 26 + Math.floor(rand() * 14);
    for (let i = 0; i < n; i++) {
      const r = size * (0.16 + rand() * 0.16);
      add((rand() - 0.5) * size * 3.2, rand() * size * 0.25, (rand() - 0.5) * size * 1.6, r);
    }
  } else if (type === 'small') {
    const n = 5 + Math.floor(rand() * 5);
    for (let i = 0; i < n; i++) add((rand() - 0.5) * size * 1.2, rand() * size * 0.35, (rand() - 0.5) * size * 0.7, size * (0.22 + rand() * 0.18));
  } else {
    // mây tích (tower = mây tích tháp cao): đáy phẳng, các cột vồng lên, bông to ở thân, nhỏ dần lên đỉnh
    const tall = type === 'tower' ? 1.9 : 1;
    const towers = 2 + Math.floor(rand() * 3);
    for (let t = 0; t < towers; t++) {
      const cx = (rand() - 0.5) * size * 1.4, cz = (rand() - 0.5) * size * 0.8;
      const th = size * (0.45 + rand() * 0.55) * tall;
      const n = 6 + Math.floor(rand() * 6 * tall);
      for (let i = 0; i < n; i++) {
        const k = i / n;
        const spread = size * 0.5 * (1 - k * 0.6);
        const r = size * (0.34 - k * 0.16) * (0.75 + rand() * 0.5);
        add(cx + (rand() - 0.5) * spread, k * th, cz + (rand() - 0.5) * spread * 0.7, r);
      }
    }
    // chân mây: hàng bông dẹt nối các cột
    const nb = 6 + Math.floor(rand() * 5);
    for (let i = 0; i < nb; i++) add((rand() - 0.5) * size * 1.9, 0, (rand() - 0.5) * size * 0.9, size * (0.24 + rand() * 0.12));
  }
  return P;
}

export function createClouds(scene) {
  const TYPES = ['cumulus', 'cumulus', 'cumulus', 'tower', 'strato', 'small', 'small'];
  const clouds = [];
  let total = 0;
  for (let i = 0; i < 56; i++) {
    const type = TYPES[Math.floor(rand() * TYPES.length)];
    const size = type === 'small' ? 10 + rand() * 8 : 20 + rand() * 20;
    const puffs = shape(type, size);
    let top = 0;
    for (const p of puffs) top = Math.max(top, p.y + p.r);
    // độ phủ: mây có ngưỡng thấp luôn hiện, ngưỡng cao chỉ hiện khi trời u ám/mưa
    const cover = i < 34 ? rand() * 0.35 : 0.4 + rand() * 0.5;
    const ang = rand() * Math.PI * 2, rad = 20 + Math.sqrt(rand()) * 230;
    clouds.push({
      x: Math.cos(ang) * rad, z: Math.sin(ang) * rad - 30,
      y: (type === 'strato' ? 95 : 72) + rand() * 30,
      rot: rand() * Math.PI, puffs, top, cover, seed: rand(), sp: 0.7 + rand() * 0.8
    });
    total += puffs.length;
  }

  const geo = new THREE.InstancedBufferGeometry();
  const base = new THREE.PlaneGeometry(1, 1);
  geo.index = base.index;
  geo.setAttribute('position', base.getAttribute('position'));
  const aPuff = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4);
  const aInfo = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4);
  aPuff.setUsage(THREE.DynamicDrawUsage);
  aInfo.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPuff', aPuff);
  geo.setAttribute('aInfo', aInfo);
  geo.instanceCount = total;

  const uniforms = {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunCol: { value: new THREE.Color(1, 0.95, 0.85) },
    uAmbTop: { value: new THREE.Color(0.6, 0.68, 0.8) },
    uAmbBot: { value: new THREE.Color(0.4, 0.45, 0.52) },
    uHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) },
    uDark: { value: 0 },
    uCover: { value: 0.35 },
    uOpacity: { value: 1 }
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, fog: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  scene.add(mesh);

  // bông của mọi đám mây (toạ độ tương đối), tính lại vị trí thế giới mỗi khung hình
  const flat = [];
  clouds.forEach((c, ci) => c.puffs.forEach(p => {
    const cs = Math.cos(c.rot), sn = Math.sin(c.rot);
    flat.push({ c, lx: p.x * cs - p.z * sn, ly: p.y, lz: p.x * sn + p.z * cs, r: p.r, rel: p.y / c.top, seed: Math.abs(ci * 13.7 + p.x * 0.31 + p.z * 0.17) % 1, wx: 0, wy: 0, wz: 0, d: 0 });
  }));
  const order = flat.slice();
  const W = 560; // vùng quấn vòng khi mây trôi
  let drift = 0;

  return {
    mesh, uniforms,
    update(dt, camPos, windBoost = 1) {
      drift += dt * windBoost;
      const sd = uniforms.uSunDir.value;
      for (const c of clouds) {
        c.wx = ((c.x + drift * c.sp * 1.6 - camPos.x + W * 0.5) % W + W) % W - W * 0.5 + camPos.x;
        c.wz = c.z;
      }
      for (const f of flat) {
        f.wx = f.c.wx + f.lx; f.wy = f.c.y + f.ly; f.wz = f.c.wz + f.lz;
        const dx = f.wx - camPos.x, dy = f.wy - camPos.y, dz = f.wz - camPos.z;
        f.d = dx * dx + dy * dy + dz * dz;
      }
      order.sort((a, b) => b.d - a.d);
      const P = aPuff.array, I = aInfo.array;
      for (let i = 0; i < order.length; i++) {
        const f = order[i], o = i * 4;
        P[o] = f.wx; P[o + 1] = f.wy; P[o + 2] = f.wz; P[o + 3] = f.r;
        // bông nằm về phía mặt trời trong đám mây thì được chiếu sáng nhiều hơn
        const side = (f.lx * sd.x + (f.ly - f.c.top * 0.45) * sd.y + f.lz * sd.z) / (f.c.top * 0.7 + 4);
        I[o] = f.rel; I[o + 1] = Math.max(-1, Math.min(1, side)); I[o + 2] = f.seed; I[o + 3] = f.c.cover;
      }
      aPuff.needsUpdate = true;
      aInfo.needsUpdate = true;
    }
  };
}
