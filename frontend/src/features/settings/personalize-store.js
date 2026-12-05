import { bridge as bridge } from '../../core/tauri-bridge.js';
import { applyThemeByName as applyThemeByName } from '../launch/launch-settings.js';
import { showToast as showToast, showConfirmDialog as showConfirmDialog } from '../misc/ui-components.js';
import { clearCustomThemeVars as clearCustomThemeVars, syncCustomThemeColorUI as syncCustomThemeColorUI } from './custom-theme.js';
import { getPersonalizeState, applyWallpaperByName, applyLiquidGlassEffectValue, applyGlassBlurValue, applyLiquidGlassOpacityValue, applyMinimalNavValue, applyPageFadeValue, applyHideNavLabelsValue, applyAutoCollapseNavValue, applyNavWidthValue, applyRememberWindowSizeValue, applyStartFullscreenValue } from './personalize-apply.js';
import { _updateCustomImagePreview } from './personalize-wallpaper.js';
import { applyFontInk as applyFontInk, MODES as FONT_INK_MODES, DEFAULT_MODE as FONT_INK_DEFAULT, STORE_KEY as FONT_INK_KEY } from './font-ink.js';

async function loadWallpaperSubState() {
  const st = getPersonalizeState();
  if (!st) return;
  try {
    const [opacity, blur, fit, panoTheme, panoSpeed, panoFollow, customImage, customVideo] = await Promise.all([
      bridge?.store?.get('versepc_wallpaper_opacity'),
      bridge?.store?.get('versepc_wallpaper_blur'),
      bridge?.store?.get('versepc_wallpaper_fit'),
      bridge?.store?.get('versepc_panorama_theme'),
      bridge?.store?.get('versepc_panorama_speed'),
      bridge?.store?.get('versepc_panorama_mouse_follow'),
      bridge?.store?.get('versepc_custom_image'),
      bridge?.store?.get('versepc_custom_video'),
    ]);
    if (opacity != null) st.opacity = Number(opacity);
    if (blur != null) st.blur = Number(blur);
    if (fit) st.fit = fit;
    if (panoTheme) st.panoramaTheme = panoTheme;
    if (panoSpeed != null) st.panoramaSpeed = Number(panoSpeed);
    if (panoFollow === true) st.panoramaFollow = true;
    const customPath = customImage || customVideo || '';
    if (customPath) st.customFileName = customPath.split(/[\\/]/).pop();
  } catch (e) {
    console.warn('[Settings] Load wallpaper sub state error:', e);
  }
}

async function loadPersonalizeStateIntoStore() {
  const st = getPersonalizeState();
  if (!st) return;

  let legacy = null;
  try {
    const saved = await bridge?.store?.get('versepc_personalize_settings');
    if (saved) legacy = JSON.parse(saved);
  } catch (e) { /* 忽略旧数据解析错误 */ }

  const [savedTheme, savedWallpaper, glassBlurSaved, glassBlurPctSaved, liquidGlassSaved, liquidGlassOpacitySaved, customColor, customLight, weWallpaperSaved, navMinimalSaved, navHideLabelsSaved, navAutoCollapseSaved, navWidthSaved, rememberWindowSizeSaved, startFullscreenSaved, pageFadeSaved] = await Promise.all([
    bridge?.store?.get('versepc_theme'),
    bridge?.store?.get('versepc_wallpaper'),
    bridge?.store?.get('versepc_glass_blur'),
    bridge?.store?.get('versepc_glass_blur_pct'),
    bridge?.store?.get('versepc_liquid_glass'),
    bridge?.store?.get('versepc_liquid_glass_opacity'),
    bridge?.store?.get('versepc_custom_theme_color'),
    bridge?.store?.get('versepc_custom_theme_light'),
    bridge?.store?.get('versepc_we_wallpaper'),
    bridge?.store?.get('versepc_nav_minimal'),
    bridge?.store?.get('versepc_nav_hide_labels'),
    bridge?.store?.get('versepc_nav_auto_collapse'),
    bridge?.store?.get('versepc_nav_width'),
    bridge?.store?.get('versepc_window_remember_size'),
    bridge?.store?.get('versepc_window_start_fullscreen'),
    bridge?.store?.get('versepc_page_fade'),
  ]);

  // ── 主题：单项键优先，其次旧复合键，最后默认浅色 ──
  let themeName = savedTheme || (legacy && legacy.theme) || null;
  if (themeName) {
    const legacyThemes = ['blue', 'purple', 'green', 'orange', 'red', 'pink', 'teal', 'cyan', 'amber'];
    if (legacyThemes.includes(themeName)) themeName = 'light';
  }
  st.theme = themeName || 'light';

  // ── 壁纸：单项键优先，其次旧复合键，最后无背景 ──
  let wpName = savedWallpaper || (legacy && legacy.wallpaper) || 'none';
  if (wpName === 'starry') wpName = 'panorama';
  st.wallpaper = wpName;

  // ── 液态玻璃：单项键优先，其次旧复合键 ──
  st.liquidGlass = liquidGlassSaved !== null && liquidGlassSaved !== undefined
    ? (liquidGlassSaved === '1' || liquidGlassSaved === true)
    : (legacy && legacy.liquidGlass !== undefined ? !!legacy.liquidGlass : false);

  // ── 毛玻璃背景虚化：0-100%，默认 30%；兼容旧版 0-40px 键 ──
  const savedGlassBlurPct = parseInt(glassBlurPctSaved, 10);
  const savedGlassBlurPx = parseInt(glassBlurSaved, 10);
  st.glassBlur = Number.isFinite(savedGlassBlurPct)
    ? Math.max(0, Math.min(100, savedGlassBlurPct))
    : (Number.isFinite(savedGlassBlurPx)
      ? Math.max(0, Math.min(100, Math.round(savedGlassBlurPx / 40 * 100)))
      : 30);

  // ── 液态玻璃透明度：默认 50%，范围 0-100 ──
  const savedLiquidGlassOpacity = parseInt(liquidGlassOpacitySaved, 10);
  st.liquidGlassOpacity = Number.isFinite(savedLiquidGlassOpacity)
    ? Math.max(0, Math.min(100, savedLiquidGlassOpacity))
    : 50;

  // ── 简约导航栏：默认关闭（使用经典侧栏） ──
  st.minimalNav = navMinimalSaved !== null && navMinimalSaved !== undefined
    ? (navMinimalSaved === '1' || navMinimalSaved === true)
    : false;

  // ── 导航栏钮名称隐藏：默认关闭（简约模式下显示按钮名称） ──
  st.hideNavLabels = navHideLabelsSaved !== null && navHideLabelsSaved !== undefined
    ? (navHideLabelsSaved === '1' || navHideLabelsSaved === true)
    : false;

  // ── 导航栏单点自动收回：默认关闭（点击后保持展开） ──
  st.autoCollapseNav = navAutoCollapseSaved !== null && navAutoCollapseSaved !== undefined
    ? (navAutoCollapseSaved === '1' || navAutoCollapseSaved === true)
    : false;

  // ── 默认导航栏宽度：默认 80px ──
  const savedNavWidth = parseInt(navWidthSaved, 10);
  st.navWidth = Number.isFinite(savedNavWidth)
    ? Math.max(64, Math.min(160, savedNavWidth))
    : 80;

  // ── 窗口大小记忆：单项键优先，默认开启（保留 1.7.2 已有的自动记忆行为） ──
  st.rememberWindowSize = rememberWindowSizeSaved !== null && rememberWindowSizeSaved !== undefined
    ? (rememberWindowSizeSaved === '1' || rememberWindowSizeSaved === true)
    : true;

  // ── 启动时全屏：单项键优先，默认关闭 ──
  st.startFullscreen = startFullscreenSaved !== null && startFullscreenSaved !== undefined
    ? (startFullscreenSaved === '1' || startFullscreenSaved === true)
    : false;

  // ── 页面贴边渐隐：默认开启 ──
  st.pageFade = pageFadeSaved !== null && pageFadeSaved !== undefined
    ? (pageFadeSaved === '1' || pageFadeSaved === true)
    : true;

  // ── 文字配色：浅色 / 深色 ──
  // 只有用户主动选过（choice 键存在）才沿用存档，否则用默认配色
  const [savedFontInk, savedFontInkChoice] = await Promise.all([
    bridge?.store?.get(FONT_INK_KEY),
    bridge?.store?.get('versepc_font_ink_choice'),
  ]);
  st.fontInk = FONT_INK_MODES.includes(savedFontInkChoice)
    ? savedFontInkChoice
    : (FONT_INK_MODES.includes(savedFontInk) && savedFontInkChoice ? savedFontInk : FONT_INK_DEFAULT);
  applyFontInk(st.fontInk);

  if (customColor) st.customColor = customColor;
  if (customLight !== null && customLight !== undefined) {
    st.customLight = customLight === true || customLight === 'true' || customLight === '1';
  }

  // ── Wallpaper Engine 所选壁纸 ──
  st.weWallpaper = null;
  if (weWallpaperSaved) {
    try {
      st.weWallpaper = JSON.parse(weWallpaperSaved);
    } catch (e) { /* 忽略解析错误 */ }
  }

  await loadWallpaperSubState();
}

async function savePersonalizeSettings() {
  const st = getPersonalizeState();
  const settings = st
    ? {
        theme: st.theme,
        wallpaper: st.wallpaper,
        glassBlur: st.glassBlur,
        liquidGlass: st.liquidGlass,
        liquidGlassOpacity: st.liquidGlassOpacity,
        minimalNav: st.minimalNav,
        hideNavLabels: st.hideNavLabels,
        autoCollapseNav: st.autoCollapseNav,
        navWidth: st.navWidth,
        // 兼容旧字段（旧版本读取这两个字段）
        sidebarLabels: !st.hideNavLabels,
        sidebarPin: !st.autoCollapseNav,
        rememberWindowSize: st.rememberWindowSize,
        startFullscreen: st.startFullscreen,
        pageFade: st.pageFade
      }
    : {
        theme: document.querySelector('.theme-option.active')?.dataset.theme || 'light',
        wallpaper: document.querySelector('.wallpaper-option.active')?.dataset.wallpaper || 'none',
        glassBlur: Number(document.getElementById('setting-glass-blur')?.value ?? 30),
        liquidGlass: document.getElementById('setting-liquid-glass')?.checked ?? false,
        liquidGlassOpacity: Number(document.getElementById('setting-liquid-glass-opacity')?.value ?? 50),
        minimalNav: document.getElementById('setting-minimal-nav')?.checked ?? false,
        hideNavLabels: document.getElementById('setting-nav-hide-labels')?.checked ?? false,
        autoCollapseNav: document.getElementById('setting-nav-auto-collapse')?.checked ?? false,
        navWidth: document.getElementById('setting-nav-width')?.value ?? 80,
        sidebarLabels: !(document.getElementById('setting-nav-hide-labels')?.checked ?? false),
        sidebarPin: !(document.getElementById('setting-nav-auto-collapse')?.checked ?? false),
        rememberWindowSize: document.getElementById('setting-window-remember-size')?.checked ?? true,
        startFullscreen: document.getElementById('setting-window-start-fullscreen')?.checked ?? false,
        pageFade: document.getElementById('setting-page-fade')?.checked ?? true
      };

  try {
    await bridge.store.set('versepc_personalize_settings', JSON.stringify(settings));
    // 同步写入单项键，保证"保存设置"与实时修改的单项键一致，重启后以单项键为准
    await bridge.store.set('versepc_theme', settings.theme);
    await bridge.store.set('versepc_wallpaper', settings.wallpaper);
    await bridge.store.set('versepc_glass_blur', Math.round((Number(settings.glassBlur) || 0) * 0.4));
    await bridge.store.set('versepc_glass_blur_pct', Number(settings.glassBlur) || 0);
    await bridge.store.set('versepc_liquid_glass', settings.liquidGlass ? '1' : '0');
    await bridge.store.set('versepc_liquid_glass_opacity', Number(settings.liquidGlassOpacity) || 0);
    await bridge.store.set('versepc_nav_minimal', settings.minimalNav ? '1' : '0');
    await bridge.store.set('versepc_nav_hide_labels', settings.hideNavLabels ? '1' : '0');
    await bridge.store.set('versepc_nav_auto_collapse', settings.autoCollapseNav ? '1' : '0');
    await bridge.store.set('versepc_nav_width', Number(settings.navWidth) || 80);
    await bridge.store.set('versepc_window_remember_size', settings.rememberWindowSize ? '1' : '0');
    await bridge.store.set('versepc_window_start_fullscreen', settings.startFullscreen ? '1' : '0');
    await bridge.store.set('versepc_page_fade', settings.pageFade === false ? '0' : '1');
    await bridge.store.set(FONT_INK_KEY, st ? st.fontInk : FONT_INK_DEFAULT);
    showToast('个性化设置已保存', 'success');
  } catch (e) {
    showToast('保存失败: ' + e.message, 'error');
  }
}

async function resetPersonalizeSettings() {
  const confirmed = await showConfirmDialog('重置设置', '确定要重置个性化设置为默认值吗?', '重置', '取消');
  if (!confirmed) return;

  const st = getPersonalizeState();
  if (st) {
    st.theme = 'light';
    st.wallpaper = 'none';
    st.glassBlur = 30;
    st.liquidGlass = false;
    st.liquidGlassOpacity = 50;
    st.minimalNav = false;
    st.hideNavLabels = false;
    st.autoCollapseNav = false;
    st.navWidth = 80;
    st.rememberWindowSize = true;
    st.startFullscreen = false;
    st.pageFade = true;
    st.customColor = '#4c8dff';
    st.customLight = false;
    st.customColorGroupVisible = false;
    st.opacity = 100;
    st.blur = 0;
    st.fit = 'cover';
    st.panoramaTheme = 'overworld';
    st.panoramaSpeed = 5;
    st.panoramaFollow = false;
    st.customFileName = '未选择';
  }

  await applyThemeByName('light');
  await applyWallpaperByName('none');
  applyGlassBlurValue(30);
  applyLiquidGlassEffectValue(false);
  applyLiquidGlassOpacityValue(50);
  applyMinimalNavValue(false);
  applyHideNavLabelsValue(false);
  applyAutoCollapseNavValue(false);
  applyNavWidthValue(80);
  applyRememberWindowSizeValue(true);
  applyStartFullscreenValue(false);
  applyPageFadeValue(true);

  if (typeof clearCustomThemeVars === 'function') clearCustomThemeVars();
  if (typeof syncCustomThemeColorUI === 'function') syncCustomThemeColorUI('#4c8dff');

  try {
    await bridge.store.set('versepc_personalize_settings', JSON.stringify({
      theme: 'light',
      wallpaper: 'none',
      glassBlur: 30,
      liquidGlass: false,
      liquidGlassOpacity: 50,
      minimalNav: false,
      hideNavLabels: false,
      autoCollapseNav: false,
      navWidth: 80,
      sidebarLabels: false,
      sidebarPin: false,
      rememberWindowSize: true,
      startFullscreen: false,
      pageFade: true
    }));
    await bridge.store.set('versepc_theme', 'light');
    await bridge.store.set('versepc_wallpaper', 'none');
    await bridge.store.delete('versepc_solid_color');
    await bridge.store.delete('versepc_custom_theme_color');
    await bridge.store.delete('versepc_custom_theme_light');
    await bridge.store.set('versepc_wallpaper_opacity', 100);
    await bridge.store.set('versepc_wallpaper_blur', 0);
    await bridge.store.set('versepc_wallpaper_fit', 'cover');
    await bridge.store.delete('versepc_custom_image');
    await bridge.store.delete('versepc_custom_video');
    await bridge.store.set('versepc_panorama_theme', 'overworld');
    await bridge.store.set('versepc_glass_blur', 12);
    await bridge.store.set('versepc_glass_blur_pct', 30);
    await bridge.store.set('versepc_liquid_glass', '0');
    await bridge.store.set('versepc_liquid_glass_opacity', 50);
    await bridge.store.set('versepc_nav_minimal', '0');
    await bridge.store.set('versepc_nav_hide_labels', '0');
    await bridge.store.set('versepc_nav_auto_collapse', '0');
    await bridge.store.set('versepc_nav_width', 80);
    await bridge.store.set('versepc_window_remember_size', '1');
    await bridge.store.set('versepc_window_start_fullscreen', '0');
    await bridge.store.set('versepc_page_fade', '1');
    await bridge.store.delete('versepc_window_state');
    _updateCustomImagePreview(null);
    const nameEl = document.getElementById('custom-wallpaper-file-name');
    if (nameEl) nameEl.textContent = '未选择';
  } catch (e) {
    console.error('[Settings] Reset personalize settings save error:', e);
  }

  showToast('个性化设置已重置', 'success');
}

async function loadPersonalizeSettings() {
  await loadPersonalizeStateIntoStore();
  const st = getPersonalizeState();
  if (!st) return;

  // 应用效果（引擎/根节点属性/持久化由核心函数负责）
  await applyThemeByName(st.theme);
  await applyWallpaperByName(st.wallpaper);
  applyGlassBlurValue(st.glassBlur);
  applyLiquidGlassEffectValue(st.liquidGlass);
  applyLiquidGlassOpacityValue(st.liquidGlassOpacity);
  applyMinimalNavValue(st.minimalNav);
  applyHideNavLabelsValue(st.hideNavLabels);
  applyAutoCollapseNavValue(st.autoCollapseNav);
  applyNavWidthValue(st.navWidth);
  applyPageFadeValue(st.pageFade);
}

export { loadWallpaperSubState, loadPersonalizeStateIntoStore, savePersonalizeSettings, resetPersonalizeSettings, loadPersonalizeSettings };
