/* fancy-launch-ui.js — 默认模式下的启动流程指示
 * 等价迁移 LabyMod Launcher 的启动按钮交互：启动时不用全屏遮罩，
 * 进度直接填充在启动按钮里（--launch-progress 驱动 ::before 宽度），
 * 主标题切到「正在启动」，副标题显示当前阶段与百分比。
 */

const BTN_ID = 'pvp-launch-btn';
const TITLE_ID = 'pvp-launch-title';
const SUB_ID = 'pvp-launch-sub';

let baseTitle = '';
let baseSub = '';
let lastPct = 0;
let lastStep = '';

function btn() {
  try { return document.getElementById(BTN_ID); } catch (e) { return null; }
}

function titleEl() {
  try { return document.getElementById(TITLE_ID); } catch (e) { return null; }
}

function subEl() {
  try { return document.getElementById(SUB_ID); } catch (e) { return null; }
}

/** 当前是否处于默认模式主页 */
export function isFancyHome() {
  try { return document.body.classList.contains('home-fancy-active'); } catch (e) { return false; }
}

function render() {
  const b = btn();
  const t = titleEl();
  const s = subEl();
  const pct = Math.max(0, Math.min(100, Math.round(lastPct)));
  if (b) b.style.setProperty('--launch-progress', String(pct));
  if (t) t.textContent = '正在启动';
  if (s) s.textContent = (lastStep ? lastStep + ' ' : '') + pct + '%';
}

/** 启动开始：记录原始文案，切到启动中状态 */
export function fancyLaunchStart() {
  const b = btn();
  const t = titleEl();
  const s = subEl();
  baseTitle = t ? t.textContent : '';
  baseSub = s ? s.textContent : '';
  lastPct = 0;
  lastStep = '准备启动';
  if (b) b.classList.add('is-launching');
  render();
}

/** 更新当前阶段文案（如「正在检测 Java 环境」） */
export function fancyLaunchStep(desc) {
  if (!desc) return;
  lastStep = String(desc).replace(/[.。…]+$/, '');
  render();
}

/** 更新进度百分比 */
export function fancyLaunchProgress(pct) {
  lastPct = Number(pct) || 0;
  render();
}

/** 启动失败：保留错误态几秒后复原 */
export function fancyLaunchFail() {
  const t = titleEl();
  const s = subEl();
  if (t) t.textContent = '启动失败';
  if (s) s.textContent = '详情见提示或日志';
  setTimeout(fancyLaunchFinish, 4000);
}

/** 启动结束/取消：恢复原始文案与进度 */
export function fancyLaunchFinish() {
  const b = btn();
  const t = titleEl();
  const s = subEl();
  lastPct = 0;
  lastStep = '';
  if (b) {
    b.classList.remove('is-launching');
    b.style.setProperty('--launch-progress', '0');
  }
  if (t && baseTitle) t.textContent = baseTitle;
  if (s && baseSub) s.textContent = baseSub;
}
