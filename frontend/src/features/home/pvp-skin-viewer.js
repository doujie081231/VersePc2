/* pvp-skin-viewer.js — 默认模式主页 3D 人物模型查看器
 * 使用项目内置的 skinview3d（three.js + SkinViewer）渲染当前账户皮肤：
 *   - 取景：头部顶留白 + 头部 + 躯干（上半身特写），不裁头
 *   - 鼠标拖拽水平旋转（带缓动），滚轮缩放
 *   - 头部跟随鼠标轻微转动，IdleAnimation 保持呼吸/手臂待机动作
 *   - 背景透明以透出主题色天空
 */
import { _lazyLoadScript } from '../../core/utils.js';

// 缩放系数：1 = 默认上半身取景（越大越近）
const MIN_ZOOM = 0.8;
const MAX_ZOOM = 2.4;
const DEFAULT_ZOOM = 0.95;
// 默认取景覆盖的世界单位高度：头顶留白 + 头部(8) + 躯干(12)
const VIEW_HEIGHT = 24;
// 头顶到画面上边缘的留白（世界单位），越大人物越靠下
const HEAD_TOP_MARGIN = 3;

let _libPromise = null;

function ensureSkinViewerLib() {
  if (window.skinview3d) return Promise.resolve(window.skinview3d);
  if (_libPromise) return _libPromise;
  _libPromise = _lazyLoadScript('js/skinview3d.bundle.js')
    .then(function () {
      if (!window.skinview3d) throw new Error('skinview3d unavailable');
      return window.skinview3d;
    })
    .catch(function (err) {
      _libPromise = null;
      throw err;
    });
  return _libPromise;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * 创建默认模式人物查看器。
 * @param {HTMLCanvasElement} canvas 用于渲染的 canvas
 * @param {HTMLElement} container 尺寸参考容器
 * @param {{ skin?: string, name?: string, model?: string }} options
 * @returns {Promise<{ dispose: () => void, setSkin: (url: string, model?: string) => Promise<void>, viewer: any }>}
 */
export async function createPvpSkinViewer(canvas, container, options = {}) {
  if (!canvas || !container) throw new Error('canvas/container missing');
  const lib = await ensureSkinViewerLib();

  const rect0 = container.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect0.width) || 800);
  const height = Math.max(1, Math.round(rect0.height) || 600);

  const viewer = new lib.SkinViewer({
    canvas: canvas,
    width: width,
    height: height,
    skin: options.skin || 'img/steve_skin.png',
    model: 'auto-detect',
    // 透明背景：由 CSS 主题色天空渐变作为底
    background: null,
    fov: 30,
    enableControls: false,
    animation: new lib.IdleAnimation(),
  });
  if (viewer.animation) viewer.animation.speed = 0.8;
  viewer.cameraLight.intensity = 1.2;
  viewer.globalLight.intensity = 2.5;

  // 皮肤加载失败（离线账号 / 服务器不可达）时退回内置默认皮肤，避免人物全黑
  try {
    await viewer.loadSkin(options.skin || 'img/steve_skin.png', { model: 'auto-detect' });
  } catch (e) {
    try { await viewer.loadSkin(options.model === 'slim' ? 'img/skin_alex.png' : 'img/steve_skin.png'); } catch (_) {}
  }

  let disposed = false;
  let rafId = 0;
  let lastTime = performance.now();
  let yaw = 0;
  let targetYaw = 0;
  let zoom = DEFAULT_ZOOM;
  let pointerX = 0;
  let pointerY = 0;
  let pointerInside = false;
  let dragging = false;
  let lastPointerX = 0;
  let resizeTimer = null;

  /**
   * 取头部方块（含帽子层）在世界坐标里的最高点。
   * 头部的 group 原点在脖子处，不能直接用 group 坐标 + 4 推算，必须读网格包围盒。
   */
  function getHeadTopY() {
    const skin = viewer.playerObject && viewer.playerObject.skin;
    if (!skin || !skin.head) return null;
    viewer.playerWrapper.updateMatrixWorld(true);
    const head = skin.head;
    let top = -Infinity;
    for (let i = 0; i < head.children.length; i++) {
      const mesh = head.children[i];
      const geo = mesh && mesh.geometry;
      if (!geo) continue;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const bb = geo.boundingBox;
      if (!bb) continue;
      mesh.updateWorldMatrix(true, false);
      const e = mesh.matrixWorld.elements;
      for (let a = 0; a < 2; a++) {
        for (let b = 0; b < 2; b++) {
          for (let c = 0; c < 2; c++) {
            const x = a ? bb.max.x : bb.min.x;
            const y = b ? bb.max.y : bb.min.y;
            const z = c ? bb.max.z : bb.min.z;
            const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
            if (wy > top) top = wy;
          }
        }
      }
    }
    return top === -Infinity ? null : top;
  }

  /**
   * 按头部实际世界坐标计算镜头距离与目标点，保证头顶始终在画面内。
   */
  function applyFraming() {
    const cam = viewer.camera;
    const skin = viewer.playerObject && viewer.playerObject.skin;
    let headTop = getHeadTopY();
    if (headTop == null) {
      // 兜底：头部 group 原点 + 半高
      let headY = 4;
      try {
        const tmp = cam.position.clone();
        tmp.set(0, 0, 0);
        headY = skin.head.getWorldPosition(tmp).y;
      } catch (e) {}
      headTop = headY + 4;
    }

    const viewHeight = VIEW_HEIGHT / zoom;
    const centerY = headTop + HEAD_TOP_MARGIN - viewHeight / 2;
    const dist = (viewHeight / 2) / Math.tan((cam.fov * Math.PI) / 180 / 2);

    cam.position.set(0, centerY, dist);
    cam.lookAt(0, centerY, 0);
    cam.updateProjectionMatrix();
    if (viewer.controls && viewer.controls.target) {
      viewer.controls.target.set(0, centerY, 0);
      viewer.controls.update();
    }
  }

  function layout() {
    if (disposed) return;
    const rect = container.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width) || width);
    const h = Math.max(1, Math.round(rect.height) || height);
    viewer.setSize(w, h);
    viewer.playerWrapper.position.set(0, 0, 0);
    viewer.playerWrapper.rotation.y = yaw;
    applyFraming();
    viewer.render();
  }

  function onPointerDown(e) {
    if (e.button !== 0) return;
    dragging = true;
    lastPointerX = e.clientX;
    canvas.classList.add('is-dragging');
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  }

  function onPointerMove(e) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      pointerX = clamp(((e.clientX - rect.left) / rect.width - 0.5) * 2, -1, 1);
      pointerY = clamp(((e.clientY - rect.top) / rect.height - 0.5) * 2, -1, 1);
      pointerInside = true;
    }
    if (!dragging) return;
    const dx = e.clientX - lastPointerX;
    lastPointerX = e.clientX;
    targetYaw += dx * 0.009;
  }

  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    canvas.classList.remove('is-dragging');
    try { if (e && e.pointerId != null) canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  }

  function onPointerLeave() {
    pointerInside = false;
  }

  function onWheel(e) {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    zoom = clamp(zoom + dir * 0.08, MIN_ZOOM, MAX_ZOOM);
    layout();
  }

  function onContextMenu(e) {
    e.preventDefault();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);

  let resizeObserver = null;
  function scheduleResize() {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resizeTimer = null;
      layout();
    }, 100);
  }
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(scheduleResize);
    resizeObserver.observe(container);
  } else {
    window.addEventListener('resize', scheduleResize);
  }

  function applyHeadLook() {
    const skin = viewer.playerObject && viewer.playerObject.skin;
    const head = skin && skin.head;
    if (!head) return;
    const targetY = pointerInside ? pointerX * 0.42 : 0;
    const targetX = pointerInside ? pointerY * 0.26 : 0;
    head.rotation.y += (targetY - head.rotation.y) * 0.12;
    head.rotation.x += (targetX - head.rotation.x) * 0.12;
  }

  function tick(now) {
    if (disposed) return;
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    yaw += (targetYaw - yaw) * Math.min(1, dt * 12);
    if (viewer.playerWrapper) viewer.playerWrapper.rotation.y = yaw;
    applyHeadLook();
    rafId = requestAnimationFrame(tick);
  }

  layout();
  rafId = requestAnimationFrame(tick);

  async function setSkin(url, model) {
    if (disposed) return;
    await viewer.loadSkin(url || 'img/steve_skin.png', { model: model || 'auto-detect' });
    layout();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (resizeTimer) clearTimeout(resizeTimer);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerup', endDrag);
    canvas.removeEventListener('pointercancel', endDrag);
    canvas.removeEventListener('pointerleave', onPointerLeave);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onContextMenu);
    if (resizeObserver) resizeObserver.disconnect();
    else window.removeEventListener('resize', scheduleResize);
    try { viewer.dispose(); } catch (_) {}
  }

  return { dispose: dispose, setSkin: setSkin, viewer: viewer };
}
