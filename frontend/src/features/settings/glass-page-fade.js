// glass-page-fade.js — 页面正文「贴边渐隐 + 内容虚化」
//
// 要求：内容接近页面顶/底时逐渐消失并虚化，但不影响背景（壁纸）。
// 做法：不铺任何覆盖层，只改正文自身：
//   1) 正文块的 mask 渐变 —— 越靠边越透明，内容真的消失、透出壁纸
//   2) 卡片级 filter: blur —— 只有真正压在边缘带里的卡片会被虚化（背景不动），
//      大容器本身永远不做 blur，避免整页糊掉
// 渐隐曲线加速：越靠近边缘变化越快。

const FADE_HOLD = 10; // 顶部完全透明区
const FADE_END = 56; // 顶部渐隐结束位置
const FADE_BOTTOM = 44; // 底部渐隐带
const MAX_BLUR = 0; // 卡片最大虚化 px
const ITEM_MAX_HEIGHT = 340; // 只把「卡片级」元素当作虚化对象
const ITEM_LIMIT = 220; // 单页最多处理的卡片数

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

/** 加速曲线：t=0 在边缘（透明），t=1 在外缘（不透明） */
function bodyMask(holdFrom, endAt, bottomFrom, bottomTo) {
  const stops = [];
  const span = Math.max(1, endAt - holdFrom);
  const curve = [[0, 0], [0.2, 0.04], [0.45, 0.2], [0.7, 0.49], [0.88, 0.77], [1, 1]];
  curve.forEach(([t, a]) => {
    stops.push('rgba(0, 0, 0, ' + a.toFixed(3) + ') ' + Math.round(holdFrom + span * t) + 'px');
  });
  if (bottomFrom !== null) {
    const bSpan = Math.max(1, bottomTo - bottomFrom);
    const bCurve = [[0, 1], [0.12, 0.77], [0.3, 0.49], [0.55, 0.2], [0.8, 0.04], [1, 0]];
    bCurve.forEach(([t, a]) => {
      stops.push('rgba(0, 0, 0, ' + a.toFixed(3) + ') ' + Math.round(bottomFrom + bSpan * t) + 'px');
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
    // Һ̬������ SDF ��������Ҳ�� inline filter�������ܱ����ɿ�Ƭ���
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
    // �б���Ҫ�� backdrop-filter ģ������������һ���� mask ��ʧЧ���������鲻����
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
    const start = pageTop - rect.top;
    const topFade = start > 0.5 && start < rect.height;
    const bottomEnd = pageBottom - rect.top;
    const bottomStart = bottomEnd - FADE_BOTTOM;
    const bottomFade = bottomEnd > 0 && bottomStart < rect.height && rect.height > FADE_END + FADE_BOTTOM;
    if (!topFade && !bottomFade) {
      clearMask(child);
      return;
    }
    const holdFrom = topFade ? start + FADE_HOLD : start;
    const endAt = topFade ? start + FADE_END : start + 1;
    applyTo(child, bodyMask(holdFrom, endAt, bottomFade ? bottomStart : null, bottomFade ? bottomEnd : 0), 0);
  });

  // 2) 卡片虚化：只有压在边缘带里的卡片会被糊
  collectItems(page).forEach((item) => {
    const rect = item.getBoundingClientRect();
    let depth = 0;
    // ֻ�п�Ƭ��Ĺ���ҳ�涥��֮��ſ�ʼ�黯����ֹʱ������Ƭ��������
    // �á�����ס�ı������жϣ���Ƭֻ�д���Ѿ�������Ե��ſ�ʼ�黯��
    // �ٰ��������߼��٣��������ſ�Ƭ��������Ե�ͺ���
    const h = Math.max(1, rect.height);
    const hiddenTop = Math.min(1, Math.max(0, (pageTop - rect.top) / h));
    depth = Math.max(depth, hiddenTop * hiddenTop);
    const hiddenBottom = Math.min(1, Math.max(0, (rect.bottom - (pageBottom - FADE_BOTTOM)) / h));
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
    window.removeEventListener('resize', schedule);
    resetAll();
    return;
  }
  if (active) return;
  active = true;
  document.addEventListener('scroll', onScroll, true);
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
