import { CAM_Y, DRAG, GRAV } from './constants.js';

let initialGfx = 1;
let initialDiff = 'easy';
// Kỷ lục Challenge tách theo độ khó; mức Dễ giữ khoá cũ để không mất kỷ lục đã có
const bestKey = d => (d === 'easy' ? 'axeBest3d' : 'axeBest3d_' + d);
function loadBest(d) {
  try {
    return +localStorage.getItem(bestKey(d)) || 0;
  } catch (e) {
    return 0;
  }
}
try {
  const savedGfx = localStorage.getItem('axeGfx3d');
  const savedDiff = localStorage.getItem('axeDiff3d');
  if (savedDiff === 'easy' || savedDiff === 'medium' || savedDiff === 'hard') initialDiff = savedDiff;
  if (savedGfx === '0' || savedGfx === '1' || savedGfx === '2') initialGfx = +savedGfx;
} catch (e) {}
let initialVeg = initialGfx === 0 ? 0.4 : 0.75;          // máy yếu (đồ hoạ Thấp) mặc định thưa hơn
try {
  const v = parseFloat(localStorage.getItem('axeVeg'));
  if (v >= 0.1 && v <= 1) initialVeg = v;
} catch (e) {}
const initialBest = loadBest(initialDiff);

/** Trạng thái dùng chung giữa các module. */
export const state = {
  best: initialBest,
  phase: 'load',
  gameMode: 'challenge',
  arcade: null, // trạng thái chế độ Arcade (đồng hồ, số bia vỡ, kỷ lục)
  challengeValid: true,
  // Độ khó (mọi chế độ): easy = vệt ngắm 100% + điểm rơi, medium = vệt 90% + ẩn điểm rơi, hard = vệt 50% + ẩn điểm rơi
  difficulty: initialDiff,
  lvl: 1,
  score: 0,
  lvlScore: 0,
  goal: 0,
  axesLeft: 0,
  streak: 0,
  cur: null,
  stuck: [],
  missed: [],
  chipsL: [],
  fx: [],
  shake: 0,
  hitstop: 0,
  tgRecoil: 0,
  tgWobble: { amp: 0, t: 0, freq: 28, dirX: 0, dirY: 0 },
  lastSpin: '',
  aim: null,
  settle: 0,
  time: 0,
  fdt: 0.016,
  tg: { z: -18, rs: 0, amp: 0, ampX: 0, spdX: 0.8, t: 0, y0: 0 }, // y0: độ cao mặt đất chỗ đặt bia
  map: 'lane', // 'lane' = đường mòn gốc, 'falls' = màn bên thác nước (stage.js)

  axeIdx: 0,
  tmIdx: 1,
  wtIdx: 1,
  gfxIdx: initialGfx,
  followCam: true,
  autoThrow: false,
  showHitbox: false,
  devMode: false,
  phys: { grav: GRAV, drag: DRAG, inertia: 1 },
  vegDensity: initialVeg, // mật độ thảm thực vật 0.1..1, chỉnh qua thanh trong Settings
  glare: 1, // hệ số độ chói (viền sáng ngược nắng), chỉnh qua thanh trong Settings

  photoMode: false,
  pmDrag: null,
  pmJoy: { active: false, x: 0, y: 0, id: null },
  pmCam: { pos: new THREE.Vector3(0, CAM_Y, 0), yaw: 0, pit: 0 },
  keys: {},

  thr: null,
  wp: -1,
  wy: 0,
  camDip: 0,
  targetFrontZ: 0.06,

  followPos: new THREE.Vector3(0, CAM_Y, 0),
  followLook: new THREE.Vector3(0, 1.9, -15)
};

export function cycleGfx() {
  state.gfxIdx = (state.gfxIdx + 1) % 3;
  try {
    localStorage.setItem('axeGfx3d', String(state.gfxIdx));
  } catch (e) {}
  return state.gfxIdx;
}

export function addScore(n) {
  state.score += n;
  state.lvlScore += n;
  if (state.gameMode === 'challenge' && state.challengeValid && !state.autoThrow && state.score > state.best) {
    state.best = state.score;
    try {
      localStorage.setItem(bestKey(state.difficulty), state.best);
    } catch (e) {}
  }
}

export const DIFFICULTIES = ['easy', 'medium', 'hard'];

export function cycleDifficulty() {
  state.difficulty = DIFFICULTIES[(DIFFICULTIES.indexOf(state.difficulty) + 1) % DIFFICULTIES.length];
  state.best = loadBest(state.difficulty);
  try {
    localStorage.setItem('axeDiff3d', state.difficulty);
  } catch (e) {}
  return state.difficulty;
}
