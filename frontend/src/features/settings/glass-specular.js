// glass-specular.js — 液态玻璃的交互式圆形高光
//
// iOS 26 的 Liquid Glass 会随指针位置产生镜面反射。这里用事件委托把指针位置
// 写入最近玻璃表面的 CSS 变量，由背景的 radial-gradient(circle …) 形成圆形 glare。

const GLASS_SELECTOR = [
  '.sidebar',
  '.sidebar-hover-zone',
  '.sidebar-toggle-fab',
  '.title-bar',
  '.card',
  '.stat-card',
  '.home-hero',
  '.modal-content',
  '.toast',
  '.floating-window-controls',
].join(', ');

let initialized = false;

function glareTarget(element) {
  // 经典导航收起时指针落在 hover 感应区，光晕仍应作用在侧栏上
  if (element.classList.contains('sidebar-hover-zone')) {
    return document.querySelector('.sidebar');
  }
  return element;
}

function resetGlare(element) {
  const target = glareTarget(element);
  if (!target) return;
  target.style.setProperty('--glass-glare', '0');
  target.style.removeProperty('--glass-x');
  target.style.removeProperty('--glass-y');
}

function updateGlare(element, event) {
  const target = glareTarget(element);
  if (!target) return;
  const rect = target.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = ((event.clientX - rect.left) / rect.width) * 100;
  const y = ((event.clientY - rect.top) / rect.height) * 100;
  // ���ΰ뾶�沣���ߴ����ţ�С���С��Ĺ��Σ��������Ĺ���
  const size = Math.max(48, Math.min(240, Math.min(rect.width, rect.height) * 0.8));
  target.style.setProperty('--glass-glare-size', size.toFixed(0) + 'px');
  target.style.setProperty('--glass-glare', '1');
  target.style.setProperty('--glass-x', Math.max(0, Math.min(100, x)).toFixed(1) + '%');
  target.style.setProperty('--glass-y', Math.max(0, Math.min(100, y)).toFixed(1) + '%');
}

/// 全局只需初始化一次；卡片/弹窗动态出现也能被事件委托覆盖。
function initGlassSpecular() {
  if (initialized) return;
  initialized = true;

  document.addEventListener('pointermove', (event) => {
    if (!document.documentElement.hasAttribute('data-liquid-glass')) return;
    if (!(event.target instanceof Element)) return;
    const element = event.target.closest(GLASS_SELECTOR);
    if (element) updateGlare(element, event);
  }, { passive: true });

  document.addEventListener('pointerout', (event) => {
    if (!(event.target instanceof Element)) return;
    const element = event.target.closest(GLASS_SELECTOR);
    if (!element) return;
    const next = event.relatedTarget;
    const target = glareTarget(element);
    if (next instanceof Node && target && target.contains(next)) return;
    resetGlare(element);
  }, { passive: true });
}

export { initGlassSpecular };
