// @vitest-environment jsdom
// personalize-apply.test.js — 个性化设置的 DOM/存储副作用单元测试
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCommandCalls,
  installTauriMock,
  resetTauriMock,
} from '../../test-utils/tauri-mock.js';

let apply;

beforeEach(async () => {
  installTauriMock();
  vi.resetModules();
  apply = await import('./personalize-apply.js');
  document.body.className = '';
  document.body.removeAttribute('style');
  document.documentElement.removeAttribute('data-no-glass');
  document.documentElement.removeAttribute('data-liquid-glass');
  document.documentElement.style.removeProperty('--glass-blur');
  document.documentElement.style.removeProperty('--glass-blur-scale');
  document.documentElement.style.removeProperty('--liquid-blur');
  document.documentElement.style.removeProperty('--liquid-alpha');
});

afterEach(() => {
  resetTauriMock();
  delete window.__TAURI_INTERNALS__;
  vi.restoreAllMocks();
});

function lastStoreSet() {
  return getCommandCalls()
    .filter((call) => call.cmd === 'store_set')
    .pop();
}

describe('导航宽度', () => {
  it('夹取到 64-160 并写入 CSS 变量与存储', () => {
    apply.applyNavWidthValue(300);
    expect(apply.getPersonalizeState().navWidth).toBe(160);
    expect(document.body.style.getPropertyValue('--classic-sidebar-width')).toBe('160px');
    expect(lastStoreSet().args).toEqual({ key: 'versepc_nav_width', value: 160 });

    apply.applyNavWidthValue(10);
    expect(apply.getPersonalizeState().navWidth).toBe(64);
  });

  it('非法值回退 80', () => {
    apply.applyNavWidthValue('abc');
    expect(apply.getPersonalizeState().navWidth).toBe(80);
  });
});

describe('导航栏名称', () => {
  it('简约模式下切换 show-nav-labels 类', () => {
    document.body.classList.add('minimal-nav');
    apply.applyHideNavLabelsValue(true);
    expect(document.body.classList.contains('show-nav-labels')).toBe(false);
    expect(apply.getPersonalizeState().hideNavLabels).toBe(true);
    expect(lastStoreSet().args).toEqual({ key: 'versepc_nav_hide_labels', value: '1' });

    apply.applyHideNavLabelsValue(false);
    expect(document.body.classList.contains('show-nav-labels')).toBe(true);
  });

  it('经典侧栏不挂 show-nav-labels 类', () => {
    apply.applyHideNavLabelsValue(false);
    expect(document.body.classList.contains('show-nav-labels')).toBe(false);
  });
});

describe('玻璃与窗口选项', () => {
  it('液态玻璃关闭时回退纯色面板', () => {
    apply.applyLiquidGlassEffectValue(true);
    expect(document.documentElement.hasAttribute('data-liquid-glass')).toBe(true);
    expect(document.documentElement.hasAttribute('data-no-glass')).toBe(false);

    apply.applyLiquidGlassEffectValue(false);
    expect(document.documentElement.hasAttribute('data-liquid-glass')).toBe(false);
    expect(document.documentElement.hasAttribute('data-no-glass')).toBe(true);
  });

  it('毛玻璃背景虚化换算为 px 并夹取 0-100%', () => {
    apply.applyGlassBlurValue(50);
    expect(apply.getPersonalizeState().glassBlur).toBe(50);
    expect(document.documentElement.style.getPropertyValue('--glass-blur')).toBe('50px');
    expect(document.documentElement.style.getPropertyValue('--liquid-blur')).toBe('50px');
    expect(document.documentElement.style.getPropertyValue('--glass-blur-scale')).toBe('1.125');
    expect(lastStoreSet().args).toEqual({ key: 'versepc_glass_blur_pct', value: 50 });

    apply.applyGlassBlurValue(100);
    expect(apply.getPersonalizeState().glassBlur).toBe(100);
    expect(document.documentElement.style.getPropertyValue('--glass-blur')).toBe('100px');
    expect(document.documentElement.style.getPropertyValue('--glass-blur-scale')).toBe('1.25');

    apply.applyGlassBlurValue(-5);
    expect(apply.getPersonalizeState().glassBlur).toBe(0);
    expect(document.documentElement.style.getPropertyValue('--glass-blur')).toBe('0px');

    apply.applyGlassBlurValue('abc');
    expect(apply.getPersonalizeState().glassBlur).toBe(30);
    expect(document.documentElement.style.getPropertyValue('--glass-blur')).toBe('30px');
  });

  it('液态玻璃透明度换算为 alpha 并写入存储', () => {
    apply.applyLiquidGlassOpacityValue(50);
    expect(document.documentElement.style.getPropertyValue('--liquid-alpha')).toBe('0.5');
    expect(apply.getPersonalizeState().liquidGlassOpacity).toBe(50);
    expect(lastStoreSet().args).toEqual({ key: 'versepc_liquid_glass_opacity', value: 50 });

    apply.applyLiquidGlassOpacityValue(0);
    expect(document.documentElement.style.getPropertyValue('--liquid-alpha')).toBe('1');
    apply.applyLiquidGlassOpacityValue(100);
    expect(document.documentElement.style.getPropertyValue('--liquid-alpha')).toBe('0');
    apply.applyLiquidGlassOpacityValue(150);
    expect(apply.getPersonalizeState().liquidGlassOpacity).toBe(100);
  });

  it('窗口记忆关闭时清理旧尺寸', () => {
    apply.applyRememberWindowSizeValue(false);
    expect(apply.getPersonalizeState().rememberWindowSize).toBe(false);
    const commands = getCommandCalls();
    expect(commands.some((call) => call.cmd === 'store_delete' && call.args.key === 'versepc_window_state')).toBe(true);
  });

  it('启动全屏状态写入共享状态', () => {
    apply.applyStartFullscreenValue(true);
    expect(apply.getPersonalizeState().startFullscreen).toBe(true);
    expect(lastStoreSet().args).toEqual({ key: 'versepc_window_start_fullscreen', value: '1' });
  });

  it('页面贴边渐隐开关写入共享状态与存储', () => {
    apply.applyPageFadeValue(false);
    expect(apply.getPersonalizeState().pageFade).toBe(false);
    expect(lastStoreSet().args).toEqual({ key: 'versepc_page_fade', value: '0' });

    apply.applyPageFadeValue(true);
    expect(apply.getPersonalizeState().pageFade).toBe(true);
    expect(lastStoreSet().args).toEqual({ key: 'versepc_page_fade', value: '1' });
  });
});

describe('主题色变量', () => {
  it('深色与浅色主题写入不同 accent', () => {
    apply.applyThemeColors('dark');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#ffffff');
    apply.applyThemeColors('light');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#1a1a1a');
  });
});
