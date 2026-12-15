import { $, ov, AXES, AXE_TYPES, GRAPHICS_MODES, POWER_SPEED, TR_R, TIME_MODES, WEATHER_MODES } from './constants.js';
import { state, addScore, cycleGfx, cycleDifficulty } from './state.js';
import { setVegDensity } from './vegetation.js';
import { setStage } from './stage.js';
import { FALLS_SPOT as FALLS, fallsTarget, terrainHeight } from './terrain.js';
import { tr } from './i18n.js';
import { applyGraphics, scene, cam } from './scene.js';
import { getRailMaxAmpX, setTargetModel, setTargetRail, T, TR, standGrp, standPost, cartWheels } from './assets.js';
import { applyDevMode, canAim, show, toggleFollow, toggleTime, toggleWeather, updAxeBtn, updHUD } from './hud.js';
import { togglePhoto } from './photo.js';
import { clearLastRec, finishRec, pushRecFrame, stopReplay } from './replay.js';
import { autoFire, launch, stepAxe, stepChips } from './physics.js';
import { refreshReadyAxe, shiftTrailPoint } from './render.js';
import { arcadeThrowDone, clearArcade, commitArcadeBest, startArcadeRun, updateArcade } from './arcade.js';

const MAX_LEVEL = 10;
// Màn 1-4 tăng dần 100/150/200/250; màn 5 cần 200 điểm, từ màn 6 trở đi chỉ cần 150.
const levelGoal = n => (n >= 6 ? 150 : n >= 5 ? 200 : 100 + 50 * (n - 1));
// Khoảng cách bia (m) của từng màn — dùng chung cho startLevel và nhãn màn chơi.
const levelDist = n => (n === 2 ? 18.9 + state.targetFrontZ
  : n === 4 ? 21.9 + state.targetFrontZ
  : Math.min(12 + 3 * n, 32));

// Màn bên thác nước: chỗ đứng cố định trên bờ sông; mỗi level bia đặt ở một vị trí khác (bờ gần, bờ bên kia sông,
// gần thác...), đứng yên trên mặt đất (không có đường ray). [ngang phải, dọc (âm = phía trước)] theo hướng nhìn gốc.

/** Đặt khu rừng (stage) cho level n: màn thác thì quay người chơi về phía bia; trả khoảng cách & độ cao đất chỗ bia. */
function placeStage(n) {
  if (state.map !== 'falls') {
    setStage(null);
    return null;
  }
  const t = fallsTarget(n);
  const dx = t.x - FALLS.x, dz = t.z - FALLS.z;
  setStage({ x: FALLS.x, z: FALLS.z, yaw: Math.atan2(-dx, -dz) });
  const tx = FALLS.x + dx, tz = FALLS.z + dz;
  return { dist: Math.hypot(dx, dz), y0: terrainHeight(tx, tz) - terrainHeight(FALLS.x, FALLS.z) };
}

// ================= ĐIỀU KHIỂN MÀN CHƠI =================
export function clearStuck() {
  for (const s of state.stuck) TR.remove(s.piv || s.m);
  state.stuck = [];
  for (const g of state.gouges || []) TR.remove(g);
  state.gouges = [];
  for (const m of state.missed) scene.remove(m);
  state.missed = [];
}

export function startLevel(n) {
  if (n === 1 && state.gameMode === 'challenge') {
    state.score = 0;
    state.challengeValid = !state.autoThrow && state.map !== 'falls'; // kỷ lục chỉ tính cho màn gốc
  }
  if (state.gameMode === 'arcade') state.gameMode = 'practice';
  if (state.gameMode !== 'challenge') state.challengeValid = false;
  clearArcade();
  state.arcade = null;
  T.visible = standGrp.visible = true;
  state.lvl = n;
  state.lvlScore = 0;
  state.axesLeft = AXES;
  state.streak = 0;
  if (state.cur) {
    scene.remove(state.cur.g);
    state.cur = null;
  }
  clearStuck();
  state.aim = null;
  stopReplay();
  clearLastRec();
  $('repBar').style.display = 'none';
  $('rp').style.display = 'none';

  setTargetModel(n);
  state.goal = levelGoal(n);
  const stg = placeStage(n);
  state.tg.z = stg ? -stg.dist : -levelDist(n);
  state.tg.y0 = stg ? stg.y0 : 0;
  state.tg.t = 0;
  TR.rotation.z = 0;
  state.tg.rs = n < 2 ? 0 : (0.5 + 0.35 * (n - 2)) * (n % 2 ? 1 : -1);
  state.tg.amp = n === 3 ? 0.4 : 0;
  state.tg.ampX = n < 4 || stg ? 0 : getRailMaxAmpX();
  state.tg.spdX = n < 4 || stg ? 0 : Math.min(0.45 + 0.08 * (n - 4), 0.95);
  setTargetRail(state.tg.ampX, state.tg.z);
  const rng = $('distRng');
  if (rng) rng.value = Math.round(-state.tg.z * 10) / 10;
  state.tgRecoil = 0;
  state.tgWobble.amp = 0;
  state.tgWobble.t = 0;
  T.rotation.set(0, 0, 0);
  standPost.rotation.set(0, 0, 0);
  state.lastSpin = '';
  state.settle = 0;
  const pi = $('pow')?.firstElementChild;
  const ei = $('elv')?.firstElementChild;
  if (pi) pi.style.height = '0%';
  if (ei) ei.style.height = '0%';
  state.phase = 'play';
  ov.classList.add('hide');
  updHUD();
}

function levelTag(n) {
  if (state.map === 'falls') {
    // Màn thác nước: không có đường ray, khoảng cách theo vị trí bia đã đặt sẵn
    const p = fallsTarget(n);
    const d = Math.round(Math.hypot(p.x - FALLS.x, p.z - FALLS.z));
    return `${d}m · ${tr(n === 1 ? 'tagStatic' : n === 2 ? 'tagSpin' : 'tagSpinV')}`;
  }
  const dist = Math.round(levelDist(n));
  if (n === 1) return `${dist}m · ${tr('tagStatic')}`;
  if (n === 2) return `${dist}m · ${tr('tagSpin')}`;
  if (n === 3) return `${dist}m · ${tr('tagSpinV')}`;
  return `${dist}m · ${tr('tagRail')}`;
}

function restartCurrentMode() {
  if (state.gameMode === 'arcade') { startArcade(); return; }
  state.score = 0;
  startLevel(state.gameMode === 'challenge' ? 1 : state.lvl);
}

export function showLevelSelect(onBack = showMenu) {
  state.phase = 'menu';
  state.gameMode = 'practice';
  ov.innerHTML = '';
  const h = document.createElement('h1');
  h.textContent = tr('practiceTitle');
  const p = document.createElement('p');
  p.textContent = tr('practiceSub');

  // Chọn màn chơi: rừng (gốc) hoặc thác nước
  const maps = document.createElement('div');
  maps.className = 'map-tabs';
  for (const [key, label] of [['lane', tr('mapForest')], ['falls', tr('mapFalls')]]) {
    const t = document.createElement('button');
    t.textContent = label;
    t.className = 'map-tab' + (state.map === key ? ' cur' : '');
    t.onclick = () => { if (state.map !== key) { state.map = key; showLevelSelect(onBack); } };
    maps.append(t);
  }

  const grid = document.createElement('div');
  grid.className = 'lvl-grid';
  for (let n = 1; n <= MAX_LEVEL; n++) {
    const b = document.createElement('button');
    b.className = 'lvl-btn' + (n === state.lvl ? ' cur' : '');
    const goal = levelGoal(n);
    b.innerHTML = `<b>${tr('level')} ${n}</b><span>${levelTag(n)}</span><small>🎯 ${goal}</small>`;
    b.onclick = () => {
      state.gameMode = 'practice';
      state.score = 0;
      startLevel(n);
    };
    grid.append(b);
  }

  const back = document.createElement('button');
  back.textContent = tr('back');
  back.style.background = '#5a3a1c';
  back.onclick = onBack;

  ov.append(h, p, maps, grid, back);
  ov.classList.remove('hide');
}

export function showMenu() {
  state.phase = 'menu';
  if (state.gameMode === 'arcade') {
    clearArcade();
    state.arcade = null;
    state.gameMode = 'challenge';
    T.visible = standGrp.visible = true;
    T.position.set(0, 1.9, state.tg.z);
    standGrp.position.set(0, 0, state.tg.z - 0.32);
  }
  document.title = tr('docTitle');
  applyDevMode();
  const axeLabel = () => {
    const cfg = AXE_TYPES[state.axeIdx] || AXE_TYPES[0];
    const prefix = tr('axeTypePrefix').replace(/^[^\p{L}\p{N}]+/u, '');
    const name = tr('axe_' + cfg.key).replace(/^[^\p{L}\p{N}]+/u, '');
    return `<span class="menu-ico">${cfg.iconHtml}</span><span>${prefix}${name}</span>`;
  };
  const axeBtn = {
    html: axeLabel(),
    bg: '#b45309',
    fn: btn => {
      state.axeIdx = (state.axeIdx + 1) % AXE_TYPES.length;
      updAxeBtn();
      refreshReadyAxe();
      btn.innerHTML = axeLabel();
    }
  };
  const diffText = () => tr('diffLabel') + tr('diff_' + state.difficulty);
  const diffBtn = {
    text: diffText(),
    bg: '#7c2d12',
    fn: btn => { cycleDifficulty(); btn.textContent = diffText(); }
  };
  const settingsBtn = { text: tr('settings'), bg: '#0f766e', fn: () => showSettings(showMenu) };
  const extra = [diffBtn, axeBtn, settingsBtn];
  show(
    tr('gameTitle'),
    '',
    tr('challengeBtn'),
    () => { state.map = 'lane'; state.gameMode = 'challenge'; state.score = 0; startLevel(1); },
    tr('practiceBtn'),
    () => { if (state.map !== 'falls') state.map = 'lane'; showLevelSelect(showMenu); },
    false,
    [
      { text: tr('fallsBtn'), bg: '#0369a1', fn: () => { state.map = 'falls'; state.gameMode = 'challenge'; state.score = 0; startLevel(1); } },
      { text: tr('arcadeBtn'), bg: '#be123c', fn: startArcade },
      ...extra
    ]
  );
}

function showSettings(onBack = () => { state.phase = 'play'; togglePause(); }) {
  const wtObj = () => WEATHER_MODES[state.wtIdx] || WEATHER_MODES[0];
  const tmObj = () => TIME_MODES[state.tmIdx] || TIME_MODES[0];
  const gfxObj = () => GRAPHICS_MODES[state.gfxIdx] || GRAPHICS_MODES[1];
  const wtText = () => `${wtObj().icon} ${tr('weatherLabel')}${tr('wt_' + wtObj().k)}`;
  const tmText = () => `${tmObj().icon} ${tr('timeLabel')}${tr('tm_' + tmObj().k)}`;
  const gfxText = () => `${tr('gfxLabel')}${tr('gfx_' + gfxObj().k)}`;
  const followText = () => tr('followAxe') + (state.followCam ? tr('on') : tr('off'));

  // Thanh tùy chỉnh độ chói (cường độ viền sáng ngược nắng của ánh nắng)
  const glareRow = document.createElement('div');
  glareRow.className = 'slider-row';
  const glareTxt = document.createElement('span');
  const syncGlareTxt = () => { glareTxt.textContent = tr('glareLabel') + state.glare.toFixed(2); };
  syncGlareTxt();
  const glareRng = document.createElement('input');
  glareRng.type = 'range';
  glareRng.min = '0';
  glareRng.max = '2';
  glareRng.step = '0.05';
  glareRng.value = String(state.glare);
  glareRng.oninput = e => { state.glare = +e.target.value; syncGlareTxt(); };
  glareRow.append(glareTxt, glareRng);

  // Thanh mật độ thảm thực vật (cây, cỏ, dương xỉ, bụi, hoa, cành khô)
  const vegRow = document.createElement('div');
  vegRow.className = 'slider-row';
  const vegTxt = document.createElement('span');
  const syncVegTxt = () => { vegTxt.textContent = tr('vegLabel') + Math.round(state.vegDensity * 100) + '%'; };
  syncVegTxt();
  const vegRng = document.createElement('input');
  vegRng.type = 'range';
  vegRng.min = '0.1';
  vegRng.max = '1';
  vegRng.step = '0.05';
  vegRng.value = String(state.vegDensity);
  vegRng.oninput = e => { setVegDensity(+e.target.value); syncVegTxt(); };
  vegRow.append(vegTxt, vegRng);

  show(
    tr('settingsTitle'),
    '',
    tr('back'),
    onBack,
    null,
    null,
    true, // nút Developer Mode nằm trong Settings
    [
      {
        text: wtText(),
        bg: '#0f766e',
        fn: btn => {
          toggleWeather();
          btn.textContent = wtText();
        }
      },
      {
        text: tmText(),
        bg: '#4338ca',
        fn: btn => {
          toggleTime();
          btn.textContent = tmText();
        }
      },
      {
        text: followText(),
        bg: state.followCam ? '#15803d' : '#475569',
        fn: btn => {
          toggleFollow();
          btn.textContent = followText();
          btn.style.background = state.followCam ? '#15803d' : '#475569';
        }
      },
      {
        text: gfxText(),
        bg: '#b45309',
        fn: btn => {
          applyGraphics(cycleGfx());
          btn.textContent = gfxText();
        }
      }
    ],
    [glareRow, vegRow]
  );
}

export function togglePause() {
  if (state.phase === 'play') {
    state.phase = 'pause';
    state.aim = null;
    const modeLabel = state.gameMode === 'arcade' && state.arcade
      ? `💥 ${tr('modeArcade')} (${tr('diff_' + state.difficulty)}) · ⏱ ${Math.ceil(state.arcade.time)}s\n⭐ ${tr('totalScore')}: ${state.score}  ·  🏆 ${tr('bestScore')}: ${state.arcade.best}`
      : (state.gameMode === 'challenge'
        ? `🏁 ${tr('modeChallenge')} (${tr('diff_' + state.difficulty)}) · ${tr('level')} ${state.lvl}/${MAX_LEVEL}`
        : `🎯 ${tr('modePractice')} (${tr('diff_' + state.difficulty)}) · ${tr('level')} ${state.lvl}`) +
        `\n⭐ ${tr('totalScore')}: ${state.score}  ·  🏆 ${tr('bestScore')}: ${state.best}`;

    const extra = [
      {
        text: tr('photoMode') + (state.photoMode ? tr('on') : tr('off')),
        bg: '#0284c7',
        fn: () => {
          state.phase = 'play';
          ov.classList.add('hide');
          togglePhoto();
        }
      },
      { text: tr('settings'), bg: '#0f766e', fn: () => showSettings(() => { state.phase = 'play'; togglePause(); }) },
      ...(state.gameMode === 'practice'
        ? [
            { text: tr('selectLevel'), bg: '#0284c7', fn: () => showLevelSelect(() => { state.phase = 'play'; togglePause(); }) },
            { text: tr('mainMenu'), bg: '#334155', fn: showMenu }
          ]
        : [{ text: tr('mainMenu'), bg: '#334155', fn: showMenu }])
    ];
    show(
      tr('pauseTitle'),
      modeLabel,
      tr('resume'),
      () => { state.phase = 'play'; ov.classList.add('hide'); },
      tr('restart'),
      restartCurrentMode,
      false,
      extra
    );
  } else if (state.phase === 'pause') {
    state.phase = 'play';
    ov.classList.add('hide');
  }
}

export function resolve() {
  if (state.gameMode === 'arcade') {
    arcadeThrowDone();
    return;
  }
  if (state.lvlScore >= state.goal) {
    stopReplay();
    $('repBar').style.display = 'none';
    const b = state.axesLeft * 20;
    if (b) addScore(b);
    if (state.autoThrow && state.lvl < MAX_LEVEL) {
      startLevel(state.lvl + 1);
      return;
    }
    state.phase = 'next';
    if (state.gameMode === 'challenge' && state.lvl >= MAX_LEVEL) {
      const isNewBest = state.challengeValid && !state.autoThrow && state.score >= state.best && state.score > 0;
      show(
        tr('challengeDone'),
        tr('challengeDoneSub').replace('{n}', MAX_LEVEL) + `\n${tr('totalScore')}: ` + state.score +
        (isNewBest ? tr('newBest') : `\n${tr('best10')} · ${tr('diff_' + state.difficulty)}: ` + state.best),
        tr('restart'),
        restartCurrentMode,
        tr('mainMenu'),
        showMenu
      );
    } else if (state.lvl < MAX_LEVEL) {
      show(
        tr('levelClear') + state.lvl + '!',
        tr('levelScore') + state.lvlScore + '/' + state.goal + (b ? '\n' + tr('axeBonus') + b : '') + `\n${tr('totalScore')}: ` + state.score,
        `${tr('level')} ` + (state.lvl + 1),
        () => startLevel(state.lvl + 1),
        state.gameMode === 'practice' ? tr('selectLevel') : tr('mainMenu'),
        state.gameMode === 'practice' ? () => showLevelSelect(showMenu) : showMenu
      );
    } else {
      show(
        tr('levelClear') + state.lvl + '!',
        tr('levelScore') + state.lvlScore + '/' + state.goal + (b ? '\n' + tr('axeBonus') + b : '') + `\n${tr('totalScore')}: ` + state.score,
        tr('restart'),
        restartCurrentMode,
        tr('selectLevel'),
        () => showLevelSelect(showMenu)
      );
    }
  } else if (state.axesLeft <= 0) {
    stopReplay();
    $('repBar').style.display = 'none';
    state.phase = 'over';
    const isNewBest = state.gameMode === 'challenge' && state.challengeValid && !state.autoThrow && state.score >= state.best && state.score > 0;
    show(
      tr('outOfAxes'),
      `${tr('level')} ` + state.lvl + ': ' + state.lvlScore + '/' + state.goal + ' ' + tr('points') + `\n${tr('totalScore')}: ` + state.score +
      (isNewBest ? tr('newBest') : `\n${tr('best10')} · ${tr('diff_' + state.difficulty)}: ` + state.best),
      tr('restart'),
      restartCurrentMode,
      state.gameMode === 'practice' ? tr('selectLevel') : tr('mainMenu'),
      state.gameMode === 'practice' ? () => showLevelSelect(showMenu) : showMenu
    );
  }
}

export function update(dt) {
  state.time += dt;
  state.shake = Math.max(0, state.shake - dt * 3);
  if (state.hitstop > 0) {
    state.hitstop = Math.max(0, state.hitstop - dt);
    return;
  }
  const slow = state.followCam && state.cur && state.cur.mode === 'fly' ? 0.42 : 1;
  const sdt = dt * slow;
  if (state.gameMode === 'arcade') {
    // Bia chính được cất đi trong chế độ Arcade
    T.position.set(0, 1.9, -200);
    standGrp.position.set(0, 0, -200.32);
    if (updateArcade(dt)) endArcade();
  } else updateTarget(dt, sdt);

  if (state.aim) state.aim.hold += dt * POWER_SPEED;
  updateThrowAndAxe(dt, sdt);
}

function updateTarget(dt, sdt) {
  state.tg.t += sdt;
  TR.rotation.z += state.tg.rs * sdt;
  T.position.set(
    Math.sin(state.tg.t * state.tg.spdX) * state.tg.ampX,
    Math.max(TR_R + 0.1, 1.9 + Math.sin(state.tg.t * 1.1) * state.tg.amp) + (state.tg.y0 || 0),
    state.tg.z - state.tgRecoil
  );
  state.tgRecoil = Math.max(0, state.tgRecoil - dt * 1.4);
  if (state.tgWobble.amp > 0.001) {
    state.tgWobble.t += dt * (state.tgWobble.freq || 28);
    state.tgWobble.amp *= Math.exp(-dt * 6.5);
    const w = Math.sin(state.tgWobble.t) * state.tgWobble.amp;
    T.rotation.x = w * (0.85 + state.tgWobble.dirY * 0.45);
    T.rotation.y = -w * state.tgWobble.dirX * 0.75;
    T.position.x += w * state.tgWobble.dirX * 0.09;
    T.position.y += w * state.tgWobble.dirY * 0.07;
    standPost.rotation.x = w * 0.32;
    standPost.rotation.z = -w * state.tgWobble.dirX * 0.22;
  } else {
    state.tgWobble.amp = 0;
    T.rotation.set(0, 0, 0);
    standPost.rotation.set(0, 0, 0);
    }
  const prevX = standGrp.position.x;
  standGrp.position.set(T.position.x, state.tg.y0 || 0, state.tg.z - 0.32);
  standPost.scale.y = (T.position.y - (state.tg.y0 || 0)) / 1.9;
  const dx = T.position.x - prevX;
  for (const w of cartWheels) w.rotation.z -= dx / 0.10;
}

function updateThrowAndAxe(dt, sdt) {
  if (state.thr) {
    state.thr.t += dt;
    if (!state.thr.launched && state.thr.t >= state.thr.rel) {
      state.thr.launched = true;
      launch(state.thr.dx, state.thr.dy, state.thr.hold, state.thr.typeKey);
      cam.fov = 63;
    }
    if (state.thr.t >= state.thr.dur) state.thr = null;
  }

  if (state.cur) {
    stepAxe(sdt);
    if (state.cur) pushRecFrame(state.cur, sdt);
    else finishRec();
  } else {
    shiftTrailPoint();
  }

  stepChips(dt);

  if (state.phase === 'play' && !state.cur && state.settle > 0) {
    state.settle -= dt;
    if (state.settle <= 0) resolve();
  }

  if (state.autoThrow && canAim()) autoFire();
}

export function startArcade() {
  state.map = 'lane';
  setStage(null);
  state.tg.y0 = 0;
  state.gameMode = 'arcade';
  state.challengeValid = false;
  state.score = 0;
  state.lvl = 1;
  state.lvlScore = 0;
  state.goal = 0;
  state.axesLeft = 9999;
  state.streak = 0;
  if (state.cur) {
    scene.remove(state.cur.g);
    state.cur = null;
  }
  clearStuck();
  state.aim = null;
  stopReplay();
  clearLastRec();
  $('repBar').style.display = 'none';
  $('rp').style.display = 'none';

  state.tg.z = -18;
  state.tg.t = 0;
  state.tg.rs = state.tg.amp = state.tg.ampX = 0;
  TR.rotation.z = 0;
  setTargetRail(0, state.tg.z);
  state.tgRecoil = 0;
  state.tgWobble.amp = 0;
  T.rotation.set(0, 0, 0);
  standPost.rotation.set(0, 0, 0);
  T.visible = standGrp.visible = false;
  T.position.set(0, 1.9, -200);
  standGrp.position.set(0, 0, -200.32);

  state.lastSpin = '';
  state.settle = 0;
  const pi = $('pow')?.firstElementChild;
  const ei = $('elv')?.firstElementChild;
  if (pi) pi.style.height = '0%';
  if (ei) ei.style.height = '0%';
  startArcadeRun();
  state.phase = 'play';
  ov.classList.add('hide');
  updHUD();
}

function endArcade() {
  const ar = state.arcade;
  ar.over = true;
  stopReplay();
  $('repBar').style.display = 'none';
  state.phase = 'over';
  state.streak = 0;
  const isNewBest = commitArcadeBest();
  updHUD();
  show(
    tr('timeUp'),
    `⭐ ${tr('totalScore')}: ${state.score}` +
      (isNewBest ? tr('newBest') : `\n🏆 ${tr('arcadeBest')} · ${tr('diff_' + state.difficulty)}: ${ar.best}`) +
      `\n💥 ${tr('targetsBroken')}: ${ar.broken}` +
      (ar.bestThrow >= 2 ? `\n🎯 ${tr('bestMulti')}: x${ar.bestThrow}` : ''),
    tr('restart'),
    startArcade,
    tr('mainMenu'),
    showMenu
  );
}
