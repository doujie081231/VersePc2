// glass-wallpaper-mirror.js — 液态玻璃壁纸镜像
//
// 直连 Wallpaper Engine 的视频壁纸是 body 下的独立 <video> 图层，
// Chromium 的 backdrop-filter 采样不到它；这里把视频帧画到 #app 内的 canvas，
// 玻璃面板再对这个 canvas 做 backdrop-filter，从而实现“只虚化面板后面”的效果。
// 仅在液态玻璃开启且虚化 > 0 时运行；关闭后画布隐藏，原始壁纸恢复。

const MIRROR_ID = 'glass-wallpaper-canvas';
let active = false;
let rafId = 0;
let lastSource = null;
let lastTime = -1;
let lastWidth = 0;
let lastHeight = 0;

const canRaf = typeof requestAnimationFrame === 'function';
function scheduleFrame() {
  return canRaf ? requestAnimationFrame(tick) : 0;
}
function cancelFrame(id) {
  if (id && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
}

function ensureCanvas() {
  let canvas = document.getElementById(MIRROR_ID);
  if (!canvas) {
    const app = document.getElementById('app');
    if (!app) return null;
    canvas = document.createElement('canvas');
    canvas.id = MIRROR_ID;
    canvas.setAttribute('aria-hidden', 'true');
    app.insertBefore(canvas, app.firstChild);
  }
  return canvas;
}

function isShown(el) {
  if (!el) return false;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return false;
  const opacity = parseFloat(cs.opacity);
  return !Number.isFinite(opacity) || opacity > 0.01;
}

// 优先取当前可见的 WE / 自定义视频；没有视频时退回图片壁纸的 canvas
function pickSource() {
  const container = document.getElementById('wallpaper-video-container');
  if (container && isShown(container)) {
    const videos = [...container.querySelectorAll('video')];
    let best = null;
    let bestScore = -1;
    for (const video of videos) {
      if (!video.videoWidth || !video.videoHeight || !isShown(video)) continue;
      const score = (video.paused ? 0 : 1) + (parseFloat(getComputedStyle(video).opacity) || 0);
      if (score > bestScore) {
        best = video;
        bestScore = score;
      }
    }
    if (best) return { el: best, isVideo: true };
  }
  for (const id of ['wallpaper-canvas', 'wallpaper-canvas-gl']) {
    const canvas = document.getElementById(id);
    if (!canvas || !canvas.width || !canvas.height || !isShown(canvas)) continue;
    return { el: canvas, isVideo: false };
  }
  return null;
}

function drawSource(canvas, source) {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const width = Math.max(1, Math.round(window.innerWidth * dpr));
  const height = Math.max(1, Math.round(window.innerHeight * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    lastWidth = width;
    lastHeight = height;
  }
  const sw = source.isVideo ? source.el.videoWidth : source.el.width;
  const sh = source.isVideo ? source.el.videoHeight : source.el.height;
  if (!sw || !sh) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const scale = Math.max(width / sw, height / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  try {
    // 自定义视频壁纸自身的 blur 设置也保留到镜像里
    const filter = source.isVideo ? getComputedStyle(source.el).filter : 'none';
    ctx.filter = filter && filter !== 'none' ? filter : 'none';
    ctx.drawImage(source.el, (width - dw) / 2, (height - dh) / 2, dw, dh);
    ctx.filter = 'none';
  } catch (e) {
    canvas.classList.remove('is-active');
  }
}

function tick() {
  rafId = 0;
  if (!active) return;
  const canvas = ensureCanvas();
  if (!canvas) {
    rafId = scheduleFrame();
    return;
  }
  const source = pickSource();
  if (!source) {
    canvas.classList.remove('is-active');
    lastSource = null;
    lastTime = -1;
    rafId = scheduleFrame();
    return;
  }
  const time = source.isVideo ? source.el.currentTime : 0;
  const needDraw =
    source.el !== lastSource ||
    canvas.width !== lastWidth ||
    canvas.height !== lastHeight ||
    (source.isVideo && time !== lastTime);
  if (needDraw) {
    drawSource(canvas, source);
    lastSource = source.el;
    lastTime = time;
  }
  canvas.classList.add('is-active');
  rafId = scheduleFrame();
}

/// 开启/关闭镜像。enabled 为真且存在壁纸源时画布显示，否则隐藏。
function syncGlassWallpaperMirror(enabled) {
  const next = !!enabled;
  if (next === active) {
    if (next && !rafId) rafId = scheduleFrame();
    return;
  }
  active = next;
  if (!active) {
    if (rafId) cancelFrame(rafId);
    rafId = 0;
    const canvas = document.getElementById(MIRROR_ID);
    if (canvas) canvas.classList.remove('is-active');
    lastSource = null;
    lastTime = -1;
    return;
  }
  ensureCanvas();
  if (!rafId) rafId = scheduleFrame();
}

export { syncGlassWallpaperMirror };
