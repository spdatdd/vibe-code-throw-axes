import { CAM_Y, GRAPHICS_MODES, TIME_MODES } from './constants.js';
import { state } from './state.js';
import { createStoneTexture, createWoodTexture } from './textures.js';
import { createFlameMaterial, createSkyDome, makeToonMaterial, botwShaderUniforms } from './shaders.js';
import { setWeatherQuality, updateWeather, weatherGroup } from './weather.js';
import { createTerrainGeometry } from './terrain.js';
import { createClouds } from './clouds.js';

// ================= CẢNH 3D =================
export const R = new THREE.WebGLRenderer({ antialias: true });
R.setPixelRatio(Math.min(devicePixelRatio, 2));
R.shadowMap.enabled = true;
R.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(R.domElement);

export const scene = new THREE.Scene();
const SKY = 0xffc88a;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 25, 110);

export const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 420);
cam.position.set(0, CAM_Y, 0);
scene.add(cam);
scene.add(weatherGroup);

const skyDome = createSkyDome();
scene.add(skyDome.mesh);

export const terrainShaderUniforms = {
  uTime: { value: 0 },
  uRainF: { value: 0 },
  uSnowF: { value: 0 },
  uWindAmp: { value: 1.0 },
  uDayF: { value: 1.0 },
  // Ánh sáng nhân vào ảnh cây billboard (ảnh đã có sẵn sáng tối nên chỉ cần độ sáng tổng theo ngày/đêm, thời tiết)
  uTreeTint: { value: new THREE.Color(1, 1, 1) }
};

const hemi = new THREE.HemisphereLight(0xfff0d0, 0x6a4a2a, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe0b0, 0.8);
sun.position.set(-18, 22, -4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -22;
sun.shadow.camera.right = 22;
sun.shadow.camera.top = 24;
sun.shadow.camera.bottom = -24;
sun.shadow.camera.near = 2;
sun.shadow.camera.far = 150;
sun.shadow.bias = -0.0008;
sun.target.position.set(0, 0, -16);
scene.add(sun);
scene.add(sun.target);

export const M = (c, em = 0) => makeToonMaterial({ color: c, emissive: em, flatShading: true });

// Mặt đất chân thực: 1 mặt phẳng, trộn đất rừng (Poly Haven "Forest Ground 01") và đường đất nện
// ("Dirt Floor") theo toạ độ thế giới. Mép đường có nhiễu; mỗi texture lấy ở 2 tỉ lệ trộn theo nhiễu để giấu chỗ lặp.
const LANE_HALF_W = 2.5;
const LANE_Z = [-105, 15];
const groundTex = (file, isColor) => {
  const t = new THREE.TextureLoader().load(`assets/ground/${file}.webp`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(8, R.capabilities.getMaxAnisotropy());
  return t;
};
const groundMat = new THREE.MeshStandardMaterial({
  map: groundTex('forest_color'),
  normalMap: groundTex('forest_normal'),
  normalScale: new THREE.Vector2(1, 1),
  roughness: 0.96,
  metalness: 0
});
const groundUniforms = {
  uDirtMap: { value: groundTex('dirt_color') },
  uDirtNormal: { value: groundTex('dirt_normal') },
  uLane: { value: new THREE.Vector3(LANE_HALF_W, LANE_Z[0], LANE_Z[1]) },
  // chi tiết: lá khô (Poly Haven "Forest Leaves 04"), sỏi (Poly Haven "Rocks Ground 03")
  uLeafMap: { value: groundTex('leaves_color') },
  uLeafNormal: { value: groundTex('leaves_normal') },
  uGravelMap: { value: groundTex('gravel_color') },
  uGravelNormal: { value: groundTex('gravel_normal') },
  // thời tiết (dùng chung giá trị với cây/cỏ): mưa làm đất ướt + vũng nước, tuyết phủ trắng dần
  uRainF: terrainShaderUniforms.uRainF,
  uSnowF: terrainShaderUniforms.uSnowF
};
groundMat.onBeforeCompile = shader => {
  Object.assign(shader.uniforms, groundUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec2 aRiver;
      varying vec2 vRiver;
      varying vec2 vGround;
      varying float vGroundY;
      varying float vGroundNy;
      varying vec2 vGroundNxz;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      // toạ độ của chính địa hình (không phải thế giới): màn chơi khác có thể dời/xoay cả khu rừng (stage.js)
      vec4 gWorld = vec4(position, 1.0);
      // (x, -z): cùng chiều với UV của mặt phẳng nên khung tiếp tuyến của normal map vẫn đúng
      vGround = vec2(gWorld.x, -gWorld.z);
      vGroundY = gWorld.y;
      vRiver = aRiver;
      vec3 gWN = normalize(mat3(modelMatrix) * objectNormal);
      vGroundNy = gWN.y;
      vGroundNxz = gWN.xz;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec2 vGround;
      varying vec2 vRiver;
      varying float vGroundY;
      varying float vGroundNy;
      varying vec2 vGroundNxz;
      uniform sampler2D uDirtMap;
      uniform sampler2D uDirtNormal;
      uniform vec3 uLane;
      uniform sampler2D uLeafMap, uLeafNormal, uGravelMap, uGravelNormal;
      uniform float uRainF, uSnowF;
      float gLeafM, gGravM, gRut, gPud, gWet, gSnow, gLx;
      // tâm đường mòn uốn lượn, giống laneCenterX() trong terrain.js
      float gLaneX(float z) {
        float amp = 0.9 + 7.0 * (1.0 - smoothstep(-75.0, -34.0, z)) + 3.5 * smoothstep(6.0, 30.0, z);
        return amp * (sin(z * 0.07 + 0.9) * 0.75 + sin(z * 0.13 + 2.1) * 0.25);
      }
      float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float gNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float gFbm(vec2 p) { return gNoise(p) * 0.6 + gNoise(p * 2.7 + 3.1) * 0.3 + gNoise(p * 7.3 - 1.7) * 0.1; }
      vec2 gUvA, gUvB;
      float gMixAB, gLaneM, gTint;`)
    .replace('#include <map_fragment>', `
      vec2 gp = vGround;
      // texture thật phủ 2 m; tỉ lệ thứ 2 lớn hơn & lệch đi để không thấy ô lặp
      gUvA = gp / 2.0;
      gUvB = gp / 5.3 + vec2(0.37, 0.71);
      gMixAB = smoothstep(0.3, 0.7, gFbm(gp * 0.09));
      // đường ném: mép lượn nhẹ, hai đầu mờ dần
      gLx = gp.x - gLaneX(-gp.y);
      float edge = abs(gLx) + (gFbm(gp * vec2(0.9, 0.35)) - 0.5) * 0.9;
      float zIn = smoothstep(uLane.y - 4.0, uLane.y + 4.0, -gp.y) * (1.0 - smoothstep(uLane.z - 4.0, uLane.z + 4.0, -gp.y));
      gLaneM = (1.0 - smoothstep(uLane.x - 0.45, uLane.x + 0.35, edge)) * zIn;
      vec4 forestC = mix(texture2D(map, gUvA), texture2D(map, gUvB), gMixAB);
      vec4 dirtC = mix(texture2D(uDirtMap, gUvA * 0.97), texture2D(uDirtMap, gUvB), gMixAB);
      // đất trên đường tối & ẩm hơn một chút để không quá sáng như ảnh gốc
      dirtC.rgb = mix(vec3(dot(dirtC.rgb, vec3(0.3, 0.55, 0.15))), dirtC.rgb, 0.7) * vec3(0.7, 0.66, 0.62);
      // biến thiên lớn: chỗ nhiều rêu, chỗ đất khô
      gTint = gFbm(gp * 0.035 + 11.0);
      forestC.rgb *= mix(vec3(0.74, 0.88, 0.62), vec3(0.98, 0.98, 0.84), gTint);
      // đồi núi xa: phủ rừng thông sẫm, sườn dốc & đỉnh cao lộ đá xám
      float gHigh = smoothstep(4.0, 26.0, vGroundY);
      forestC.rgb = mix(forestC.rgb, vec3(0.12, 0.17, 0.09) * (0.8 + 0.5 * gTint), gHigh * 0.85);
      float gRock = max(smoothstep(0.82, 0.62, vGroundNy), smoothstep(55.0, 80.0, vGroundY + gFbm(gp * 0.05) * 14.0));
      // vách dốc: lấy texture theo mặt đứng (2 hướng chiếu) để không bị kéo sọc
      vec3 cA = texture2D(uGravelMap, vec2(gp.x, vGroundY) / 4.0).rgb;
      vec3 cB = texture2D(uGravelMap, vec2(gp.y, vGroundY) / 4.0 + 0.5).rgb;
      vec3 cliffT = mix(cA, cB, smoothstep(0.3, 0.7, abs(vGroundNxz.y) / (abs(vGroundNxz.x) + abs(vGroundNxz.y) + 1e-4)));
      vec3 rockC = mix(vec3(dot(dirtC.rgb, vec3(0.33))) * vec3(0.95, 0.97, 1.02) * 0.95,
        vec3(dot(cliffT, vec3(0.33))) * vec3(0.82, 0.84, 0.8) * (0.8 + 0.4 * gTint), smoothstep(0.7, 0.4, vGroundNy));
      forestC.rgb = mix(forestC.rgb, rockC, gRock * smoothstep(1.5, 6.0, vGroundY));
      // lá khô từng mảng trên nền rừng (không phủ đường ném, núi cao)
      gLeafM = smoothstep(0.42, 0.66, gFbm(gp * 0.11 + 3.0)) * (1.0 - gLaneM) * (1.0 - gHigh) * 0.9;
      vec4 leafC = texture2D(uLeafMap, gp / 1.5 + vec2(0.13, 0.57));
      leafC.rgb = mix(vec3(dot(leafC.rgb, vec3(0.3, 0.55, 0.15))), leafC.rgb, 0.6) * vec3(0.86, 0.82, 0.74);
      forestC.rgb = mix(forestC.rgb, leafC.rgb, gLeafM * 0.85);
      // sông (terrain.js): đáy sông sỏi đá phủ rêu tảo, bờ ướt sẫm màu có sỏi
      float gRvBank = vRiver.y * (1.0 - vRiver.x);
      gLeafM *= 1.0 - max(vRiver.x, vRiver.y);
      vec3 rvGrav = texture2D(uGravelMap, gp / 2.2 + vec2(0.31, 0.83)).rgb;
      vec3 bedC = mix(rvGrav * vec3(0.62, 0.66, 0.55), rvGrav * vec3(0.42, 0.5, 0.36), gFbm(gp * 0.3 + 4.0));
      forestC.rgb = mix(forestC.rgb, rvGrav * vec3(0.78, 0.74, 0.68), gRvBank * smoothstep(0.35, 0.8, vRiver.y + (gFbm(gp * 0.5) - 0.5) * 0.6));
      forestC.rgb *= 1.0 - 0.38 * gRvBank;
      forestC.rgb = mix(forestC.rgb, bedC, vRiver.x);
      // đường ném: sỏi dọc hai mép và từng mảng, hai vệt bánh xe lún, vũng nước khi mưa
      float laneEdge = smoothstep(uLane.x - 1.0, uLane.x - 0.1, abs(gLx));
      gGravM = gLaneM * clamp(laneEdge * 0.85 + smoothstep(0.6, 0.78, gFbm(gp * 0.23 + 7.0)), 0.0, 1.0);
      vec3 gravC = texture2D(uGravelMap, gp / 3.0 + vec2(0.71, 0.29)).rgb * vec3(0.8, 0.76, 0.72);
      dirtC.rgb = mix(dirtC.rgb, gravC, gGravM);
      float rutN = gFbm(gp * vec2(2.0, 0.25));
      gRut = exp(-pow((abs(gLx + (rutN - 0.5) * 0.25) - 0.85) / 0.16, 2.0)) * gLaneM * (1.0 - gGravM) * smoothstep(0.25, 0.5, gFbm(gp * vec2(0.3, 0.06) + 2.0));
      gWet = uRainF * (1.0 - uSnowF);
      gPud = smoothstep(0.6, 0.66, gFbm(gp * 0.2 + 21.0) + gRut * 0.25) * gLaneM * gWet;
      vec4 gC = mix(forestC, dirtC, gLaneM);
      // đất ướt sẫm màu khi mưa, vũng nước tối hơn nữa
      gC.rgb *= 1.0 - gWet * 0.38 - gPud * 0.3;
      // tuyết: phủ dần theo cường độ, chỗ dốc & đường ném (bị dẫm) ít hơn, lốm đốm theo nhiễu
      gSnow = smoothstep(0.15, 0.85, uSnowF * (1.25 - gLaneM * 0.45) + (gFbm(gp * 0.4 + 9.0) - 0.5) * 0.6) * smoothstep(0.55, 0.85, vGroundNy);
      gC.rgb = mix(gC.rgb, vec3(0.9, 0.93, 0.97), gSnow);
      diffuseColor *= gC;`)
    .replace('#include <fog_fragment>', `
      #ifdef USE_FOG
        // vũng nước phản chiếu bầu trời (giả lập, không cần env map)
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * 0.85, gPud * 0.55);
        // sương mù nhẹ hơn ở chỗ cao để dãy núi xa vẫn hiện mờ sau màn sương (phối cảnh không khí)
        float gFog = smoothstep(fogNear, fogFar * 3.4, fogDepth);
        gFog = mix(smoothstep(fogNear, fogFar, fogDepth), min(gFog, 0.66), smoothstep(6.0, 30.0, vGroundY));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, gFog);
      #endif`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.5, gWet);
      roughnessFactor = mix(roughnessFactor, 0.06, gPud);`)
    .replace('#include <normal_fragment_maps>', `
      vec3 nF = mix(texture2D(normalMap, gUvA).xyz, texture2D(normalMap, gUvB).xyz, gMixAB);
      nF = mix(nF, texture2D(uLeafNormal, gp / 1.5 + vec2(0.13, 0.57)).xyz, gLeafM);
      vec3 nD = mix(texture2D(uDirtNormal, gUvA * 0.97).xyz, texture2D(uDirtNormal, gUvB).xyz, gMixAB);
      nD = mix(nD, texture2D(uGravelNormal, gp / 3.0 + vec2(0.71, 0.29)).xyz, gGravM);
      vec3 mapN = mix(nF, nD, gLaneM) * 2.0 - 1.0;
      // vũng nước & tuyết phẳng mặt
      mapN = mix(mapN, vec3(0.0, 0.0, 1.0), max(gPud, gSnow * 0.8));
      mapN.xy *= normalScale;
      normal = perturbNormal2Arb(-vViewPosition, normal, mapN, faceDirection);`)
    // Ngoài vùng shadow map của mặt trời, mặt đất bị chiếu sáng 100% thành vệt trắng ở xa.
    // Mờ dần bóng thật sang "bóng tán rừng" giả: phần lớn bị che, lốm đốm nắng lọt qua tán lá.
    .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
      'directLight.color *= all( bvec2( directLight.visible, receiveShadow ) ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;',
      `{
        float gSh = getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] );
        vec3 gSc = vDirectionalShadowCoord[ i ].xyz / vDirectionalShadowCoord[ i ].w;
        float gIn = smoothstep(0.0, 0.18, min(min(gSc.x, 1.0 - gSc.x), min(gSc.y, 1.0 - gSc.y))) * step(gSc.z, 1.0);
        float gDap = smoothstep(0.56, 0.74, gFbm(gp * 0.21 + 5.0));
        float gCanopy = mix(mix(0.2, 0.95, gDap), mix(0.35, 1.0, gDap), max(gLaneM, max(vRiver.x, vRiver.y)));
        gCanopy = mix(gCanopy, 1.0, smoothstep(8.0, 25.0, vGroundY));
        directLight.color *= mix(gCanopy, gSh, gIn);
      }`));
};
groundMat.customProgramCacheKey = () => 'real_ground';

// Lưới địa hình (terrain.js): đường ném & chỗ đứng phẳng y = 0, gồ ghề - đồi - núi xa dần
const groundGeo = createTerrainGeometry();
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.receiveShadow = true;
scene.add(ground);
export const groundMesh = ground;

const sunBall = new THREE.Mesh(new THREE.SphereGeometry(12, 20, 16), new THREE.MeshBasicMaterial({ color: 0xfff3c4, fog: false }));
scene.add(sunBall);

const moonBall = new THREE.Mesh(new THREE.SphereGeometry(9, 20, 16), new THREE.MeshBasicMaterial({ color: 0xe6efff, fog: false }));
scene.add(moonBall);

// Bầu trời sao (~350 ngôi sao hiện dần vào ban đêm)
const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.1, transparent: true, opacity: 0, fog: false });
{
  const sp = [];
  for (let i = 0; i < 350; i++) {
    const th = Math.random() * Math.PI * 2;
    const ph = Math.random() * Math.PI * 0.42 + 0.05;
    const r = 145;
    sp.push(r * Math.cos(ph) * Math.cos(th), r * Math.sin(ph) + 8, r * Math.cos(ph) * Math.sin(th));
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  scene.add(new THREE.Points(sg, starMat));
}

// 2 đống lửa trại (bonfire) hai bên bia để thắp sáng đích
export const bonfires = [];
{
  const stoneM = makeToonMaterial({ map: createStoneTexture('#5e625e'), flatShading: true });
  const logM = makeToonMaterial({ map: createWoodTexture('#4e2e16'), flatShading: true });
  const f1M = createFlameMaterial(false);
  const f2M = createFlameMaterial(true);
  const bfColM = new THREE.MeshBasicMaterial({ color: 0x9e7bff, transparent: true, opacity: 0.45, depthWrite: false, wireframe: true });
  const stG = new THREE.DodecahedronGeometry(0.14, 0);
  const lgG = new THREE.CylinderGeometry(0.06, 0.07, 0.72, 6);
  const flG = new THREE.ConeGeometry(0.24, 0.75, 6);
  const bfColG = new THREE.BoxGeometry(1.04, 0.85, 1.04);

  for (const side of [-1, 1]) {
    const bf = new THREE.Group();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const st = new THREE.Mesh(stG, stoneM);
      st.position.set(Math.cos(a) * 0.38, 0.08, Math.sin(a) * 0.38);
      st.castShadow = st.receiveShadow = true;
      bf.add(st);
    }
    for (let i = 0; i < 4; i++) {
      const lg = new THREE.Mesh(lgG, logM);
      lg.position.y = 0.12;
      lg.rotation.set(Math.PI / 2 - 0.22, i * Math.PI / 2, 0);
      lg.castShadow = lg.receiveShadow = true;
      bf.add(lg);
    }
    const f1 = new THREE.Mesh(flG, f1M);
    f1.position.y = 0.42;
    const f2 = new THREE.Mesh(flG, f2M);
    f2.position.y = 0.38;
    f2.scale.set(0.62, 0.82, 0.62);
    const lt = new THREE.PointLight(0xff8c32, 0, 15);
    lt.position.set(0, 1.1, 0);
    const bfCol = new THREE.Mesh(bfColG, bfColM);
    bfCol.position.y = 0.425;
    bfCol.visible = state.showHitbox;
    bfCol.userData = { isCollider: true };
    bf.add(f1, f2, lt, bfCol);
    bf.position.set(side * 3.25, 0, -14.4);
    scene.add(bf);
    bonfires.push({ g: bf, f1, f2, lt, side, ph: side > 0 ? 1.7 : 0 });
  }
}

// Mây 3D dạng khối (clouds.js): cụm bông hình cầu xếp thành mây tích, mây tháp, mây tầng
const clouds3d = createClouds(scene);
const _cSun = new THREE.Color(), _cOrange = new THREE.Color(1, 0.6, 0.36), _cWhite = new THREE.Color(1, 0.96, 0.88), _cMoon = new THREE.Color(0.16, 0.19, 0.27);

export function fit() {
  R.setSize(innerWidth, innerHeight);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
}

const SKY_DAY = new THREE.Color(0x8edbff);
const SKY_SUNSET = new THREE.Color(0xff9b66);
const SKY_NIGHT = new THREE.Color(0x0c1428);
const _skyC = new THREE.Color();
const FOG_FOREST = new THREE.Color(0.30, 0.38, 0.33);
const _fogForest = new THREE.Color();
const _wtCol = new THREE.Color();
const _treeSun = new THREE.Color();
const _zenithDay = new THREE.Color(0x2b7de9);
const _zenithNight = new THREE.Color(0x050914);
let skyT = 0;

const _sunV = new THREE.Vector3(), _moonV = new THREE.Vector3();
/** Hướng mặt trời/trăng đang thấy trên bầu trời (dùng cho mây, phản chiếu nước). */
export const skySunDir = new THREE.Vector3(0, 1, 0);
export function updateAtmosphere(dt) {
  skyT += dt;
  const w = updateWeather(dt, cam.position);
  const mode = TIME_MODES[state.tmIdx].k;
  const ang = mode === 'day' ? Math.PI / 2 : mode === 'night' ? -Math.PI / 2 : skyT * 0.045 + 0.55;
  const sy = Math.sin(ang) + (mode === 'auto' ? 0.28 : 0);
  const cx = Math.cos(ang);

  // Mặt trời/trăng là HƯỚNG trên bầu trời: đặt theo camera (rất xa) để luôn trùng quầng sáng của vòm trời,
  // tránh thấy 2 mặt trời khi camera đi xa gốc toạ độ (quả cầu cố định vs quầng theo hướng)
  _sunV.set(-72 - 36 * cx, 62 * sy + 14, -42 + 18 * cx).normalize();
  _moonV.set(72 + 36 * cx, -62 * sy + 14, -42 - 18 * cx).normalize();
  sunBall.position.copy(cam.position).addScaledVector(_sunV, 370);
  moonBall.position.copy(cam.position).addScaledVector(_moonV, 370);
  const clearSky = Math.max(0, 1 - (w.rainF * 0.9 + w.fogF * 0.95 + w.snowF * 0.65));
  sunBall.visible = sy > -0.15 && clearSky > 0.25;
  moonBall.visible = sy < 0.15 && clearSky > 0.25;

  if (sy >= 0.15) {
    _skyC.copy(SKY_SUNSET).lerp(SKY_DAY, Math.min(1, (sy - 0.15) / 0.45));
  } else if (sy > -0.15) {
    _skyC.copy(SKY_NIGHT).lerp(SKY_SUNSET, (sy + 0.15) / 0.3);
  } else {
    _skyC.copy(SKY_NIGHT);
  }

  const dayF = Math.max(0, Math.min(1, (sy + 0.15) / 0.5));
  const wtSkyScale = 0.35 + 0.65 * dayF;
  if (w.rainF > 0.001) {
    _wtCol.copy(w.SKY_RAIN).multiplyScalar(wtSkyScale);
    _skyC.lerp(_wtCol, w.rainF * 0.78);
  }
  if (w.snowF > 0.001) {
    _wtCol.copy(w.SKY_SNOW).multiplyScalar(0.4 + 0.6 * dayF);
    _skyC.lerp(_wtCol, w.snowF * 0.65);
  }
  if (w.fogF > 0.001) {
    _wtCol.copy(w.SKY_FOG).multiplyScalar(0.38 + 0.62 * dayF);
    _skyC.lerp(_wtCol, w.fogF * 0.85);
  }
  if (w.lightning > 0.01) {
    _skyC.lerp(w.SKY_BOLT, w.lightning * 0.55);
  }

  scene.background.copy(_skyC);
  // sương rừng: tối và ngả xanh rêu hơn bầu trời (hơi ẩm dưới tán cây)
  _fogForest.copy(FOG_FOREST).multiplyScalar(0.3 + 0.7 * dayF * (1 - w.rainF * 0.4));
  scene.fog.color.copy(_skyC).multiplyScalar(0.62).lerp(_fogForest, 0.45);
  scene.fog.near = 25 - w.rainF * 9 - w.snowF * 7 - w.fogF * 19;
  scene.fog.far = 110 - w.rainF * 32 - w.snowF * 25 - w.fogF * 68;

  // Cập nhật shader bầu trời & mặt đất
  skyDome.mesh.position.copy(cam.position);
  skyDome.uniforms.uHorizonColor.value.copy(_skyC);
  skyDome.uniforms.uZenithColor.value.copy(_skyC).lerp(
    dayF > 0.35 ? _zenithDay : _zenithNight,
    0.58 * (1 - w.fogF * 0.7)
  );
  skyDome.uniforms.uSunDir.value.copy(sy >= 0 ? _sunV : _moonV);
  skySunDir.copy(skyDome.uniforms.uSunDir.value);
  skyDome.uniforms.uSunColor.value.setHex(sy >= 0 ? 0xffe4a0 : 0xc8dcff);
  skyDome.uniforms.uSunGlow.value = sy >= 0 ? 0.85 : 0.42;
  skyDome.uniforms.uOvercast.value = Math.min(1, w.rainF * 0.85 + w.fogF * 0.9 + w.snowF * 0.5);
  skyDome.uniforms.uLightning.value = w.lightning;

  terrainShaderUniforms.uTime.value = skyT;
  terrainShaderUniforms.uRainF.value = w.rainF;
  terrainShaderUniforms.uSnowF.value = w.snowF;

  const lightDim = 1 - w.rainF * 0.42 - w.fogF * 0.32 - w.snowF * 0.15;
  const boltBoost = w.lightning * 1.15;
  hemi.intensity = (0.35 + 0.65 * dayF) * lightDim + boltBoost * 0.65;
  sun.intensity = (0.15 + 0.75 * dayF) * (1 - w.rainF * 0.65 - w.fogF * 0.55 - w.snowF * 0.3) + boltBoost;
  botwShaderUniforms.uBotwRimStrength.value = ((0.10 + 0.20 * dayF) * lightDim + boltBoost * 0.15) * state.glare;
  botwShaderUniforms.uBotwSunColor.value.setHex(sy >= 0 ? (dayF > 0.55 ? 0xfff5dc : 0xffb878) : 0x9ec4ff);
  terrainShaderUniforms.uWindAmp.value = 1 + w.rainF * 1.15 + w.snowF * 0.35;
  terrainShaderUniforms.uDayF.value = dayF;
  _treeSun.copy(sun.color).multiplyScalar(0.5 * sun.intensity);
  terrainShaderUniforms.uTreeTint.value.copy(hemi.color).multiplyScalar(0.6 * hemi.intensity).add(_treeSun);
  sun.target.position.set(0, 0, state.tg.z * 0.65);
  // Đặt nguồn sáng xa gấp đôi theo cùng hướng để ngọn cây cao (tới ~40m) vẫn nằm trong vùng đổ bóng
  sun.position.set(-36 - 20 * cx, Math.max(20, 52 * sy), sun.target.position.z + 24);
  starMat.opacity = Math.max(0, Math.min(1, (-0.05 - sy) / 0.35)) * Math.max(0, 1 - w.rainF - w.fogF - w.snowF * 0.7);
  {
    const cu = clouds3d.uniforms;
    cu.uSunDir.value.copy(skySunDir);
    if (sy >= 0) _cSun.copy(_cOrange).lerp(_cWhite, Math.min(1, Math.max(0, (sy - 0.1) / 0.5))).multiplyScalar(0.9 * dayF);
    else _cSun.copy(_cMoon);
    _cSun.multiplyScalar(1 - w.rainF * 0.75 - w.fogF * 0.5 - w.snowF * 0.4);
    cu.uSunCol.value.copy(_cSun);
    cu.uAmbTop.value.copy(_skyC).lerp(_cWhite, 0.45 * dayF).multiplyScalar(0.85);
    cu.uAmbBot.value.copy(_skyC).lerp(_cWhite, 0.2 * dayF).multiplyScalar(0.68);
    cu.uHorizon.value.copy(_skyC);
    cu.uDark.value = w.rainF * 0.3;
    cu.uCover.value = Math.min(1, 0.4 + w.rainF * 0.6 + w.snowF * 0.45 + w.fogF * 0.3);
    clouds3d.update(dt, cam.position, 1 + w.rainF * 1.3 + w.snowF * 0.25);
  }

  const nightF = Math.max(0, Math.min(1, (-0.05 - sy) / 0.25));
  for (const bf of bonfires) {
    bf.g.position.z = state.tg.z + 0.6;
    const fl = 0.85 + Math.sin(skyT * 15 + bf.ph) * 0.18 + Math.cos(skyT * 23 + bf.ph) * 0.12;
    const lit = nightF > 0.02;
    bf.f1.visible = bf.f2.visible = lit;
    if (lit) {
      bf.f1.scale.set(1, fl * nightF, 1);
      bf.f2.scale.set(0.62, 0.75 * fl * nightF, 0.62);
      bf.f1.material.uniforms.uTime.value = skyT + bf.ph;
      bf.f1.material.uniforms.uIntensity.value = nightF;
      bf.f2.material.uniforms.uTime.value = skyT + bf.ph;
      bf.f2.material.uniforms.uIntensity.value = nightF;
    }
    bf.lt.intensity = lit && bonfireLightsEnabled ? 1.4 * nightF * fl : 0;
  }
}

let bonfireLightsEnabled = true;

export function applyGraphics(idx = state.gfxIdx) {
  const cfg = GRAPHICS_MODES[idx] || GRAPHICS_MODES[1];
  R.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap));
  const useShadow = cfg.shadowSize > 0;
  R.shadowMap.enabled = useShadow;
  R.shadowMap.type = cfg.softShadow ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  sun.castShadow = useShadow;
  if (useShadow && sun.shadow.mapSize.x !== cfg.shadowSize) {
    sun.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
    if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
  }
  R.shadowMap.needsUpdate = true;
  bonfireLightsEnabled = cfg.bonfireLight;
  setWeatherQuality(cfg.weatherScale);
  fit();
}

applyGraphics(state.gfxIdx);
