// glass-page-fade.js — 页面正文「贴边渐隐 + 内容虚化」
//
// 要求：内容接近页面顶/底时逐渐消失并虚化，但不影响背景（壁纸）。
// 做法：不铺任何覆盖层，只改正文自身：
//   1) 正文块的 mask 渐变 —— 越靠边越透明，内容真的消失、透出壁纸
//   2) 卡片级 filter: blur —— 只有真正压在边缘带里的卡片会被虚化（背景不动），
//      大容器本身永远不做 blur，避免整页糊掉
// 渐隐曲线加速：越靠近边缘变化越快。
//
// 渐隐深度不是固定值，而是跟着「还能滚多少」收放：
//   - 贴在顶部（scrollTop≈0）时顶部不做渐隐，滚到底（剩余≈0）时底部不做渐隐，
//     否则最后一行内容永远被压在渐隐带里（保存设置 / 重置默认这类按钮就看不见了）；
//   - 页面本身不需要滚动（内容没超出可视区）时上下都是「最后一行」，
//     整页不做渐隐 —— Rust 版这类单屏页面属于此类。

const FADE_HOLD = 10; // 顶部完全透明区
const FADE_END = 56; // 顶部渐隐最大深度
const FADE_BOTTOM = 44; // 底部渐隐最大深度
const MAX_BLUR = 0; // 卡片最大虚化 px
const ITEM_MAX_HEIGHT = 340; // 只把「卡片级」元素当作虚化对象
const ITEM_LIMIT = 220; // 单页最多处理的卡片数

// 渐隐曲线：t=0 在边缘（透明），t=1 在外缘（不透明）
const TOP_CURVE = [[0, 0], [0.2, 0.04], [0.45, 0.2], [0.7, 0.49], [0.88, 0.77], [1, 1]];
const BOTTOM_CURVE = [[0, 1], [0.12, 0.77], [0.3, 0.49], [0.55, 0.2], [0.8, 0.04], [1, 0]];

let active = false;
let frame = 0;
let observer = null;
const touched = new Set();
let itemCache = { page: null, stamp: 0, items: [] };

function canRaf() {
  return typeof requestAnimationFrame === 'function';
}

function clearMask(element) {
  if (!element || !touched.has(element)) return;
  element.style.webkitMaskImage = '';
  element.style.maskImage = '';
  element.style.filter = '';
  touched.delete(element);
}

function applyTo(element, gradient, blurPx) {
  if (element.style.maskImage !== gradient) {
    element.style.webkitMaskImage = gradient;
    element.style.maskImage = gradient;
  }
  const filterValue = blurPx > 0.12 ? 'blur(' + blurPx.toFixed(2) + 'px)' : '';
  if (element.style.filter !== filterValue) element.style.filter = filterValue;
  touched.add(element);
}

/**
 * 拼 mask 渐变。坐标都是元素自身坐标系（px）：
 *   topBand    = { from, depth }，可视区顶边在元素内的位置 + 本次渐隐深度
 *   bottomBand = { to, depth }，可视区底边在元素内的位置 + 本次渐隐深度
 * 某一段为 null 表示这一侧不需要渐隐（顶/底已经是内容真正的边界）。
 */
function bodyMask(topBand, bottomBand) {
  const stops = [];
  if (!topBand) {
    stops.push('rgba(0, 0, 0, 1) 0px');
  } else {
    const hold = Math.min(FADE_HOLD, topBand.depth * 0.35);
    const span = Math.max(1, topBand.depth - hold);
    TOP_CURVE.forEach(([t, a]) => {
      stops.push('rgba(0, 0, 0, ' + a.toFixed(3) + ') ' + Math.round(topBand.from + hold + span * t) + 'px');
    });
  }
  if (bottomBand) {
    const span = Math.max(1, bottomBand.depth);
    BOTTOM_CURVE.forEach(([t, a]) => {
      stops.push('rgba(0, 0, 0, ' + a.toFixed(3) + ') ' + Math.round(bottomBand.to - span + span * t) + 'px');
    });
  }
  return 'linear-gradient(to bottom, ' + stops.join(', ') + ')';
}

/** 收集卡片级元素（深度 1~2 层，尺寸像卡片），带缓存 */
function collectItems(page) {
  const now = Date.now();
  if (itemCache.page === page && now - itemCache.stamp < 800) return itemCache.items;
  const items = [];
  const push = (el) => {
    if (!el || items.length >= ITEM_LIMIT) return;
    // 液态玻璃的 SDF 折射层自带 inline filter，不能被当成卡片糊掉
    if (el.classList && (el.classList.contains('liquid-edge-canvas') || el.tagName === 'CANVAS')) return;
    const rect = el.getBoundingClientRect();
    if (rect.height < 24 || rect.height > ITEM_MAX_HEIGHT) return;
    if (rect.width < 40) return;
    const style = getComputedStyle(el);
    if (style.position === 'fixed' || style.display === 'none') return;
    items.push(el);
  };
  Array.from(page.children).forEach((block) => {
    if (block.classList.contains('page-header') || block.classList.contains('modal')) return;
    Array.from(block.children).forEach((child) => {
      push(child);
      if (child.children.length && child.children.length <= 120) {
        Array.from(child.children).forEach(push);
      }
    });
  });
  itemCache = { page, stamp: now, items };
  return items;
}

function update() {
  frame = 0;
  if (!active) return;
  const page = document.querySelector('.page.active');
  if (!page) return;

  // 页面不需要滚动：顶/底就是内容真正的边界，两侧都没有「被挡住的内容」，
  // 渐隐只会把首行和末行吃掉，这里直接不渐隐（Rust 版这类单屏页面）。
  const scrollRange = page.scrollHeight - page.clientHeight;
  if (scrollRange <= 1) {
    resetAll();
    return;
  }

  // 渐隐深度跟着「还没滚到的距离」收放：滚到底时底部渐隐带收成 0，
  // 最后一行（保存设置 / 重置默认 等）完整可见；贴顶时顶部同理。
  const topDepth = Math.min(FADE_END, Math.max(0, page.scrollTop));
  const bottomDepth = Math.min(FADE_BOTTOM, Math.max(0, scrollRange - page.scrollTop));

  const pageRect = page.getBoundingClientRect();
  const pageTop = pageRect.top;
  const pageBottom = pageRect.bottom;

  // 1) 正文块渐隐（只做透明，不做模糊）
  Array.from(page.children).forEach((child) => {
    const style = getComputedStyle(child);
    if (
      child.classList.contains('page-header') ||
      child.classList.contains('modal') ||
      style.position === 'sticky' ||
      style.position === 'fixed'
    ) {
      clearMask(child);
      return;
    }
    // 列表页要保留 backdrop-filter 模糊，套一层 mask 会让它失效，所以整块不参与
    if (child.querySelector && child.querySelector('.mod-item, .modmgr-item, .mod-featured-card, .md-sidebar-section')) {
      clearMask(child);
      return;
    }
    if (child.querySelector && child.querySelector('.modal, .modal-content, [role="dialog"]')) {
      clearMask(child);
      return;
    }
    const rect = child.getBoundingClientRect();
    if (rect.height < 1) {
      clearMask(child);
      return;
    }
    // 可视区上下边沿在元素内的位置；元素完全在可视区内 / 完全在可视区外都不需要渐隐
    const topFrom = pageTop - rect.top;
    const bottomTo = pageBottom - rect.top;
    const topFade = topDepth > 0.5 && topFrom > 0.5 && topFrom < rect.height;
    const bottomFade = bottomDepth > 0.5 && bottomTo > 0 && bottomTo < rect.height;
    if (!topFade && !bottomFade) {
      clearMask(child);
      return;
    }
    const topBand = topFade ? { from: topFrom, depth: Math.min(topDepth, rect.height - topFrom) } : null;
    const bottomBand = bottomFade ? { to: bottomTo, depth: Math.min(bottomDepth, bottomTo) } : null;
    applyTo(child, bodyMask(topBand, bottomBand), 0);
  });

  // 2) 卡片虚化：只有压在边缘带里的卡片会被糊
  collectItems(page).forEach((item) => {
    const rect = item.getBoundingClientRect();
    let depth = 0;
    // 只有卡片真的越过页面顶边才开始暗化，避免刚进来时整屏卡片一起变暗
    // 按「被挡住的比例」加速：越靠近卡片自己那侧边缘耗得越快
    const h = Math.max(1, rect.height);
    const hiddenTop = Math.min(1, Math.max(0, (pageTop - rect.top) / h));
    depth = Math.max(depth, hiddenTop * hiddenTop);
    const hiddenBottom = Math.min(1, Math.max(0, (rect.bottom - (pageBottom - bottomDepth)) / h));
    depth = Math.max(depth, hiddenBottom * hiddenBottom);
    depth = Math.min(1, Math.max(0, depth));
    // 卡片虚化当前关闭（仅保留深度计算，后续恢复时再接 filter）
    const _blur = depth * MAX_BLUR;
    const value = '';
    if (item.style.filter !== value) item.style.filter = value;
  });
}

function schedule() {
  if (!active || frame || !canRaf()) return;
  frame = requestAnimationFrame(update);
}

function resetAll() {
  touched.forEach((element) => {
    element.style.webkitMaskImage = '';
    element.style.maskImage = '';
    element.style.filter = '';
  });
  touched.clear();
  itemCache = { page: null, stamp: 0, items: [] };
}

function onScroll(event) {
  const target = event.target;
  if (!target || target.nodeType !== 1) return;
  if (target.classList && target.classList.contains('page')) {
    itemCache.stamp = 0; // 滚动后重新收集卡片
    schedule();
  }
}

/// 页面切换 / 入场动画结束时重算一次：动画期间元素带着 translateY，
/// 那段位移会被算进 mask，动画结束后必须重算，否则首屏会留下一条假的渐隐。
function onMotionEnd(event) {
  const target = event.target;
  if (target && target.nodeType === 1) schedule();
}

/// 启动 / 停止页面正文边缘渐隐与内容虚化
function initGlassPageFade(enabled) {
  if (!enabled) {
    active = false;
    if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    frame = 0;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    document.removeEventListener('scroll', onScroll, true);
    document.removeEventListener('animationend', onMotionEnd, true);
    document.removeEventListener('transitionend', onMotionEnd, true);
    window.removeEventListener('resize', schedule);
    resetAll();
    return;
  }
  if (active) return;
  active = true;
  document.addEventListener('scroll', onScroll, true);
  document.addEventListener('animationend', onMotionEnd, true);
  document.addEventListener('transitionend', onMotionEnd, true);
  window.addEventListener('resize', schedule);
  if (observer) observer.disconnect();
  observer = new MutationObserver(() => {
    itemCache.stamp = 0;
    schedule();
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  schedule();
  setTimeout(schedule, 300);
  setTimeout(schedule, 1200);
}

export { initGlassPageFade };
