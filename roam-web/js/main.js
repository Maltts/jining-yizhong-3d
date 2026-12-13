import { windClock, skyMesh, seasons, installSeasons, setAtmosphere } from './seasons.js';
import * as THREE from '../vendor/three.module.min.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/meshopt_decoder.module.js';

// ============================================================================
// 配置常量（严格对齐任务书 012 §3–§6 及修订条款 §R1–§R11）
// ============================================================================
const CONFIG = {
  glbUrl: './assets/campus-web-v12.glb',
  collisionsUrl: './collisions.json',

  // §3 & R2: 出生点 (130, 252), 眼高 1.7 m, 面朝大屏正北 (-Z)
  spawnX: 130.0,
  spawnZ: 252.0,
  eyeHeight: 1.7,
  spawnYaw: 0.0,
  spawnPitch: 0.02,

  // §3 & R7: 移动与视角参数
  walkSpeed: 6.0,
  sprintSpeed: 14.0,
  playerRadius: 0.30,
  maxPitch: (85 * Math.PI) / 180,
  mouseSensitivity: 0.0022,
  dragSensitivity: 0.0036,
  touchSensitivity: 0.0044,

  // R7: Ground_Campus_Base [-259.90, 259.90] × [-294.20, 294.20] 外扩 20 m
  worldBounds: {
    xMin: -279.90,
    xMax: 279.90,
    zMin: -314.20,
    zMax: 314.20,
  },

  // R1: 空间哈希网格尺寸（避免逐帧全量遍历）
  spatialCellSize: 8.0,

  // 全年共用的光照基线
  toneMappingExposure: 1.04, // §5: 0.95–1.1 区间内
  skyBgHex: 0x9ac8ee,
  sunColor: 0xfff5e4,
  sunIntensity: 2.05,
  // 太阳位于东南高空（照亮校门正面与南立面，同时让东岗亭西通道与北面呈现清晰柔和阴影）
  sunOffset: new THREE.Vector3(68, 96, 72),
  shadowExtent: 75, // 局部视锥 150 m × 150 m (R8)
  shadowMapSize: 2048, // R8
  hemiSkyColor: 0xd4e9ff,
  hemiGroundColor: 0xb0a08e,
  hemiIntensity: 1.15,
  ambientColor: 0xdce8f6,
  ambientIntensity: 0.58,
};

// ============================================================================
// DOM 引用
// ============================================================================
const canvasWrap = document.getElementById('canvas-wrap');
const hudHint = document.getElementById('hud-hint');
const crosshair = document.getElementById('crosshair');
const touchControls = document.getElementById('touch-controls');
const btnSprint = document.getElementById('btn-sprint');
const overlay = document.getElementById('overlay');
const loadingBox = document.getElementById('loading-box');
const progressFill = document.getElementById('progress-fill');
const loadingText = document.getElementById('loading-text');
const errorBox = document.getElementById('error-box');
const errorMessage = document.getElementById('error-message');
const btnRetry = document.getElementById('btn-retry');
const readyBox = document.getElementById('ready-box');
const btnEnter = document.getElementById('btn-enter');
const btnBgm = document.getElementById('bgm-toggle');

// ============================================================================
// 背景音乐（CC0 无版权轻音乐循环：默认不自动播放，点击进入后播放，右上角静音开关）
// ============================================================================
const bgmAudio = new Audio('./assets/bgm.mp3');
bgmAudio.loop = true;
bgmAudio.preload = 'none';
bgmAudio.volume = 0.38;
let bgmMuted = false;

function syncBgmUI() {
  if (!btnBgm) return;
  btnBgm.classList.toggle('muted', bgmMuted);
  btnBgm.setAttribute('aria-pressed', String(bgmMuted));
  btnBgm.setAttribute('aria-label', bgmMuted ? '开启背景音乐' : '背景音乐静音');
}

function startBgmIfAllowed() {
  if (bgmMuted) return;
  bgmAudio.muted = false;
  const p = bgmAudio.play();
  if (p && typeof p.catch === 'function') p.catch(() => {});
}

if (btnBgm) {
  btnBgm.addEventListener('click', () => {
    bgmMuted = !bgmMuted;
    bgmAudio.muted = bgmMuted;
    if (bgmMuted) {
      bgmAudio.pause();
    } else if (state.entered) {
      startBgmIfAllowed();
    }
    syncBgmUI();
  });
  syncBgmUI();
}

// ============================================================================
// Three.js 场景、相机、渲染器与光照
// ============================================================================
const scene = new THREE.Scene();
scene.fog = null; // §3: 无雾
scene.background = new THREE.Color(CONFIG.skyBgHex); // R8: 浅蓝天空背景，不得黑底

// Low intensity sky bounce keeps brass, bronze and metal legible in shade.
const probe=new Uint8Array(64*32*4);
for(let y=0;y<32;y++)for(let x=0;x<64;x++){
  const k=4*(x+y*64),a=y>15;
  probe.set(a?[164,192,222,255]:[97,87,78,255],k);
}
const bounce=new THREE.DataTexture(probe,64,32);
bounce.mapping=THREE.EquirectangularReflectionMapping;
bounce.needsUpdate=true;
scene.environment=bounce;
scene.environmentIntensity=.22;
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.15,
  3500
);
camera.rotation.order = 'YXZ';

const renderer = new THREE.WebGLRenderer({
  antialias: true, // §6: antialias 开
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); // §6: min(dpr, 2)
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; // §6: ACES 色调映射
renderer.toneMappingExposure = CONFIG.toneMappingExposure;
renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.type = THREE.PCFSoftShadowMap; // §5: PCF 软阴影
canvasWrap.appendChild(renderer.domElement);

const skyDome = skyMesh();
scene.add(skyDome);

// §5 & R8: 三重光照（太阳平行光 PCF 软阴影 + 半球光 + 环境底光）
const sunLight = new THREE.DirectionalLight(CONFIG.sunColor, CONFIG.sunIntensity);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(CONFIG.shadowMapSize, CONFIG.shadowMapSize);
sunLight.shadow.camera.left = -CONFIG.shadowExtent;
sunLight.shadow.camera.right = CONFIG.shadowExtent;
sunLight.shadow.camera.top = CONFIG.shadowExtent;
sunLight.shadow.camera.bottom = -CONFIG.shadowExtent;
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 360;
sunLight.shadow.bias = -0.00035;
sunLight.shadow.normalBias = 0.035;
scene.add(sunLight);
scene.add(sunLight.target);

const hemiLight = new THREE.HemisphereLight(
  CONFIG.hemiSkyColor,
  CONFIG.hemiGroundColor,
  CONFIG.hemiIntensity
);
hemiLight.position.set(0, 120, 0);
scene.add(hemiLight);

const ambientLight = new THREE.AmbientLight(
  CONFIG.ambientColor,
  CONFIG.ambientIntensity
);
scene.add(ambientLight);

const shadowAnchor = new THREE.Vector2(Infinity, Infinity);
function updateShadowFrustum(px, pz, force=false) {
  if (!force && Math.hypot(px-shadowAnchor.x, pz-shadowAnchor.y)<2.5) return;
  renderer.shadowMap.needsUpdate = true;
  shadowAnchor.set(px,pz);
  // 按阴影纹素对齐，避免移动时阴影边缘抖动
  const texelWorld = (CONFIG.shadowExtent * 2) / CONFIG.shadowMapSize;
  const sx = Math.round(px / texelWorld) * texelWorld;
  const sz = Math.round(pz / texelWorld) * texelWorld;
  sunLight.target.position.set(sx, 0, sz);
  sunLight.position.set(
    sx + sunOffsetCurrent.x,
    sunOffsetCurrent.y,
    sz + sunOffsetCurrent.z
  );
  sunLight.target.updateMatrixWorld();
  if (lampLights.length) positionLamps(px,pz);
}

// ============================================================================
// 空间哈希碰撞系统（R1: 轴分离滑动 + 半径 0.30 m + 空间粗筛）
// ============================================================================
class SpatialCollision {
  constructor(cellSize) {
    this.cellSize = cellSize;
    this.boxes = [];
    this.cells = new Map();
    this._queryStamp = 0;
    this._visited = new Uint32Array(0);
    this._nearby = [];
  }

  load(boxesArray) {
    this.boxes = boxesArray;
    this.cells.clear();
    this._visited = new Uint32Array(boxesArray.length);
    const cs = this.cellSize;
    for (let i = 0; i < boxesArray.length; i++) {
      const b = boxesArray[i];
      const cx0 = Math.floor(b[0] / cs);
      const cx1 = Math.floor(b[2] / cs);
      const cz0 = Math.floor(b[1] / cs);
      const cz1 = Math.floor(b[3] / cs);
      for (let cz = cz0; cz <= cz1; cz++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const key = `${cx},${cz}`;
          let bucket = this.cells.get(key);
          if (!bucket) {
            bucket = [];
            this.cells.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }
  }

  getNearby(x, z, r) {
    const out = this._nearby;
    out.length = 0;
    if (this.boxes.length === 0) return out;
    const stamp = ++this._queryStamp;
    const cs = this.cellSize;
    const cx0 = Math.floor((x - r) / cs);
    const cx1 = Math.floor((x + r) / cs);
    const cz0 = Math.floor((z - r) / cs);
    const cz1 = Math.floor((z + r) / cs);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const bucket = this.cells.get(`${cx},${cz}`);
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const idx = bucket[k];
          if (this._visited[idx] !== stamp) {
            this._visited[idx] = stamp;
            out.push(this.boxes[idx]);
          }
        }
      }
    }
    return out;
  }

  // 轴分离滑动（先解 X 轴、再解 Z 轴，外加细微角点推出避免斜墙卡顿）
  move(curX, curZ, dx, dz, r) {
    const dist = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(dist / 0.14));
    const stepX = dx / steps;
    const stepZ = dz / steps;
    let x = curX;
    let z = curZ;
    const r2 = r * r;

    for (let s = 0; s < steps; s++) {
      // 1) X 轴移动与分离
      if (stepX !== 0) {
        const nextX = x + stepX;
        const nearX = this.getNearby(nextX, z, r + 0.05);
        let resolvedX = nextX;
        for (let i = 0; i < nearX.length; i++) {
          const b = nearX[i];
          if (z + r <= b[1] || z - r >= b[3]) continue;
          if (resolvedX + r > b[0] && resolvedX - r < b[2]) {
            if (stepX > 0) {
              resolvedX = Math.min(resolvedX, b[0] - r);
            } else {
              resolvedX = Math.max(resolvedX, b[2] + r);
            }
          }
        }
        x = resolvedX;
      }

      // 2) Z 轴移动与分离
      if (stepZ !== 0) {
        const nextZ = z + stepZ;
        const nearZ = this.getNearby(x, nextZ, r + 0.05);
        let resolvedZ = nextZ;
        for (let i = 0; i < nearZ.length; i++) {
          const b = nearZ[i];
          if (x + r <= b[0] || x - r >= b[2]) continue;
          if (resolvedZ + r > b[1] && resolvedZ - r < b[3]) {
            if (stepZ > 0) {
              resolvedZ = Math.min(resolvedZ, b[1] - r);
            } else {
              resolvedZ = Math.max(resolvedZ, b[3] + r);
            }
          }
        }
        z = resolvedZ;
      }

      // 3) 圆形角点平滑推出
      const nearC = this.getNearby(x, z, r + 0.05);
      for (let i = 0; i < nearC.length; i++) {
        const b = nearC[i];
        const cx = Math.max(b[0], Math.min(x, b[2]));
        const cz = Math.max(b[1], Math.min(z, b[3]));
        const ox = x - cx;
        const oz = z - cz;
        const d2 = ox * ox + oz * oz;
        if (d2 > 1e-10 && d2 < r2) {
          const d = Math.sqrt(d2);
          const push = r - d;
          x += (ox / d) * push;
          z += (oz / d) * push;
        }
      }
    }

    // R7: 世界活动范围钳制
    x = Math.max(CONFIG.worldBounds.xMin, Math.min(CONFIG.worldBounds.xMax, x));
    z = Math.max(CONFIG.worldBounds.zMin, Math.min(CONFIG.worldBounds.zMax, z));
    return { x, z };
  }
}

const collision = new SpatialCollision(CONFIG.spatialCellSize);

// ============================================================================
// 玩家状态与交互控制（§3 & R7）
// ============================================================================
const state = {
  loaded: false,
  entered: false,
  pointerLocked: false,
  isTouchDevice:
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia('(pointer: coarse)').matches,
  x: CONFIG.spawnX,
  y: CONFIG.eyeHeight,
  z: CONFIG.spawnZ,
  yaw: CONFIG.spawnYaw,
  pitch: CONFIG.spawnPitch,
  keys: Object.create(null),
  touchMove: { forward: false, backward: false, left: false, right: false },
  touchSprint: false,
  dragging: false,
  lastMouseX: 0,
  lastMouseY: 0,
  lookTouchId: null,
  lastTouchX: 0,
  lastTouchY: 0,
  debugCameraOverride: false,
};

function syncCamera() {
  if (state.debugCameraOverride) return;
  camera.position.set(state.x, state.y, state.z);
  camera.rotation.set(state.pitch, state.yaw, 0, 'YXZ');
  skyDome.position.set(state.x, state.y, state.z);
  updateShadowFrustum(state.x, state.z);
}

// R7: 提示条文案严格与当前控制态一致
function updateHintUI() {
  if (!state.entered) {
    hudHint.classList.add('hidden');
    crosshair.classList.add('hidden');
    return;
  }
  hudHint.classList.remove('hidden');
  if (state.pointerLocked) {
    hudHint.textContent = 'WASD 移动 · 移动鼠标 转视角 · Shift 疾跑 · ESC 退出';
    crosshair.classList.remove('hidden');
    canvasWrap.classList.add('locked');
    canvasWrap.classList.remove('dragging');
  } else if (state.isTouchDevice) {
    hudHint.textContent = '单指拖拽 转视角 · 左下方向键 移动';
    crosshair.classList.add('hidden');
    canvasWrap.classList.remove('locked');
  } else {
    hudHint.textContent = 'WASD 移动　拖动转向　Shift 疾跑　双击锁定　H 隐藏界面';
    crosshair.classList.add('hidden');
    canvasWrap.classList.remove('locked');
  }
}

function clampPitch(p) {
  return Math.max(-CONFIG.maxPitch, Math.min(CONFIG.maxPitch, p));
}

function requestLockSafely() {
  if (state.isTouchDevice) return;
  const el = renderer.domElement;
  if (!el || typeof el.requestPointerLock !== 'function') return;
  try {
    const res = el.requestPointerLock();
    if (res && typeof res.catch === 'function') {
      res.catch(() => {
        // 指针锁定被拒时静默回退为按住左键拖拽（§3 & R7）
        state.pointerLocked = false;
        updateHintUI();
      });
    }
  } catch {
    state.pointerLocked = false;
    updateHintUI();
  }
}

document.addEventListener('pointerlockchange', () => {
  state.pointerLocked = document.pointerLockElement === renderer.domElement;
  if (state.pointerLocked) {
    state.dragging = false;
  }
  updateHintUI();
});

document.addEventListener('pointerlockerror', () => {
  state.pointerLocked = false;
  updateHintUI();
});

// 鼠标视角：指针锁定态直接转动，非锁定态按住左键拖拽转动
document.addEventListener('mousemove', (e) => {
  if (!state.entered) return;
  if (state.pointerLocked) {
    state.yaw -= e.movementX * CONFIG.mouseSensitivity;
    state.pitch = clampPitch(state.pitch - e.movementY * CONFIG.mouseSensitivity);
    return;
  }
  if (state.dragging) {
    const dx = e.clientX - state.lastMouseX;
    const dy = e.clientY - state.lastMouseY;
    state.lastMouseX = e.clientX;
    state.lastMouseY = e.clientY;
    state.yaw -= dx * CONFIG.dragSensitivity;
    state.pitch = clampPitch(state.pitch - dy * CONFIG.dragSensitivity);
  }
});

renderer.domElement.addEventListener('mousedown', (e) => {
  if (!state.entered || state.pointerLocked || e.button !== 0) return;
  state.dragging = true;
  state.lastMouseX = e.clientX;
  state.lastMouseY = e.clientY;
  canvasWrap.classList.add('dragging');
});

window.addEventListener('mouseup', () => {
  if (state.dragging) {
    state.dragging = false;
    canvasWrap.classList.remove('dragging');
  }
});

// 双击画面可随时重新进入指针锁定（桌面端便捷体验）
renderer.domElement.addEventListener('dblclick', () => {
  if (state.entered && !state.pointerLocked && !state.isTouchDevice) {
    requestLockSafely();
  }
});

// 键盘输入
window.addEventListener('keydown', (e) => {
  if (!state.entered) return;
  if(e.code==='KeyH'&&!e.repeat) document.body.classList.toggle('photo');
  if(e.code==='KeyM'&&!e.repeat) {
    document.body.classList.remove('photo');
    if(document.pointerLockElement) document.exitPointerLock();
    envPanel.classList.remove('collapsed');
    envToggle.setAttribute('aria-expanded','true');
  }
  if(e.target.closest?.('#env-panel') && /Arrow|Space|Enter/.test(e.code)) return;
  state.keys[e.code] = true;
  if (
    e.code === 'ArrowUp' ||
    e.code === 'ArrowDown' ||
    e.code === 'ArrowLeft' ||
    e.code === 'ArrowRight' ||
    e.code === 'Space'
  ) {
    e.preventDefault();
  }
});

window.addEventListener('keyup', (e) => {
  state.keys[e.code] = false;
});

window.addEventListener('blur', () => {
  for (const k in state.keys) state.keys[k] = false;
  state.dragging = false;
  state.touchMove.forward = false;
  state.touchMove.backward = false;
  state.touchMove.left = false;
  state.touchMove.right = false;
  canvasWrap.classList.remove('dragging');
});

// 触屏单指拖拽转视角（画布 touch-action: none）
renderer.domElement.addEventListener(
  'touchstart',
  (e) => {
    if (!state.entered) return;
    if (!state.isTouchDevice) {
      state.isTouchDevice = true;
      touchControls.classList.remove('hidden');
      updateHintUI();
    }
    if (state.lookTouchId === null && e.changedTouches.length > 0) {
      const t = e.changedTouches[0];
      state.lookTouchId = t.identifier;
      state.lastTouchX = t.clientX;
      state.lastTouchY = t.clientY;
    }
  },
  { passive: true }
);

renderer.domElement.addEventListener(
  'touchmove',
  (e) => {
    if (!state.entered || state.lookTouchId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === state.lookTouchId) {
        const dx = t.clientX - state.lastTouchX;
        const dy = t.clientY - state.lastTouchY;
        state.lastTouchX = t.clientX;
        state.lastTouchY = t.clientY;
        state.yaw += dx * CONFIG.touchSensitivity;
        state.pitch = clampPitch(state.pitch - dy * CONFIG.touchSensitivity);
        break;
      }
    }
  },
  { passive: true }
);

function clearLookTouch(e) {
  if (state.lookTouchId === null) return;
  for (let i = 0; i < e.changedTouches.length; i++) {
    if (e.changedTouches[i].identifier === state.lookTouchId) {
      state.lookTouchId = null;
      break;
    }
  }
}
renderer.domElement.addEventListener('touchend', clearLookTouch, { passive: true });
renderer.domElement.addEventListener('touchcancel', clearLookTouch, { passive: true });

// 触屏方向键事件绑定
const dpadButtons = document.querySelectorAll('.dpad-btn[data-dir]');
dpadButtons.forEach((btn) => {
  const dir = btn.dataset.dir;
  const setDir = (on) => {
    state.touchMove[dir] = on;
    btn.classList.toggle('active', on);
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.setPointerCapture(e.pointerId);
    setDir(true);
  });
  btn.addEventListener('pointerup', (e) => {
    e.preventDefault();
    setDir(false);
  });
  btn.addEventListener('pointercancel', () => setDir(false));
  btn.addEventListener('lostpointercapture', () => setDir(false));
});

btnSprint.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  state.touchSprint = !state.touchSprint;
  btnSprint.classList.toggle('active', state.touchSprint);
});

// 一键进入按钮
function enterRoam() {
  if (!state.loaded) return;
  state.entered = true;
  overlay.classList.add('hidden');
  if (state.isTouchDevice) {
    touchControls.classList.remove('hidden');
  }
  document.body.classList.add('entered');
  updateHintUI();
  startBgmIfAllowed();
}
btnEnter.addEventListener('click', enterRoam);

// ============================================================================
// 模型与碰撞加载（本地 MeshoptDecoder，零外链 CDN）
// ============================================================================
function showLoading(pct, msg) {
  errorBox.classList.add('hidden');
  readyBox.classList.add('hidden');
  loadingBox.classList.remove('hidden');
  progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  loadingText.textContent = msg.includes('%')?msg:msg+'  '+pct+'%';
  progressFill.parentElement.setAttribute('aria-valuenow',pct);
}

function showError(msg) {
  loadingBox.classList.add('hidden');
  readyBox.classList.add('hidden');
  errorBox.classList.remove('hidden');
  errorMessage.textContent = msg;
}

function showReady() {
  loadingBox.classList.add('hidden');
  errorBox.classList.add('hidden');
  readyBox.classList.remove('hidden');
}

let modelRoot = null;
let seasonUpdate = null;
let flagUniforms = null;
let readyMs=0;

// ============================================================================
// 操场五星红旗：GB 12982-2004 标准 3:2 比例与星位 + 顶点着色器正弦波飘动与褶皱明暗
// ============================================================================
function createNationalFlagTexture(anisotropy) {
  // 30 x 20 标准网格，1500 x 1000 高清贴图（每格 50 px）
  const W = 1500, H = 1000, cell = 50;
  const cvs = document.createElement('canvas');
  cvs.width = W;
  cvs.height = H;
  const ctx = cvs.getContext('2d');

  // 国旗标准红底
  ctx.fillStyle = '#DE2910';
  ctx.fillRect(0, 0, W, H);

  function drawStar(cx, cy, outerR, startAngle) {
    const innerR = outerR * Math.sin(Math.PI / 10) / Math.sin(3 * Math.PI / 10);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = (i % 2 === 0) ? outerR : innerR;
      const a = startAngle + (i * Math.PI) / 5;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#FFDE00';
  // 大五角星：中心 (5, 5)，外接圆半径 3 格，一尖正朝上
  const bigX = 5 * cell, bigY = 5 * cell;
  drawStar(bigX, bigY, 3 * cell, -Math.PI / 2);

  // 四颗小五角星：中心 (10,2), (12,4), (12,7), (10,9)，半径 1 格，各有一尖正对大星中心
  const smalls = [[10, 2], [12, 4], [12, 7], [10, 9]];
  for (const [gx, gy] of smalls) {
    const sx = gx * cell, sy = gy * cell;
    const angleToBig = Math.atan2(bigY - sy, bigX - sx);
    drawStar(sx, sy, 1 * cell, angleToBig);
  }

  const tex = new THREE.CanvasTexture(cvs);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(anisotropy || 8, 16);
  tex.needsUpdate = true;
  return tex;
}

function installPlaygroundFlag(root, anisotropy) {
  // 隐藏 GLB 看台内原有的低模静态红旗（保留旗杆）
  const grandstand = root.getObjectByName('Building_Gym_Grandstand');
  if (grandstand) {
    grandstand.traverse((child) => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      if (mats.length === 1 && mats[0]?.name === 'Mat_Accent_RedPaint') {
        child.visible = false;
      }
    });
  }

  // 严格贴合看台旗杆（杆顶中心 (-139.788, 13.701, -76.624)，标准 3:2 比例 2.4765 m x 1.651 m）
  const flagH = 1.651;
  const flagW = flagH * 1.5;
  const geo = new THREE.PlaneGeometry(flagW, flagH, 48, 28);
  geo.translate(flagW * 0.5, 0, 0); // u=0 (x=0) 严格固定在旗杆边

  const flagTex = createNationalFlagTexture(anisotropy);
  flagUniforms = {
    uMap: { value: flagTex },
    uTime: windClock,
    uFlagSize: { value: new THREE.Vector2(flagW, flagH) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.5) },
    uSunColor: { value: new THREE.Color(0xfff5e4) },
    uHemiSky: { value: new THREE.Color(0xd4e9ff) },
    uHemiGround: { value: new THREE.Color(0xb0a08e) },
    uAmbient: { value: new THREE.Color(0xdce8f6) },
    uFogColor: { value: new THREE.Color(0xdbeaf7) },
    uFogDensity: { value: 0.0 },
  };

  const flagMat = new THREE.ShaderMaterial({
    uniforms: flagUniforms,
    side: THREE.DoubleSide,
    toneMapped: true,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uFlagSize;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying float vFold;
      varying float vFogDepth;

      float waveDisp(float u, float v) {
        // 靠杆边 (u=0) 完全不动，向自由端 (u=1) 振幅平滑增大
        float env = smoothstep(0.0, 0.90, u) * pow(max(u, 0.0), 1.25);
        float w1 = sin(u * 9.2 - uTime * 4.1 + v * 1.55);
        float w2 = sin(u * 17.5 - uTime * 7.3 - v * 2.35);
        float w3 = cos(u * 5.2 - uTime * 2.6 + v * 0.7);
        return (w1 * 0.19 + w2 * 0.052 + w3 * 0.045) * env;
      }

      void main() {
        vUv = uv;
        float u = uv.x;
        float v = uv.y;
        float env = smoothstep(0.0, 0.90, u) * pow(max(u, 0.0), 1.25);

        float z = waveDisp(u, v);
        // 自由端轻微重力下垂与自然收幅，靠杆边保持零位移
        float droopY = -0.075 * u * u + sin(u * 6.5 - uTime * 3.6) * 0.032 * env;
        float pullX = -0.055 * env;

        vec3 displaced = position + vec3(pullX, droopY, z);

        // 数值偏导精确计算布面法线与褶皱坡度，保证正反两面褶皱明暗清晰
        float eps = 0.015;
        float dzdu = (waveDisp(min(1.0, u + eps), v) - waveDisp(max(0.0, u - eps), v)) / (max(min(1.0, u + eps) - max(0.0, u - eps), 1e-4) * uFlagSize.x);
        float dzdv = (waveDisp(u, min(1.0, v + eps)) - waveDisp(u, max(0.0, v - eps))) / (max(min(1.0, v + eps) - max(0.0, v - eps), 1e-4) * uFlagSize.y);

        vec3 tangentU = normalize(vec3(1.0, 0.0, dzdu));
        vec3 tangentV = normalize(vec3(0.0, 1.0, dzdv));
        vec3 localNormal = normalize(cross(tangentU, tangentV));

        vWorldNormal = normalize(mat3(modelMatrix) * localNormal);
        vFold = dzdu;

        vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
        vFogDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uHemiSky;
      uniform vec3 uHemiGround;
      uniform vec3 uAmbient;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying float vFold;
      varying float vFogDepth;

      void main() {
        vec4 texel = texture2D(uMap, vUv);
        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;

        // 太阳漫反射 + 丝绸织物透光柔光 + 半球与环境底光
        float ndl = max(dot(N, uSunDir), 0.0);
        float trans = max(dot(-N, uSunDir), 0.0) * 0.24;
        vec3 hemi = mix(uHemiGround, uHemiSky, N.y * 0.5 + 0.5);

        // 褶皱明暗增强：波峰受光微亮、波谷折痕微暗
        float foldShade = clamp(1.0 + vFold * (gl_FrontFacing ? 0.34 : -0.34), 0.72, 1.24);
        float creaseAO = 1.0 - 0.14 * clamp(abs(vFold) * 1.15, 0.0, 1.0);

        vec3 lighting = (uSunColor * (ndl * 0.62 + trans * 0.32) + hemi * 0.42 + uAmbient * 0.34) * foldShade * creaseAO;
        vec3 col = texel.rgb * lighting;

        // 与四季雨雪雾同步
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const flagMesh = new THREE.Mesh(geo, flagMat);
  flagMesh.name = 'Playground_NationalFlag';
  // 沿校园操场主轴方向自旗杆向北飘展，正面朝东面向操场，反面朝西面向看台
  const axisU = new THREE.Vector3(-0.2414, 0, -0.9704).normalize();
  const axisV = new THREE.Vector3(0, 1, 0);
  const axisN = new THREE.Vector3().crossVectors(axisU, axisV).normalize();
  const basis = new THREE.Matrix4().makeBasis(axisU, axisV, axisN);
  flagMesh.quaternion.setFromRotationMatrix(basis);
  flagMesh.position.set(-139.788 + axisU.x * 0.048, 12.6495, -76.624 + axisU.z * 0.048);
  flagMesh.frustumCulled = false;
  scene.add(flagMesh);
}

function updateFlagLighting() {
  if (!flagUniforms) return;
  flagUniforms.uSunDir.value.copy(sunOffsetCurrent).normalize();
  flagUniforms.uSunColor.value.copy(sunLight.color).multiplyScalar(sunLight.intensity);
  flagUniforms.uHemiSky.value.copy(hemiLight.color).multiplyScalar(hemiLight.intensity);
  flagUniforms.uHemiGround.value.copy(hemiLight.groundColor).multiplyScalar(hemiLight.intensity);
  flagUniforms.uAmbient.value.copy(ambientLight.color).multiplyScalar(ambientLight.intensity);
  if (scene.fog) {
    flagUniforms.uFogColor.value.copy(scene.fog.color);
    flagUniforms.uFogDensity.value = scene.fog.density;
  }
}
const viewpoints = {
  gate:[130,1.7,252,0,.055],
  plaza:[85,2.12,67,.146,.136],
  avenue:[121,2.12,67,.418,.078],
  teaching:[88,1.7,216,.93,.166],
};
function visit(id) {
  if(!Object.hasOwn(viewpoints,id))return;
  state.debugCameraOverride=false;
  [state.x,state.y,state.z,state.yaw,state.pitch]=viewpoints[id];
  syncCamera();
}

const textureAnisotropyApplied = [];

async function initAssets() {
  if (window.location.protocol === 'file:') {
    showError(
      '当前通过本地文件路径（file://）打开，浏览器安全策略会阻止加载 3D 模型和碰撞数据。请使用本地 HTTP 服务器（如 http://localhost:8080）打开本页面。'
    );
    return;
  }

  showLoading(5, '正在初始化解码器与碰撞数据…');

  try {
    await MeshoptDecoder.ready;

    // 1. 加载碰撞数据
    const colResp = await fetch(CONFIG.collisionsUrl);
    if (!colResp.ok) {
      throw new Error(`碰撞数据加载失败（HTTP ${colResp.status}），请检查 collisions.json 是否存在。`);
    }
    const boxes = await colResp.json();
    if (!Array.isArray(boxes)) {
      throw new Error('碰撞数据格式无效，预期为二维坐标数组。');
    }
    collision.load(boxes);

    showLoading(15, '正在下载校园 3D 模型…');

    // 2. 加载 GLB 模型（使用本地 GLTFLoader + MeshoptDecoder）
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);

    const gltf = await new Promise((resolve, reject) => {
      loader.load(
        CONFIG.glbUrl,
        resolve,
        (xhr) => {
          if (xhr.lengthComputable && xhr.total > 0) {
            const pct = 15 + Math.round((xhr.loaded / xhr.total) * 78);
            const mb = (xhr.loaded / 1048576).toFixed(1);
            const totalMb = (xhr.total / 1048576).toFixed(1);
            showLoading(pct, `正在加载校园模型… ${mb} / ${totalMb} MB (${pct}%)`);
          } else {
            const mb = (xhr.loaded / 1048576).toFixed(1);
            showLoading(60, `正在加载校园模型… 已下载 ${mb} MB`);
          }
        },
        (err) => {
          reject(
            new Error(
              `校园模型加载失败，请检查网络或确认 assets/campus-web-v12.glb 可访问。（${err?.message || '未知错误'}）`
            )
          );
        }
      );
    });

    showLoading(96, '正在优化渲染与阴影…');

    if (modelRoot) {
      scene.remove(modelRoot);
    }
    modelRoot = gltf.scene;

    // R8: 对 GLB 内全部贴图统一开启 renderer 支持的最大各向异性；按材质应用四季参数
    const maxAniso = Math.min(8,renderer.capabilities.getMaxAnisotropy());
    const seenTextures = new Set();
    const seenNightMats = new Set();
    const texSlots = [
      'map',
      'emissiveMap',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'aoMap',
      'bumpMap',
    ];

    modelRoot.traverse((obj) => {
      if (!obj.isMesh) return;
      const name = obj.name || '';
      const isOuterGround = /Ground_Outer_Surround|Ground_Campus_Base/i.test(name);
      obj.castShadow = !isOuterGround;
      obj.receiveShadow = true;

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.name === 'Mat_T1_LampGlobe' && !lampMeshes.includes(obj)) lampMeshes.push(obj);
        const nightSpec = NIGHT_EMISSIVE[m.name];
        if (nightSpec && !seenNightMats.has(m)) {
          seenNightMats.add(m);
          m.emissive.setHex(nightSpec.color);
          if(m.name==='Mat_ClockTower_DialFace')m.emissiveMap=m.map;
          m.emissiveIntensity = 0;
          nightMats.push({ mat: m, max: nightSpec.max });
        }
        for (const slot of texSlots) {
          const tex = m[slot];
          if (tex && !seenTextures.has(tex)) {
            seenTextures.add(tex);
            tex.anisotropy = m.name.startsWith('Leaf_') ? 2 : maxAniso;
            tex.needsUpdate = true;
            textureAnisotropyApplied.push({
              material: m.name || 'unnamed',
              slot,
              anisotropy: maxAniso,
            });
          }
        }
      }
    });

    scene.add(modelRoot);
    seasonUpdate=installSeasons(scene,modelRoot);
    installPlaygroundFlag(modelRoot, maxAniso);
    visit(new URLSearchParams(location.search).get('spot')||'gate');
    buildLampLights();
    applyEnvironment();
    updateFlagLighting();
    syncCamera();
    renderer.render(scene, camera);

    state.loaded=true;
    readyMs=performance.now();
    showLoading(100, '加载完成');
    showReady();
  } catch (err) {
    console.error('[roam-web] Init error:', err);
    showError(err?.message || '模型或碰撞数据加载失败，请刷新页面重试。');
  }
}

btnRetry.addEventListener('click', () => {
  initAssets();
});

// ============================================================================
// 环境系统（016：昼夜时间 + 雨雪天气）
// 保留原预览版时刻关键帧与降水系统。
// 太阳偏移的当前值（方向随时刻变，模长固定）；updateShadowFrustum 读它
const sunOffsetCurrent = CONFIG.sunOffset.clone();
const SUN_OFFSET_LEN = CONFIG.sunOffset.length();

// 时间关键帧：dir=太阳方向（未归一化），dark=黑暗系数（0 昼 / 1 夜，驱动夜间点亮）
// 12.0 档与 CONFIG / 天空穹顶初值逐值相等；24.0 档与 0.0 档同值环形闭合
const ENV_KEYFRAMES = [
  { h: 0.0,  dir: [38, 78, 34],   sun: 0x8fb4e8, sunI: 0.38, hs: 0x36496a, hg: 0x212833, hemiI: 0.55, amb: 0x4a5c7a, ambI: 0.5, top: 0x0a1428, mid: 0x12203c, hor: 0x20334f, bot: 0x0e141d, exp: 1.00, dark: 1 },
  { h: 5.0,  dir: [56, 60, 8],    sun: 0x8fb4e8, sunI: 0.16, hs: 0x2a3a55, hg: 0x181c24, hemiI: 0.34, amb: 0x303e55, ambI: 0.24, top: 0x0a1224, mid: 0x14213a, hor: 0x2a3550, bot: 0x0d1219, exp: 1.00, dark: 1 },
  { h: 6.2,  dir: [98, 9, -2],    sun: 0xffb36b, sunI: 0.95, hs: 0x9db8d8, hg: 0x8a7a68, hemiI: 0.55, amb: 0xb8c4d8, ambI: 0.36, top: 0x4a7ab5, mid: 0x8fb0d8, hor: 0xf2c99a, bot: 0x9aa4ae, exp: 1.02, dark: 0.35 },
  { h: 7.5,  dir: [82, 44, 34],   sun: 0xffe3c0, sunI: 1.65, hs: 0xc4dcf2, hg: 0xa89a86, hemiI: 0.92, amb: 0xd2e0f0, ambI: 0.48, top: 0x5898d8, mid: 0x97c2ec, hor: 0xdcebf4, bot: 0xbcc6ce, exp: 1.03, dark: 0.05 },
  { h: 12.0, dir: [68, 96, 72],   sun: 0xfff5e4, sunI: 2.05, hs: 0xd4e9ff, hg: 0xb0a08e, hemiI: 1.15, amb: 0xdce8f6, ambI: 0.58, top: 0x5da2df, mid: 0x9ac9ef, hor: 0xdbeaf7, bot: 0xc5ced6, exp: 1.04, dark: 0 },
  { h: 16.5, dir: [-58, 68, 66],  sun: 0xfff0d8, sunI: 1.90, hs: 0xcfe2f4, hg: 0xac9c88, hemiI: 1.02, amb: 0xd8e4f2, ambI: 0.52, top: 0x5a9ede, mid: 0x9cc4ec, hor: 0xe2e9ee, bot: 0xc2c9cf, exp: 1.04, dark: 0 },
  { h: 18.6, dir: [-98, 10, 8],   sun: 0xff9a52, sunI: 1.25, hs: 0xa8bcda, hg: 0x8d7c6a, hemiI: 0.66, amb: 0xc2cfe2, ambI: 0.42, top: 0x4a74ae, mid: 0x93b2d4, hor: 0xfbc084, bot: 0x8d949c, exp: 1.02, dark: 0.4 },
  { h: 19.8, dir: [-42, 56, 26],  sun: 0x9db8e0, sunI: 0.34, hs: 0x36496a, hg: 0x1e242e, hemiI: 0.48, amb: 0x3c4c68, ambI: 0.36, top: 0x081020, mid: 0x101c33, hor: 0x24344e, bot: 0x0b1017, exp: 1.00, dark: 1 },
  { h: 24.0, dir: [38, 78, 34],   sun: 0x8fb4e8, sunI: 0.38, hs: 0x36496a, hg: 0x212833, hemiI: 0.55, amb: 0x4a5c7a, ambI: 0.5, top: 0x0a1428, mid: 0x12203c, hor: 0x20334f, bot: 0x0e141d, exp: 1.00, dark: 1 },
];
for (const kf of ENV_KEYFRAMES) {
  kf.dirV = new THREE.Vector3(...kf.dir).normalize();
  for (const k of ['sun', 'hs', 'hg', 'amb', 'top', 'mid', 'hor', 'bot']) {
    kf[k + 'C'] = new THREE.Color(kf[k]);
  }
}

// 夜间点亮材质（初值已实查 GLB：三者 emissive 均为空/黑，须同时设颜色与强度；
// 大屏 Mat_BigScreen_PanelContent emissive 0.9 锁定不动，不参与黑暗系数）
const NIGHT_EMISSIVE = {
  Mat_T1_LampGlobe: { color: 0xffc37a, max: 2.6 },
  Mat_ClockTower_DialFace: { color: 0xffecbb, max:.18 },
  Mat_Library_StripGlassLight: { color: 0xffd9a0, max: 0.8 },
  Mat_Window_Glass_Shared: { color: 0xffb45c, max: 0.6 },
  Mat_Tower_BlueGlass: { color: 0xa8c8ec, max: 0.4 },
  Mat_Entrance_DoorGlass: { color: 0xffc37a, max: 0.8 },
  Mat_T1_CanopyGlass: { color: 0xffd9a0, max: 0.35 },
};
const nightMats = []; // { mat, max }，GLB 加载时按名收集

const env = {
  season:'summer',
  timeOfDay: 12.0,
  weather: 'clear', // clear | rain | snow
  weatherBlend: 0, // 0 晴 → 1 雨/雪，0.8 s 过渡
  followCampusTime: false,
  dark: 0,
};

// 雾常驻（密度 0 = 无视觉变化，避免切换时材质重编译卡顿）
scene.fog = new THREE.FogExp2(0xdbeaf7, 0);
const FOG_DENSITY = { rain: 0.0035, snow: 0.0045 };
const _c1 = new THREE.Color();
const _grey = new THREE.Color(0x8a97a3);

function envSegment(hour) {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 0; i < ENV_KEYFRAMES.length - 1; i++) {
    const a = ENV_KEYFRAMES[i];
    const b = ENV_KEYFRAMES[i + 1];
    if (h >= a.h && h <= b.h) {
      const raw = b.h === a.h ? 0 : (h - a.h) / (b.h - a.h);
      return { a, b, t: raw * raw * (3 - 2 * raw) }; // smoothstep 缓动
    }
  }
  return { a: ENV_KEYFRAMES[0], b: ENV_KEYFRAMES[1], t: 0 };
}

function applyEnvironment() {
  const { a, b, t } = envSegment(env.timeOfDay);
  const lerp = (x, y) => x + (y - x) * t;
  env.dark = lerp(a.dark, b.dark);
  scene.environmentIntensity=.22-.155*env.dark;
  const grey = env.weatherBlend; // 天气灰压系数

  // 太阳方向（向量插值，避免方位角跨界问题）
  sunOffsetCurrent
    .copy(a.dirV)
    .lerp(b.dirV, t)
    .normalize()
    .multiplyScalar(SUN_OFFSET_LEN);
  sunLight.color.lerpColors(a.sunC, b.sunC, t);
  sunLight.intensity = lerp(a.sunI, b.sunI) * (1 - 0.45 * grey);
  // 低角度太阳加大 normalBias 防阴影 acne（uniform 调整，不重编译）
  const elev = sunOffsetCurrent.y / SUN_OFFSET_LEN;
  sunLight.shadow.normalBias = elev < 0.25 ? 0.035 + (0.25 - elev) * 0.24 : 0.035;

  hemiLight.color.lerpColors(a.hsC, b.hsC, t);
  hemiLight.groundColor.lerpColors(a.hgC, b.hgC, t);
  hemiLight.intensity = lerp(a.hemiI, b.hemiI) * (1 - 0.15 * grey);
  ambientLight.color.lerpColors(a.ambC, b.ambC, t);
  ambientLight.intensity = lerp(a.ambI, b.ambI);
  renderer.toneMappingExposure = lerp(a.exp, b.exp) - 0.03 * grey;

  // 天空四色（天气时向灰压，夜里灰目标同步压暗，避免雨夜天发亮）
  const u = skyDome.material.uniforms;
  _grey.setHex(0x8a97a3).multiplyScalar(1 - 0.78 * env.dark);
  for (const [uniform, key] of [
    ['topColor', 'topC'],
    ['midColor', 'midC'],
    ['horizonColor', 'horC'],
    ['bottomColor', 'botC'],
  ]) {
    u[uniform].value.lerpColors(a[key], b[key], t).lerp(_grey, grey * 0.55);
  }
  seasonUpdate?.(env.season,env.timeOfDay);
  setAtmosphere(env,skyDome,sunLight,hemiLight,ambientLight,renderer,sunOffsetCurrent);
  scene.background.copy(u.horizonColor.value);

  // 雾色与地平线相连。
  scene.fog.color.copy(u.horizonColor.value);
  scene.fog.density = seasons[env.season].haze + (FOG_DENSITY[env.weather] || 0) * grey*.77;

  // 夜间点亮（dark=0 时强度归零，精确还原白天）
  for (const nm of nightMats) nm.mat.emissiveIntensity = nm.max * env.dark;
  for (const light of lampLights) light.intensity = 51 * env.dark;
  starMat.opacity = 0.85 * env.dark * (1 - env.weatherBlend);
  stars.position.set(state.x, 0, state.z);

  updateShadowFrustum(state.x, state.z,true);
}

// ---- 雨雪粒子（相机周围 50×35×50 m 盒，本地坐标回绕；移动端减半）----
const PARTICLE_BOX = { x: 50, y: 35, z: 50 };
const isCoarsePointer = state.isTouchDevice;
function makeRain(count) {
  const pos = new Float32Array(count * 6);
  const drops = [];
  for (let i = 0; i < count; i++) {
    drops.push({
      x: (Math.random() - 0.5) * PARTICLE_BOX.x,
      y: Math.random() * PARTICLE_BOX.y - 2,
      z: (Math.random() - 0.5) * PARTICLE_BOX.z,
      speed: 20 + Math.random() * 6,
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xafc4d8, transparent: true, opacity: 0, depthWrite: false,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  lines.visible = false;
  scene.add(lines);
  return { obj: lines, pos, drops, count, draw: count };
}
function makeSnow(count) {
  const pos = new Float32Array(count * 3);
  const flakes = [];
  for (let i = 0; i < count; i++) {
    flakes.push({
      x: (Math.random() - 0.5) * PARTICLE_BOX.x,
      y: Math.random() * PARTICLE_BOX.y - 2,
      z: (Math.random() - 0.5) * PARTICLE_BOX.z,
      speed: 0.9 + Math.random() * 0.8,
      phase: Math.random() * Math.PI * 2,
    });
  }
  // 柔边圆点贴图
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.19, map: new THREE.CanvasTexture(c), transparent: true,
    opacity: 0, depthWrite: false, sizeAttenuation: true,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.visible = false;
  scene.add(points);
  return { obj: points, pos, flakes, count, draw: count };
}
const rainSys = makeRain(isCoarsePointer ? 1500 : 3000);
const snowSys = makeSnow(isCoarsePointer ? 2200 : 5200);
let lastCamX = state.x;
let lastCamZ = state.z;
let lowFpsSamples = 0;

function wrapBox(v, size) {
  return ((v + size / 2) % size + size) % size - size / 2;
}

function updateParticles(dt, nowMs) {
  const dx = state.x - lastCamX;
  const dz = state.z - lastCamZ;
  lastCamX = state.x;
  lastCamZ = state.z;
  const blend = env.weatherBlend;

  if (env.weather === 'rain' && blend > 0.01) {
    rainSys.obj.visible = true;
    rainSys.obj.position.set(state.x, state.y, state.z);
    rainSys.obj.material.opacity = 0.34 * blend;
    const { pos, drops, draw } = rainSys;
    for (let i = 0; i < draw; i++) {
      const d = drops[i];
      d.y -= d.speed * dt;
      d.x = wrapBox(d.x - dx, PARTICLE_BOX.x);
      d.z = wrapBox(d.z - dz, PARTICLE_BOX.z);
      if (d.y < -2) d.y += PARTICLE_BOX.y;
      const o = i * 6;
      pos[o] = d.x; pos[o + 1] = d.y; pos[o + 2] = d.z;
      pos[o + 3] = d.x + 0.14; pos[o + 4] = d.y - 0.8; pos[o + 5] = d.z;
    }
    rainSys.obj.geometry.setDrawRange(0, draw * 2);
    rainSys.obj.geometry.attributes.position.needsUpdate = true;
  } else {
    rainSys.obj.visible = false;
  }

  if (env.weather === 'snow' && blend > 0.01) {
    snowSys.obj.visible = true;
    snowSys.obj.position.set(state.x, state.y, state.z);
    snowSys.obj.material.opacity = 0.92 * blend;
    const { pos, flakes, draw } = snowSys;
    const tSec = nowMs / 1000;
    for (let i = 0; i < draw; i++) {
      const f = flakes[i];
      f.y -= f.speed * dt;
      f.x = wrapBox(f.x - dx, PARTICLE_BOX.x);
      f.z = wrapBox(f.z - dz, PARTICLE_BOX.z);
      if (f.y < -2) f.y += PARTICLE_BOX.y;
      const o = i * 3;
      pos[o] = f.x + Math.sin(tSec * 0.9 + f.phase) * 0.35;
      pos[o + 1] = f.y;
      pos[o + 2] = f.z + Math.cos(tSec * 0.7 + f.phase) * 0.35;
    }
    snowSys.obj.geometry.setDrawRange(0, draw);
    snowSys.obj.geometry.attributes.position.needsUpdate = true;
  } else {
    snowSys.obj.visible = false;
  }
}

// 帧率自适应降级：天气开启且持续低帧时粒子减半（最低 1/4）
function adaptParticles(fps) {
  if (env.weather === 'clear' || env.weatherBlend < 0.5) { lowFpsSamples = 0; return; }
  if (fps > 0 && fps < 24) {
    if (++lowFpsSamples >= 6) {
      lowFpsSamples = 0;
      for (const sys of [rainSys, snowSys]) {
        sys.draw = Math.max(Math.floor(sys.count / 4), Math.floor(sys.draw / 2));
      }
    }
  } else {
    lowFpsSamples = 0;
  }
}

// 由灯球的实例变换还原实际灯位。
const lampLights = [];
const lampMeshes = [];
const realLamps=[];
function buildLampLights(){
  const tm=new THREE.Matrix4(),v=new THREE.Vector3();
  for(const obj of lampMeshes) {
    obj.updateWorldMatrix(true,false);
    obj.geometry.computeBoundingBox();
    const c=obj.geometry.boundingBox.getCenter(new THREE.Vector3());
    for(let i=0;i<(obj.count||1);i++) {
      if(obj.isInstancedMesh)obj.getMatrixAt(i,tm);else tm.identity();
      v.copy(c).applyMatrix4(tm).applyMatrix4(obj.matrixWorld);
      if(v.y>2.2)realLamps.push(v.clone());
    }
  }
  // Pool the nearest sources to keep the shader size stable.
  for(let i=0;i<Math.min(3,realLamps.length);i++){
    const light=new THREE.PointLight(0xffc484,0,22,1.65);
    scene.add(light);
    lampLights.push(light);
  }
}
function positionLamps(x,z){
  const d=p=>(p.x-x)**2+(p.z-z)**2;
  realLamps.sort((a,b)=>d(a)-d(b));
  lampLights.forEach((lamp,i)=>lamp.position.copy(realLamps[i]));
}

// 星空（黑暗系数驱动透明度，雨雪时隐去）
const starGeo = new THREE.BufferGeometry();
{
  const N = 900;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const theta = Math.random() * Math.PI * 2;
    const y = 0.12 + Math.random() * 0.88;
    const r = Math.sqrt(1 - y * y) * 2400;
    pos[i * 3] = Math.cos(theta) * r;
    pos[i * 3 + 1] = y * 2400;
    pos[i * 3 + 2] = Math.sin(theta) * r;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
}
const starMat = new THREE.PointsMaterial({
  color: 0xdce8ff, size: 1.7, sizeAttenuation: false,
  transparent: true, opacity: 0, depthWrite: false, fog: false,
});
const stars = new THREE.Points(starGeo, starMat);
stars.frustumCulled = false;
scene.add(stars);

// ---- 对外控制 ----
function setSeason(s){
  if(!Object.hasOwn(seasons,s))return;
  env.season=s;
  applyEnvironment();
  syncEnvPanel();
}
function setTimeOfDay(hour) {
  if(!Number.isFinite(hour))return;
  env.timeOfDay = ((hour % 24) + 24) % 24;
  applyEnvironment();
  syncEnvPanel();
}
function setWeather(w) {
  if (!['clear', 'rain', 'snow'].includes(w)) return;
  env.weather = w;
  applyEnvironment();
  syncEnvPanel();
}
function campusHourNow() {
  const d = new Date(Date.now() + 8 * 3600 * 1000); // 集宁 = UTC+8
  return d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
}
let followTimer = null;
function setFollowCampusTime(on) {
  env.followCampusTime = on;
  if (followTimer) { clearInterval(followTimer); followTimer = null; }
  if (on) {
    setTimeOfDay(campusHourNow());
    followTimer = setInterval(() => setTimeOfDay(campusHourNow()), 20000);
  }
  syncEnvPanel();
}

// 每帧推进天气过渡（0.8 s 线性）
function updateEnvironment(dt, nowMs) {
  const target = env.weather === 'clear' ? 0 : 1;
  if (env.weatherBlend !== target) {
    const step = dt / 0.8;
    env.weatherBlend = target > env.weatherBlend
      ? Math.min(target, env.weatherBlend + step)
      : Math.max(target, env.weatherBlend - step);
    applyEnvironment();
  }
  updateParticles(dt, nowMs);
}

// ---- 环境面板 UI（右上角，z-index 30，低于公告遮罩 9999 与加载遮罩 40）----
const envPanel = document.getElementById('env-panel');
const envToggle = document.getElementById('env-toggle');
const envBody = document.getElementById('env-body');
const envSlider = document.getElementById('env-time-slider');
const envTimeLabel = document.getElementById('env-time-label');
const envFollowBtn = document.getElementById('env-follow');
const seasonsUI=Array.from(document.querySelectorAll('[data-season]'));
const envWeatherBtns = Array.from(document.querySelectorAll('.env-weather-btn'));

function formatHour(h) {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60+.00001);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
function syncEnvPanel() {
  if (!envPanel) return;
  if (document.activeElement !== envSlider) envSlider.value = String(env.timeOfDay);
  envTimeLabel.textContent = formatHour(env.timeOfDay);
  document.getElementById('env-summary').textContent=seasons[env.season].label+' · '+({clear:'晴',rain:'雨',snow:'雪'})[env.weather]+'  '+envTimeLabel.textContent;
  for(const btn of seasonsUI)btn.setAttribute('aria-pressed',String(btn.dataset.season===env.season));
  envFollowBtn.setAttribute('aria-pressed',String(env.followCampusTime));
  for (const btn of envWeatherBtns) {
    btn.classList.toggle('active', btn.dataset.weather === env.weather);
    btn.setAttribute('aria-pressed',String(btn.dataset.weather===env.weather));
  }
  envFollowBtn.classList.toggle('active', env.followCampusTime);
  envFollowBtn.textContent = env.followCampusTime ? '跟随校园时间 · 开' : '跟随校园时间';
}
if (envPanel) {
  seasonsUI.forEach(btn=>btn.addEventListener('click',()=>setSeason(btn.dataset.season)));
  document.querySelectorAll('[data-spot]').forEach(btn=>btn.addEventListener('click',()=>{
    visit(btn.dataset.spot);
    if(state.isTouchDevice)envToggle.click();
  }));
  // 面板内操作不触发转视角/移动
  for (const ev of ['pointerdown', 'touchstart', 'mousedown', 'wheel']) {
    envPanel.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  }
  envToggle.addEventListener('click', () => {
    const collapsed = envPanel.classList.toggle('collapsed');
    envToggle.setAttribute('aria-expanded', String(!collapsed));
  });
  if (window.innerWidth < 640) {envPanel.classList.add('collapsed');envToggle.setAttribute('aria-expanded','false');}
  envSlider.addEventListener('input', () => {
    if (env.followCampusTime) setFollowCampusTime(false);
    setTimeOfDay(parseFloat(envSlider.value));
  });
  for (const btn of envWeatherBtns) {
    btn.addEventListener('click', () => setWeather(btn.dataset.weather));
  }
  envFollowBtn.addEventListener('click', () => setFollowCampusTime(!env.followCampusTime));
  syncEnvPanel();
}
applyEnvironment();

// 分享/验收链接参数：?t=18.6&w=rain 直接打开指定时刻与天气
{
  const q = new URLSearchParams(location.search);
  setSeason(q.get('season')||q.get('s'));
  const qt = parseFloat(q.get('t'));
  if (Number.isFinite(qt)) setTimeOfDay(qt);
  const qw = q.get('w');
  if (['rain','snow'].includes(qw)) {
    setWeather(qw);
    env.weatherBlend = 1;
    applyEnvironment();
  }
}

// ============================================================================
// 主循环与帧率统计
// ============================================================================
let lastTime = performance.now();
let fpsFrames = 0;
let fpsLastSample = performance.now();
let currentFps = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  fpsFrames++;
  if (now - fpsLastSample >= 500) {
    currentFps = (fpsFrames * 1000) / (now - fpsLastSample);
    fpsFrames = 0;
    fpsLastSample = now;
    adaptParticles(currentFps);
  }

  if (state.loaded && state.entered && !state.debugCameraOverride) {
    let moveForward = 0;
    let moveRight = 0;

    if (state.keys.KeyW || state.keys.ArrowUp || state.touchMove.forward) moveForward += 1;
    if (state.keys.KeyS || state.keys.ArrowDown || state.touchMove.backward) moveForward -= 1;
    if (state.keys.KeyD || state.keys.ArrowRight || state.touchMove.right) moveRight += 1;
    if (state.keys.KeyA || state.keys.ArrowLeft || state.touchMove.left) moveRight -= 1;

    if (moveForward !== 0 || moveRight !== 0) {
      const len = Math.hypot(moveForward, moveRight);
      moveForward /= len;
      moveRight /= len;

      const sprinting = !!(
        state.keys.ShiftLeft ||
        state.keys.ShiftRight ||
        state.touchSprint
      );
      const speed = sprinting ? CONFIG.sprintSpeed : CONFIG.walkSpeed;

      // 水平前向 (-sin(yaw), -cos(yaw)) 与右向 (cos(yaw), -sin(yaw))
      const sinY = Math.sin(state.yaw);
      const cosY = Math.cos(state.yaw);
      const dx = (-sinY * moveForward + cosY * moveRight) * speed * dt;
      const dz = (-cosY * moveForward - sinY * moveRight) * speed * dt;

      const next = collision.move(state.x, state.z, dx, dz, CONFIG.playerRadius);
      state.x = next.x;
      state.z = next.z;
      const rx=state.x-97.9067,rz=state.z-83.8458;
      const inside=Math.abs(rx*.9704-rz*.2414)<33 && Math.abs(rx*.2414+rz*.9704)<123.7;
      state.y+=(CONFIG.eyeHeight+(inside ? .42 : 0)-state.y)*Math.min(1,dt*12);
    }

    syncCamera();
  }

  if (!state.loaded || document.hidden) return;
  windClock.value=now*.001;
  updateEnvironment(dt, now);
  updateFlagLighting();
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// 轻量只读调试与自测接口（供本地验收截图与帧率采样，不影响正常漫游）
window.__ROAM_DEBUG__ = {
  getState: () => ({
    loaded: state.loaded,
    entered: state.entered,
    x: state.x,
    y: state.y,
    z: state.z,
    yaw: state.yaw,
    pitch: state.pitch,
    fps: Math.round(currentFps),
    collisionCount: collision.boxes.length,
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
    texturesUpdated: textureAnisotropyApplied.length,
    exposure: renderer.toneMappingExposure,
  }),
  enter: () => {
    state.entered = true;
    overlay.classList.add('hidden');
    updateHintUI();
  },
  setPose: (x, y, z, lookAtX, lookAtY, lookAtZ) => {
    state.debugCameraOverride = true;
    state.x = x;
    state.y = y;
    state.z = z;
    camera.position.set(x, y, z);
    camera.lookAt(lookAtX, lookAtY, lookAtZ);
    skyDome.position.set(x, y, z);
    updateShadowFrustum(x, z,true);
    renderer.render(scene, camera);
  },
  setPlayerLook: (x, y, z, yaw, pitch) => {
    state.debugCameraOverride = false;
    state.x = x;
    state.y = y;
    state.z = z;
    state.yaw = yaw;
    state.pitch = clampPitch(pitch);
    syncCamera();
    renderer.render(scene, camera);
  },
  renderOrthoDataUrl: (cx, cz, halfW, halfH) => {
    // 同步渲染俯视正交底图并立即导出 DataURL（避免双缓冲清空）
    state.debugCameraOverride = true;
    const ortho = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 1, 1200);
    ortho.position.set(cx, 500, cz);
    ortho.up.set(0, 0, -1);
    ortho.lookAt(cx, 0, cz);
    const prevCast = sunLight.castShadow;
    sunLight.castShadow = false;
    renderer.render(scene, ortho);
    const url = renderer.domElement.toDataURL('image/png');
    sunLight.castShadow = prevCast;
    return url;
  },
  getLightingConfig: () => ({
    toneMapping: 'ACESFilmicToneMapping',
    toneMappingExposure: renderer.toneMappingExposure,
    skyBgHex: '#' + CONFIG.skyBgHex.toString(16).padStart(6, '0'),
    sunColor: '#' + CONFIG.sunColor.toString(16).padStart(6, '0'),
    sunIntensity: sunLight.intensity,
    sunOffset: sunOffsetCurrent.toArray(),
    shadowFrustumM: CONFIG.shadowExtent * 2,
    shadowMapSize: CONFIG.shadowMapSize,
    hemiSkyColor: '#' + CONFIG.hemiSkyColor.toString(16).padStart(6, '0'),
    hemiGroundColor: '#' + CONFIG.hemiGroundColor.toString(16).padStart(6, '0'),
    hemiIntensity: hemiLight.intensity,
    ambientColor: '#' + CONFIG.ambientColor.toString(16).padStart(6, '0'),
    ambientIntensity: ambientLight.intensity,
  }),
  setTimeOfDay: (h) => { setFollowCampusTime(false); setTimeOfDay(h); renderer.render(scene, camera); },
  setWeather: (w) => { setWeather(w); env.weatherBlend = w === 'clear' ? 0 : 1; applyEnvironment(); renderer.render(scene, camera); },
  setSeason: (s) => {setSeason(s);renderer.render(scene,camera);},
  visit,
  getEnvState: () => ({
    season:env.season,
    readyMs, lamps:realLamps.length, camera:camera.matrixWorld.toArray(),
    calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,
    programs:renderer.info.programs.length, textures:renderer.info.memory.textures,
    timeOfDay: env.timeOfDay,
    weather: env.weather,
    weatherBlend: env.weatherBlend,
    dark: env.dark,
    fogDensity: scene.fog.density,
    nightMats: nightMats.map((nm) => ({ name: nm.mat.name, intensity: nm.mat.emissiveIntensity })),
    rainDraw: rainSys.draw,
    snowDraw: snowSys.draw,
  }),
  getBgmState: () => ({
    paused: bgmAudio.paused,
    muted: bgmMuted,
    loop: bgmAudio.loop,
    src: bgmAudio.getAttribute('src') || bgmAudio.src,
  }),
};

// 启动渲染循环与资源加载
syncCamera();
requestAnimationFrame(animate);
initAssets();
