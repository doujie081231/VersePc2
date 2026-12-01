// glass-edge-overlay.js — 真正的玻璃边缘透镜
//
// WebView2 的 backdrop-filter 不会绘制 SVG url() 滤镜，但普通 CSS filter 会。
// 这里把壁纸镜像画到每个玻璃表面内的 canvas 上，用 SDF 位移滤镜做透镜畸变，
// 再用一张柔和的圆角描边遮罩只露出边缘，得到平滑过渡的折射/色散，而不是一圈硬边框。

import { LiquidGlass } from './liquid-glass.js';

const TARGETS = [
  '.sidebar',
  '.sidebar-toggle-fab',
  '.card',
  '.modal-content',
  '.home-hero',
  '.toast',
  '.stat-card',
  '.floating-window-controls',
].join(', ');

const overlays = new Map();
let active = false;
let frameId = 0;

const canRaf = typeof requestAnimationFrame === 'function';
function scheduleFrame() {
  return canRaf ? requestAnimationFrame(frame) : 0;
}
function cancelFrame(id) {
  if (id && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
}

function buildMask(width, height, radius) {
  const band = Math.max(4, Math.min(10, Math.min(width, height) * 0.07));
  const blur = Math.max(3, band * 0.9);
  const inset = band + 4;
  const rectW = Math.max(1, width - inset * 2);
  const rectH = Math.max(1, height - inset * 2);
  const rx = Math.max(0, radius - inset);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width.toFixed(1) + '" height="' + height.toFixed(1) +
    '" viewBox="0 0 ' + width.toFixed(1) + ' ' + height.toFixed(1) + '">' +
    '<defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%">' +
    '<feGaussianBlur stdDeviation="' + blur.toFixed(1) + '"/></filter></defs>' +
    '<rect x="' + inset.toFixed(1) + '" y="' + inset.toFixed(1) + '" width="' + rectW.toFixed(1) +
    '" height="' + rectH.toFixed(1) + '" rx="' + rx.toFixed(1) + '" fill="none" stroke="#fff" stroke-width="' +
    (band * 2).toFixed(1) + '" filter="url(#b)"/></svg>';
  return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
}

/** ֻ��������һȦ���������֣�Ť����ɫɢֻ�����ڱ�Ե���ڲ���ȫ������ */
function buildEdgeRing(width, height, radius) {
  const band = Math.max(4, Math.min(7, Math.min(width, height) * 0.03));
  const inset = Math.max(1.5, band * 0.35);
  const blur = Math.max(2, band * 0.7);
  const rectW = Math.max(1, width - inset * 2);
  const rectH = Math.max(1, height - inset * 2);
  const rx = Math.max(0, radius - inset);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width.toFixed(1) + '" height="' + height.toFixed(1) +
    '" viewBox="0 0 ' + width.toFixed(1) + ' ' + height.toFixed(1) + '">' +
    '<defs><filter id="b" x="-30%" y="-30%" width="160%" height="160%">' +
    '<feGaussianBlur stdDeviation="' + blur.toFixed(2) + '"/></filter></defs>' +
    '<rect x="' + inset.toFixed(1) + '" y="' + inset.toFixed(1) + '" width="' + rectW.toFixed(1) +
    '" height="' + rectH.toFixed(1) + '" rx="' + rx.toFixed(1) + '" fill="none" stroke="#fff" stroke-width="' +
    (band * 2).toFixed(1) + '" filter="url(#b)"/></svg>';
  return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
}

function makeOverlay(element) {
  const canvas = document.createElement('canvas');
  canvas.className = 'liquid-edge-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;inset:-10px;width:calc(100% + 20px);height:calc(100% + 20px);pointer-events:none;z-index:1;border-radius:inherit;';
  element.appendChild(canvas);

  const isNav = element.matches('.sidebar, .sidebar-toggle-fab');
  const surface = LiquidGlass.apply(element, {
    overlay: true,
    // 胶囊窄、曲率大，折射强一点就会变成彩虹边；单独收敛
    depth: isNav ? 0.20 : 0.35,
    strength: isNav ? 0.55 : 0.70,
    chroma: 0,
    inset: 10,
    saturate: 1.5,
    brightness: 1.04,
  });
  if (!surface) {
    canvas.remove();
    return null;
  }
  // 先按滑条模糊，再位移；0 模糊时完全不糊，只剩边缘透镜与色散
  canvas.style.filter = 'blur(var(--glass-blur, 0px)) url(#' + surface.filterId + ')';
  const overlay = { canvas, surface, width: 0, height: 0, maskKey: '', clipKey: '' };
  overlays.set(element, overlay);
  return overlay;
}

function drawOverlay(element, overlay, mirror) {
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) {
    overlay.canvas.style.display = 'none';
    return;
  }
  overlay.canvas.style.display = 'block';
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const pad = 10;
  const width = Math.max(1, Math.round((rect.width + pad * 2) * dpr));
  const height = Math.max(1, Math.round((rect.height + pad * 2) * dpr));
  if (overlay.canvas.width !== width || overlay.canvas.height !== height) {
    overlay.canvas.width = width;
    overlay.canvas.height = height;
    overlay.width = width;
    overlay.height = height;
  }
  const radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
  const clipRadius = Math.min(radius, rect.width / 2, rect.height / 2);
  const clip = 'inset(' + pad + 'px round ' + clipRadius.toFixed(1) + 'px)';
  if (overlay.clipKey !== clip) {
    overlay.clipKey = clip;
    overlay.canvas.style.clipPath = clip;
    overlay.canvas.style.webkitClipPath = clip;
    if (element.classList.contains('sidebar-toggle-fab')) {
      const mask = 'radial-gradient(circle at center, #000 97%, transparent 100%)';
      overlay.canvas.style.maskImage = mask;
      overlay.canvas.style.webkitMaskImage = mask;
    }
  }
  const ctx = overlay.canvas.getContext('2d');
  if (!ctx) return;
  const mirrorX = mirror.width / Math.max(1, window.innerWidth);
  const mirrorY = mirror.height / Math.max(1, window.innerHeight);
  try {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(
      mirror,
      (rect.left - pad) * mirrorX,
      (rect.top - pad) * mirrorY,
      (rect.width + pad * 2) * mirrorX,
      (rect.height + pad * 2) * mirrorY,
      0,
      0,
      width,
      height
    );
  } catch (e) {
    overlay.canvas.style.display = 'none';
  }
}

function isVisible(element) {
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  if (rect.bottom <= 0 || rect.top >= window.innerHeight) return false;
  const style = getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

function frame() {
  frameId = 0;
  if (!active) return;
  const mirror = document.getElementById('glass-wallpaper-canvas');
  const mirrorVisible = !!mirror && getComputedStyle(mirror).display !== 'none';
  const seen = new Set();
  document.querySelectorAll(TARGETS).forEach((element) => {
    if (!isVisible(element)) return;
    seen.add(element);
    const overlay = overlays.get(element) || makeOverlay(element);
    if (!overlay) return;
    if (mirrorVisible) drawOverlay(element, overlay, mirror);
    else overlay.canvas.style.display = 'none';
  });
  overlays.forEach((overlay, element) => {
    if (seen.has(element)) return;
    overlay.canvas.remove();
    LiquidGlass.remove(element);
    overlays.delete(element);
  });
  frameId = scheduleFrame();
}

function start() {
  if (active) return;
  active = true;
  if (!frameId) frameId = scheduleFrame();
}

function stop() {
  active = false;
  if (frameId) cancelFrame(frameId);
  frameId = 0;
  overlays.forEach((overlay, element) => {
    overlay.canvas.remove();
    LiquidGlass.remove(element);
  });
  overlays.clear();
}

/// 液态玻璃开关：启动/停止边缘透镜叠加层
function initGlassEdgeOverlays(enabled) {
  if (enabled) start();
  else stop();
}

export { initGlassEdgeOverlays };
