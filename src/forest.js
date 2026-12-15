// Cây rừng nguyên sinh chân thực: render từ model Poly Haven (CC0) trong Blender thành ảnh nền trong suốt,
// trong game mỗi cây là 1 tấm billboard xoay quanh trục đứng về phía camera (pass bóng xoay về phía mặt trời),
// nên 400+ cây vẫn chỉ tốn vài draw call và vài tam giác/cây.
import { terrainShaderUniforms } from './scene.js';

/**
 * Kích thước khung ảnh render (m): w × h, base = khoảng ảnh nằm dưới gốc cây,
 * cx = độ lệch thân cây so với tâm ảnh. Lấy từ lần render trong Blender.
 */
export const TREE_BILLBOARDS = [
  { file: 'fir_a', w: 6.701, h: 19.493, base: 0.195, cx: -0.048 },
  { file: 'fir_b', w: 5.881, h: 14.477, base: 0.145, cx: -0.242 },
  { file: 'fir_c', w: 6.543, h: 14.956, base: 0.15, cx: -0.406 },
  { file: 'pine_a', w: 7.87, h: 20.986, base: 0.21, cx: -0.31 },
  { file: 'pine_b', w: 7.424, h: 15.328, base: 0.153, cx: -0.071 },
  { file: 'pine_c', w: 7.906, h: 18.07, base: 0.181, cx: -0.523 },
  { file: 'jacaranda', w: 25.15, h: 20.041, base: 0.2, cx: 0.712 }
];

/** Cụm cỏ dại thật (Poly Haven "Grass Medium 01", CC0) ghép & render cùng cách với cây; ảnh ở assets/grass. */
export const GRASS_BILLBOARDS = [
  { file: 'grass_a', w: 0.48, h: 0.375, base: 0.004, cx: 0 },
  { file: 'grass_b', w: 0.402, h: 0.415, base: 0.004, cx: 0 },
  { file: 'grass_c', w: 0.634, h: 0.356, base: 0.004, cx: 0 }
];

const loader = new THREE.TextureLoader();

const BILLBOARD_VERTEX = `
  // Mesh đặt tại gốc toạ độ nên modelViewMatrix = viewMatrix. Dùng modelViewMatrix vì three r128
  // không truyền viewMatrix cho MeshDepthMaterial (pass đổ bóng).
  vec3 bbBase = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float bbS = length(instanceMatrix[0].xyz);
  // Lật ngang ngẫu nhiên theo vị trí để cùng một ảnh trông như nhiều cây khác nhau
  float bbFlip = fract(sin(dot(bbBase.xz, vec2(12.9898, 78.233))) * 43758.5453) > 0.5 ? -1.0 : 1.0;
  // Trục ngang của camera đang render (camera chính hoặc camera bóng của mặt trời), chiếu lên mặt đất
  vec3 bbRight = vec3(modelViewMatrix[0][0], modelViewMatrix[1][0], modelViewMatrix[2][0]);
  bbRight.y = 0.0;
  bbRight = length(bbRight) > 1e-4 ? normalize(bbRight) : vec3(1.0, 0.0, 0.0);
  float bbH = uBB.y * bbS;
  float bbY = position.y;
  // Gió: ngọn đung đưa, gốc đứng yên
  float bbPh = bbBase.x * 0.37 + bbBase.z * 0.29;
  float bbSway = sin(uBBTime * 1.1 * (1.0 + (uBBWind - 1.0) * 0.55) + bbPh) * uBBSway * uBBWind * bbH * bbY * bbY;
  vec3 bbWorld = bbBase
    + bbRight * (bbFlip * (position.x * uBB.x - uBB.z) * bbS + bbSway)
    + vec3(0.0, bbY * bbH - uBB.w * bbS, 0.0);
  vec4 mvPosition = modelViewMatrix * vec4(bbWorld, 1.0);
  gl_Position = projectionMatrix * mvPosition;
`;

function patchBillboard(mat, bbUniform, tint, sway) {
  mat.onBeforeCompile = shader => {
    shader.uniforms.uBB = bbUniform;
    shader.uniforms.uBBSway = sway;
    shader.uniforms.uBBTime = terrainShaderUniforms.uTime;
    shader.uniforms.uBBWind = terrainShaderUniforms.uWindAmp;
    if (tint) shader.uniforms.uTreeTint = terrainShaderUniforms.uTreeTint;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec4 uBB;
        uniform float uBBTime;
        uniform float uBBWind;
        uniform float uBBSway;`)
      .replace('#include <project_vertex>', BILLBOARD_VERTEX);
    if (tint) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uTreeTint;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          diffuseColor.rgb *= uTreeTint;`);
    }
  };
  mat.customProgramCacheKey = () => 'tree_billboard_' + (tint ? 'color' : 'depth');
}

/**
 * Tạo InstancedMesh billboard cho một loài cây/cụm cỏ (count bản sao), kèm vật liệu bóng cắt theo alpha.
 * opts.dir: thư mục ảnh trong assets; opts.sway: biên độ gió (theo chiều cao); opts.castShadow;
 * opts.brightness: nhân độ sáng (ảnh cỏ render tối hơn trong game).
 */
export function createTreeBillboardMesh(spec, count, opts = {}) {
  const { dir = 'trees', sway: swayAmp = 0.012, castShadow = true, brightness = 1 } = opts;
  const tex = loader.load(`assets/${dir}/${spec.file}.webp`);
  tex.anisotropy = 4;
  const bb = { value: new THREE.Vector4(spec.w, spec.h, spec.cx, spec.base) };
  const sway = { value: swayAmp };

  const geo = new THREE.PlaneGeometry(1, 1);
  geo.translate(0, 0.5, 0); // gốc ở cạnh dưới giữa ảnh

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    color: new THREE.Color(brightness, brightness, brightness),
    alphaTest: 0.42,
    side: THREE.DoubleSide
  });
  mat.alphaToCoverage = true;
  patchBillboard(mat, bb, true, sway);

  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: tex,
    alphaTest: 0.42,
    side: THREE.DoubleSide
  });
  patchBillboard(depthMat, bb, false, sway);

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.customDepthMaterial = depthMat;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}
