import * as THREE from '../vendor/three.module.min.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/meshopt_decoder.module.js';

// ============================================================================
// 配置常量（严格对齐任务书 012 §3–§6 及修订条款 §R1–§R11）
// ============================================================================
const CONFIG = {
  glbUrl: './assets/campus-web-v11.glb',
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

  // §5, §6, R8: 光照与渲染参数（不修改任何 GLB 材质颜色）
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

// ============================================================================
// Three.js 场景、相机、渲染器与光照
// ============================================================================
const scene = new THREE.Scene();
scene.fog = null; // §3: 无雾
scene.background = new THREE.Color(CONFIG.skyBgHex); // R8: 浅蓝天空背景，不得黑底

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
renderer.shadowMap.type = THREE.PCFSoftShadowMap; // §5: PCF 软阴影
canvasWrap.appendChild(renderer.domElement);

// 轻量浅蓝天空渐变穹顶（无外部贴图、确保仰视/平视地平线干净通透）
function createSkyDome() {
  const skyGeo = new THREE.SphereGeometry(2600, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x5da2df) },
      midColor: { value: new THREE.Color(0x9ac9ef) },
      horizonColor: { value: new THREE.Color(0xdbeaf7) },
      bottomColor: { value: new THREE.Color(0xc5ced6) },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col;
        if (h >= 0.0) {
          float t1 = smoothstep(0.0, 0.22, h);
          float t2 = smoothstep(0.22, 0.85, h);
          col = mix(horizonColor, midColor, t1);
          col = mix(col, topColor, t2);
        } else {
          col = mix(horizonColor, bottomColor, smoothstep(0.0, -0.15, h));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  return sky;
}
const skyDome = createSkyDome();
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

function updateShadowFrustum(px, pz) {
  // 按阴影纹素对齐，避免移动时阴影边缘抖动
  const texelWorld = (CONFIG.shadowExtent * 2) / CONFIG.shadowMapSize;
  const sx = Math.round(px / texelWorld) * texelWorld;
  const sz = Math.round(pz / texelWorld) * texelWorld;
  sunLight.target.position.set(sx, 0, sz);
  sunLight.position.set(
    sx + CONFIG.sunOffset.x,
    CONFIG.sunOffset.y,
    sz + CONFIG.sunOffset.z
  );
  sunLight.target.updateMatrixWorld();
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
  skyDome.position.set(state.x, 0, state.z);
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
    hudHint.textContent = 'WASD 移动 · 按住拖拽 转视角 · Shift 疾跑';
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
        state.yaw -= dx * CONFIG.touchSensitivity;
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
  } else {
    requestLockSafely();
  }
  updateHintUI();
}
btnEnter.addEventListener('click', enterRoam);

// ============================================================================
// 模型与碰撞加载（本地 MeshoptDecoder，零外链 CDN，不覆盖材质颜色）
// ============================================================================
function showLoading(pct, msg) {
  errorBox.classList.add('hidden');
  readyBox.classList.add('hidden');
  loadingBox.classList.remove('hidden');
  progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  loadingText.textContent = msg;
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
              `校园模型加载失败，请检查网络或确认 assets/campus-web-v11.glb 可访问。（${err?.message || '未知错误'}）`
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

    // R8: 对 GLB 内全部贴图统一开启 renderer 支持的最大各向异性；R11: 绝不覆写任何材质颜色
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const seenTextures = new Set();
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
        for (const slot of texSlots) {
          const tex = m[slot];
          if (tex && !seenTextures.has(tex)) {
            seenTextures.add(tex);
            tex.anisotropy = maxAniso;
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
    state.loaded = true;
    syncCamera();
    renderer.render(scene, camera);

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
    }

    syncCamera();
  }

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
    skyDome.position.set(x, 0, z);
    updateShadowFrustum(x, z);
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
    sunOffset: CONFIG.sunOffset.toArray(),
    shadowFrustumM: CONFIG.shadowExtent * 2,
    shadowMapSize: CONFIG.shadowMapSize,
    hemiSkyColor: '#' + CONFIG.hemiSkyColor.toString(16).padStart(6, '0'),
    hemiGroundColor: '#' + CONFIG.hemiGroundColor.toString(16).padStart(6, '0'),
    hemiIntensity: hemiLight.intensity,
    ambientColor: '#' + CONFIG.ambientColor.toString(16).padStart(6, '0'),
    ambientIntensity: ambientLight.intensity,
  }),
};

// 启动渲染循环与资源加载
syncCamera();
requestAnimationFrame(animate);
initAssets();
