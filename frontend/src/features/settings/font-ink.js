// font-ink.js — 浅色/深色 两种文字配色
//
// 浅色：文字在黑/深灰底板上用白色 + 浅灰（透明玻璃压深色壁纸的场景）
// 深色：恢复主题原本的黑色 + 深灰
// 通过 <html data-glass-ink="light|dark"> 切换，样式全部走 CSS 变量。

const STORE_KEY = 'versepc_font_ink_v2';
const MODES = ['light', 'dark'];
const DEFAULT_MODE = 'dark';

function applyFontInk(mode) {
  const value = MODES.includes(mode) ? mode : DEFAULT_MODE;
  document.documentElement.setAttribute('data-glass-ink', value);
  // 通知界面同步选中态（页面与 store 可能是不同模块实例）
  document.dispatchEvent(new CustomEvent('versepc-font-ink', { detail: value }));
  return value;
}

export { applyFontInk, MODES, DEFAULT_MODE, STORE_KEY };
