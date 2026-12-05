/* page-settings-personalize.js - 个性化设置页 Vue 组件（卡片组件化 + 数据驱动）
 * 结构：共享响应式状态 personalizeState（Vue.reactive），
 * 供 ThemeAppearanceCard / BackgroundCard / VisualEffectsCard 三个卡片子组件
 * 与壳组件 PageSettingsPersonalize 使用。
 */
import { bridge } from '../../core/tauri-bridge.js';
import { decodeFileBuffer } from '../../core/utils.js';

import { applyThemeByName } from '../../features/launch/launch-settings.js';
import { showToast, showConfirmDialog } from '../../features/misc/ui-components.js';
import { applyCustomThemeColor, setCustomThemeMode } from '../../features/settings/custom-theme.js';
import { applyFontInk, STORE_KEY as FONT_INK_KEY } from '../../features/settings/font-ink.js';
import { applyWallpaperByName, applyWeWallpaper, applyPanoramaThemeByName, applyWallpaperOpacityValue, applyWallpaperBlurValue, applyWallpaperFitValue, applyPanoramaSpeedValue, applyPanoramaFollowValue, applyGlassBlurValue, applyLiquidGlassEffectValue, applyLiquidGlassOpacityValue, applyMinimalNavValue, applyPageFadeValue, applyHideNavLabelsValue, applyAutoCollapseNavValue, applyNavWidthValue, applyRememberWindowSizeValue, applyStartFullscreenValue, pickCustomWallpaperFile, _applyCustomWallpaperFile, loadPersonalizeStateIntoStore, savePersonalizeSettings, resetPersonalizeSettings } from '../../features/settings/personalize.js';
import { showGlobalDownloadProgress, hideGlobalDownloadProgress } from '../../features/settings/wallpaper-engine.js';

import { personalizeState } from '../../features/settings/personalize-state.js';
import { isHomeLayoutFollowResize, setHomeLayoutFollowResize } from '../../features/home/home-widgets.js';
import VButton from '@/components/verse/VButton.vue';

const PageSettingsPersonalize = (function () {
  'use strict';

  // ============== 主题外观卡片 ==============

  const ThemeAppearanceCard = {
    name: 'ThemeAppearanceCard',
    computed: {
      state() { return personalizeState; }
    },
    mounted() {
      this._onInk = (e) => {
        const st = this.state;
        if (st && e && e.detail) st.fontInk = e.detail;
      };
      document.addEventListener('versepc-font-ink', this._onInk);
      const now = document.documentElement.getAttribute('data-glass-ink');
      if (now && this.state) this.state.fontInk = now;
    },
    beforeUnmount() {
      if (this._onInk) document.removeEventListener('versepc-font-ink', this._onInk);
    },
    methods: {
      pickTheme(theme) {
        if (typeof applyThemeByName === 'function') applyThemeByName(theme);
      },
      onColorInput(e) {
        if (typeof applyCustomThemeColor === 'function') applyCustomThemeColor(e.target.value);
      },
      pickPreset(color) {
        if (typeof applyCustomThemeColor === 'function') applyCustomThemeColor(color);
      },
      pickFontInk(mode) {
        const st = this.state;
        if (st) st.fontInk = mode;
        applyFontInk(mode);
        bridge?.store?.set(FONT_INK_KEY, mode).catch(() => {});
        bridge?.store?.set('versepc_font_ink_choice', mode).catch(() => {});
      },
      async onLightModeChange(checked) {
        const st = this.state;
        if (st) st.customLight = checked;
        if (typeof setCustomThemeMode === 'function') await setCustomThemeMode(checked);
        if (typeof applyCustomThemeColor === 'function') await applyCustomThemeColor(st ? st.customColor : '#4c8dff');
      }
    },
    template: `
          <div class="card">
            <h3>主题外观</h3>
            <div class="form-group">
              <label>主题颜色</label>
              <div class="theme-picker-grid">
                <div class="theme-option" :class="{active: state.theme === 'dark'}" data-theme="dark" @click="pickTheme('dark')">
                  <div class="theme-swatch">
                    <div class="theme-dot" style="background: #ffffff;"></div>
                    <div class="theme-dot" style="background: #d0d0d0;"></div>
                    <div class="theme-dot" style="background: #0a0a0a;"></div>
                  </div>
                  <span class="theme-name">黑色</span>
                </div>
                <div class="theme-option" :class="{active: state.theme === 'light'}" data-theme="light" @click="pickTheme('light')">
                  <div class="theme-swatch">
                    <div class="theme-dot" style="background: #1a1a1a;"></div>
                    <div class="theme-dot" style="background: #333333;"></div>
                    <div class="theme-dot" style="background: #ffffff;"></div>
                  </div>
                  <span class="theme-name">白色</span>
                </div>
                <div class="theme-option" :class="{active: state.theme === 'auto'}" data-theme="auto" @click="pickTheme('auto')">
                  <div class="theme-swatch">
                    <div class="theme-dot" style="background: #ffffff;"></div>
                    <div class="theme-dot" style="background: linear-gradient(135deg, #ffffff 50%, #14171d 50%);"></div>
                    <div class="theme-dot" style="background: #14171d;"></div>
                  </div>
                  <span class="theme-name">跟随系统</span>
                </div>
                <div class="theme-option" :class="{active: state.theme === 'custom'}" data-theme="custom" @click="pickTheme('custom')">
                  <div class="theme-swatch">
                    <div class="theme-dot" id="custom-theme-swatch-dot" :style="{background: state.customColor}"></div>
                    <div class="theme-dot" style="background: #14171d;"></div>
                    <div class="theme-dot" style="background: #2a2f3a;"></div>
                  </div>
                  <span class="theme-name">自定义</span>
                </div>
              </div>
            </div>
            <div class="form-group">
              <label>字体颜色</label>
              <div class="theme-picker-grid">
                <div class="theme-option" :class="{active: state.fontInk === 'light'}" data-font-ink="light" @click="pickFontInk('light')">
                  <div class="theme-swatch">
                    <div class="theme-dot" style="background: #ffffff;"></div>
                    <div class="theme-dot" style="background: #e8ebf2;"></div>
                    <div class="theme-dot" style="background: #b9bec8;"></div>
                  </div>
                  <span class="theme-name">浅色</span>
                </div>
                <div class="theme-option" :class="{active: state.fontInk === 'dark'}" data-font-ink="dark" @click="pickFontInk('dark')">
                  <div class="theme-swatch">
                    <div class="theme-dot" style="background: #1a1a1a;"></div>
                    <div class="theme-dot" style="background: #333333;"></div>
                    <div class="theme-dot" style="background: #5a5a5a;"></div>
                  </div>
                  <span class="theme-name">深色</span>
                </div>
              </div>
            </div>
            <div class="form-group" id="custom-theme-color-group" v-show="state.customColorGroupVisible">
              <label>自定义主题色 <span id="custom-theme-color-value" class="custom-theme-color-value">{{ state.customColor }}</span></label>
              <div class="custom-theme-color-row">
                <input type="color" id="custom-theme-color-input" :value="state.customColor" @input="onColorInput">
                <div class="custom-theme-presets">
                  <div class="custom-theme-preset" :class="{active: state.customColor === '#4c8dff'}" data-color="#4c8dff" style="background: #4c8dff;" @click="pickPreset('#4c8dff')" title="湛蓝"></div>
                  <div class="custom-theme-preset" :class="{active: state.customColor === '#3dd68c'}" data-color="#3dd68c" style="background: #3dd68c;" @click="pickPreset('#3dd68c')" title="翠绿"></div>
                  <div class="custom-theme-preset" :class="{active: state.customColor === '#a06cff'}" data-color="#a06cff" style="background: #a06cff;" @click="pickPreset('#a06cff')" title="幽紫"></div>
                  <div class="custom-theme-preset" :class="{active: state.customColor === '#ff8a3d'}" data-color="#ff8a3d" style="background: #ff8a3d;" @click="pickPreset('#ff8a3d')" title="暖橙"></div>
                  <div class="custom-theme-preset" :class="{active: state.customColor === '#ff6b9d'}" data-color="#ff6b9d" style="background: #ff6b9d;" @click="pickPreset('#ff6b9d')" title="樱粉"></div>
                  <div class="custom-theme-preset" :class="{active: state.customColor === '#3dc8d6'}" data-color="#3dc8d6" style="background: #3dc8d6;" @click="pickPreset('#3dc8d6')" title="青碧"></div>
                </div>
              </div>
              <label class="checkbox-label" style="margin-top:10px;">
                <input type="checkbox" id="custom-theme-light-mode" :checked="state.customLight" @change="onLightModeChange($event.target.checked)">
                <span>使用浅色背景</span>
              </label>
              <span class="form-hint">开启后自定义主题将使用白色基底，关闭则为深色基底</span>
            </div>
          </div>
  `
  };

  // ============== 背景卡片 ==============

  const BackgroundCard = {
    name: 'BackgroundCard',
    components: { VButton },
    data() {
      return {
        _previewCache: {},
        _previewLoading: {}
      };
    },
    computed: {
      state() { return personalizeState; },
      isCustomMode() {
        return this.state.wallpaper === 'customImage' || this.state.wallpaper === 'customVideo';
      },
      isVideoMode() {
        return this.state.wallpaper === 'customVideo';
      },
      isCustomOrAurora() {
        return this.isCustomMode || this.state.wallpaper === 'auroraVideo';
      },
      isWindows() {
        return !!(bridge && bridge.isWindows);
      }
    },
    methods: {
      pickWallpaper(mode) {
        const st = this.state;
        if (st) st.wallpaper = mode;
        if (typeof applyWallpaperByName === 'function') applyWallpaperByName(mode);
      },
      pickPanoramaTheme(theme) {
        if (typeof applyPanoramaThemeByName === 'function') applyPanoramaThemeByName(theme);
      },
      onPanoramaSpeedInput() {
        if (typeof applyPanoramaSpeedValue === 'function') applyPanoramaSpeedValue(this.state.panoramaSpeed);
      },
      onPanoramaFollowChange(enabled) {
        if (typeof applyPanoramaFollowValue === 'function') applyPanoramaFollowValue(enabled);
      },
      pickFile() {
        if (typeof pickCustomWallpaperFile === 'function') pickCustomWallpaperFile();
      },
      onOpacityInput() {
        if (typeof applyWallpaperOpacityValue === 'function') applyWallpaperOpacityValue(this.state.opacity);
      },
      onBlurInput() {
        if (typeof applyWallpaperBlurValue === 'function') applyWallpaperBlurValue(this.state.blur);
      },
      onFitChange(e) {
        const v = e.target.value;
        if (this.state) this.state.fit = v;
        if (typeof applyWallpaperFitValue === 'function') applyWallpaperFitValue(v);
      },
      onDragOver(e) {
        e.currentTarget.classList.add('drag-over');
      },
      onDragLeave(e) {
        e.currentTarget.classList.remove('drag-over');
      },
      onDrop(e) {
        e.currentTarget.classList.remove('drag-over');
        this.handleDropFile(e);
      },
      async handleDropFile(e) {
        const isVideo = this.state.wallpaper === 'customVideo';
        const file = e.dataTransfer.files && e.dataTransfer.files[0];
        if (!file) return;
        const filePath = (bridge && bridge.getDroppedFilePath) ? bridge.getDroppedFilePath(file) : '';
        if (!filePath) return;

        const validImageExts = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp'];
        const validVideoExts = ['.mp4', '.webm', '.mkv', '.avi'];
        const ext = '.' + file.name.split('.').pop().toLowerCase();

        if (isVideo && !validVideoExts.includes(ext)) {
          if (typeof showToast === 'function') showToast('请拖放视频文件', 'error');
          return;
        }
        if (!isVideo && !validImageExts.includes(ext)) {
          if (typeof showToast === 'function') showToast('请拖放图片文件', 'error');
          return;
        }

        if (typeof _applyCustomWallpaperFile === 'function') {
          await _applyCustomWallpaperFile(filePath, isVideo);
        }
      },
      // ── Wallpaper Engine 壁纸 ──
      pickWe() {
        const st = this.state;
        st.wePickerOpen = true;
        // 每次打开都重新扫描：期间可能切换过 Steam 账号或更新了创意工坊订阅，
        // 复用上次结果会把其他账号的壁纸继续显示出来。
        this.loadWe();
        this.checkRendererStatus();
      },
      async checkRendererStatus() {
        const st = this.state;
        try {
          const res = bridge && bridge.sceneRenderer
            ? await bridge.sceneRenderer.installed()
            : null;
          st.weRendererInstalled = !!(res && res.installed);
        } catch (e) {
          st.weRendererInstalled = false;
        }
      },
      async downloadRenderer() {
        const st = this.state;
        if (st.weRendererDownloading) return;
        const confirmed = typeof showConfirmDialog === 'function'
          ? await showConfirmDialog('下载场景渲染器', '场景壁纸需要额外的渲染组件（约 104MB）。是否现在下载并安装？', '下载', '取消')
          : true;
        if (!confirmed) return;
        st.weRendererDownloading = true;
        let unsub = null;
        if (bridge && bridge.sceneRenderer && bridge.sceneRenderer.onProgress) {
          unsub = bridge.sceneRenderer.onProgress((p) => {
            if (!p) return;
            if (p.stage === 'download' && typeof showGlobalDownloadProgress === 'function') {
              showGlobalDownloadProgress('正在下载场景渲染器组件', p.percent || 0);
            } else if (p.stage === 'extract' && typeof showGlobalDownloadProgress === 'function') {
              showGlobalDownloadProgress('正在解压场景渲染器组件', 99);
            }
          });
        }
        try {
          const res = bridge && bridge.sceneRenderer
            ? await bridge.sceneRenderer.download()
            : null;
          if (typeof hideGlobalDownloadProgress === 'function') hideGlobalDownloadProgress();
          if (res && res.ok) {
            st.weRendererInstalled = true;
            if (typeof showToast === 'function') showToast('场景渲染器安装完成', 'success');
          } else {
            if (typeof showToast === 'function') showToast('场景渲染器下载失败: ' + ((res && res.error) || '未知错误'), 'error');
          }
        } catch (e) {
          if (typeof hideGlobalDownloadProgress === 'function') hideGlobalDownloadProgress();
          if (typeof showToast === 'function') showToast('场景渲染器下载失败', 'error');
        } finally {
          st.weRendererDownloading = false;
          if (unsub) { try { unsub(); } catch (e) {} }
        }
      },
      async loadWe() {
        const st = this.state;
        st.weLoading = true;
        try {
          let result = null;
          if (bridge && bridge.invoke) {
            result = await bridge.invoke('wallpaper_engine_list');
          }
          st.weWallpapers = (result && result.wallpapers) || [];
        } catch (e) {
          console.error('[WallpaperEngine] 扫描壁纸失败:', e);
          st.weWallpapers = [];
        } finally {
          st.weLoading = false;
        }
      },
      applyWe(wp) {
        if (typeof applyWeWallpaper === 'function') applyWeWallpaper(wp);
        this.state.wePickerOpen = false;
      },
      typeLabel(t) {
        return ({ video: '视频', web: '网页', scene: '场景', application: '应用' })[t] || t || '未知';
      },
      previewUrl(wp) {
        if (!wp || !wp.previewPath) return '';
        if (this._previewCache[wp.id]) return this._previewCache[wp.id];
        if (this._previewLoading[wp.id]) return '';
        this._previewLoading[wp.id] = true;
        const self = this;
        Promise.resolve(bridge && bridge.readFileBuffer(wp.previewPath)).then((buffer) => {
          try {
            const u8 = typeof decodeFileBuffer === 'function'
              ? decodeFileBuffer(buffer)
              : (buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || []));
            if (!u8 || u8.byteLength === 0) return;
            const ext = String(wp.previewPath).toLowerCase().split('.').pop();
            const mimeMap = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
            const blob = new Blob([u8], { type: mimeMap[ext] || 'image/png' });
            self._previewCache[wp.id] = URL.createObjectURL(blob);
          } catch (e) {}
        }).catch(() => {});
        return '';
      }
    },
    template: `
          <div class="card">
            <h3>背景</h3>
            <div class="form-group">
              <label>选择背景风格</label>
              <div class="wallpaper-picker-grid wallpaper-picker-text-only">
                <div class="wallpaper-option" :class="{active: state.wallpaper === 'none'}" data-wallpaper="none" @click="pickWallpaper('none')">
                  <span class="wallpaper-name">无背景</span>
                </div>
                <div class="wallpaper-option" :class="{active: state.wallpaper === 'panorama'}" data-wallpaper="panorama" @click="pickWallpaper('panorama')">
                  <span class="wallpaper-name">MC全景</span>
                </div>
                <div class="wallpaper-option" :class="{active: state.wallpaper === 'customImage'}" data-wallpaper="customImage" @click="pickWallpaper('customImage')">
                  <span class="wallpaper-name">自定义图片</span>
                </div>
                <div class="wallpaper-option" :class="{active: state.wallpaper === 'customVideo'}" data-wallpaper="customVideo" @click="pickWallpaper('customVideo')">
                  <span class="wallpaper-name">自定义视频</span>
                </div>
                <div class="wallpaper-option" :class="{active: state.wallpaper === 'auroraVideo'}" data-wallpaper="auroraVideo" @click="pickWallpaper('auroraVideo')">
                  <span class="wallpaper-name">麦香</span>
                </div>
                <div v-if="isWindows" class="wallpaper-option" :class="{active: state.wallpaper === 'wallpaperEngine'}" data-wallpaper="wallpaperEngine" @click="pickWe">
                  <span class="wallpaper-name">Wallpaper Engine</span>
                </div>
                <span class="form-hint">除 无背景 选项，其他选项均会大量消耗性能与内存。开启后卡顿为正常现象</span>
              </div>
            </div>
            <div v-if="isWindows && state.wePickerOpen" class="we-wallpaper-picker" style="border:1px solid var(--border,#2a2f3a);border-radius:10px;padding:14px;margin-top:12px;background:var(--bg-card,#14171d);">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
                <span style="font-weight:600;">选择 Wallpaper Engine 壁纸</span>
                <VButton variant="secondary" size="sm" @click="state.wePickerOpen = false">关闭</VButton>
              </div>
              <div v-if="state.weLoading" style="padding:16px 0;text-align:center;color:var(--text-muted);font-size:13px;">正在扫描 Steam 创意工坊...</div>
              <div v-else-if="state.weWallpapers.length === 0" style="padding:16px 0;text-align:center;color:var(--text-muted);font-size:13px;">
                <p>未找到 Wallpaper Engine 壁纸。</p>
                <p style="font-size:12px;">请确认已通过 Steam 订阅壁纸（workshop/content/431960）后，点下方按钮重新扫描。</p>
                <VButton variant="secondary" size="sm" style="margin-top:10px;" @click="loadWe">重新扫描</VButton>
              </div>
              <div v-else style="max-height:320px;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px;">
                <div v-for="wp in state.weWallpapers" :key="wp.id" @click="applyWe(wp)" style="cursor:pointer;border-radius:8px;overflow:hidden;background:var(--bg-secondary,#1a1d24);position:relative;">
                  <div style="position:relative;width:100%;aspect-ratio:16/9;background:#0d0f13;display:flex;align-items:center;justify-content:center;">
                    <img v-if="previewUrl(wp)" :src="previewUrl(wp)" style="width:100%;height:100%;object-fit:cover;" alt="">
                    <span v-else style="color:var(--text-tertiary,#555a66);font-size:12px;">无预览</span>
                    <span style="position:absolute;top:4px;right:4px;font-size:11px;padding:1px 6px;border-radius:8px;background:rgba(0,0,0,0.65);color:#fff;">{{ typeLabel(wp.type) }}</span>
                  </div>
                  <div style="padding:6px 8px;">
                    <div style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">{{ wp.title }}</div>
                    <div v-if="wp.author" style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">{{ wp.author }}</div>
                  </div>
                </div>
              </div>
              <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border,#2a2f3a);display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--text-muted);">
                <span>场景壁纸渲染组件：
                  <span v-if="state.weRendererInstalled === null">检测中...</span>
                  <span v-else-if="state.weRendererInstalled" style="color:var(--success,#3dd68c);">已安装</span>
                  <span v-else>未安装（约 104MB）</span>
                </span>
                <VButton v-if="!state.weRendererInstalled && state.weRendererInstalled !== null" variant="accent" size="sm" :disabled="state.weRendererDownloading" @click="downloadRenderer">
                  {{ state.weRendererDownloading ? '下载中...' : '下载组件' }}
                </VButton>
              </div>
            </div>
            <div class="form-group" id="panorama-theme-group" v-show="state.wallpaper === 'panorama'">
              <label>全景主题</label>
              <div class="wallpaper-picker-grid wallpaper-picker-text-only">
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'overworld'}" data-theme="overworld" @click="pickPanoramaTheme('overworld')">
                  <span class="wallpaper-name">主世界</span>
                </div>
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'nether'}" data-theme="nether" @click="pickPanoramaTheme('nether')">
                  <span class="wallpaper-name">下界</span>
                </div>
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'wild'}" data-theme="wild" @click="pickPanoramaTheme('wild')">
                  <span class="wallpaper-name">荒野</span>
                </div>
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'end'}" data-theme="end" @click="pickPanoramaTheme('end')">
                  <span class="wallpaper-name">试炼</span>
                </div>
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'darkforest'}" data-theme="darkforest" @click="pickPanoramaTheme('darkforest')">
                  <span class="wallpaper-name">蜜蜂林地</span>
                </div>
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'desert'}" data-theme="desert" @click="pickPanoramaTheme('desert')">
                  <span class="wallpaper-name">地下洞穴</span>
                </div>
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'mountains'}" data-theme="mountains" @click="pickPanoramaTheme('mountains')">
                  <span class="wallpaper-name">山脉</span>
                </div>
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'cherry'}" data-theme="cherry" @click="pickPanoramaTheme('cherry')">
                  <span class="wallpaper-name">樱花</span>
                </div>
                <div class="panorama-theme-option" :class="{active: state.panoramaTheme === 'deep_dark'}" data-theme="deep_dark" @click="pickPanoramaTheme('deep_dark')">
                  <span class="wallpaper-name">苍白森林</span>
                </div>
              </div>
            </div>
            <div class="wallpaper-control-row" id="panoramaSpeedRow" v-show="state.wallpaper === 'panorama'">
              <label>转速</label>
              <input type="range" min="1" max="20" value="5" step="1" id="panoramaSpeedSlider" v-model.number="state.panoramaSpeed" @input="onPanoramaSpeedInput" style="flex:1;margin:0 12px;">
              <span id="panoramaSpeedLabel" style="min-width:20px;text-align:center;">{{ state.panoramaSpeed }}</span>
            </div>
            <div class="wallpaper-control-row" id="panoramaMouseFollowRow" v-show="state.wallpaper === 'panorama'">
              <label>跟随鼠标</label>
              <label class="switch" style="margin-left:12px;">
                <input type="checkbox" id="panoramaMouseFollowToggle" :checked="state.panoramaFollow" @change="onPanoramaFollowChange($event.target.checked)">
                <span class="slider"></span>
              </label>
            </div>
            <div class="form-group" id="custom-wallpaper-file-group" v-show="isCustomMode">
              <label id="custom-wallpaper-file-label">{{ isVideoMode ? '选择视频文件' : '选择图片文件' }}</label>
              <div class="custom-wallpaper-file-row">
                <VButton variant="secondary" size="sm" @click="pickFile">选择文件</VButton>
                <span id="custom-wallpaper-file-name" class="custom-wallpaper-file-name">{{ state.customFileName }}</span>
              </div>
              <div id="custom-wallpaper-drop-zone" class="custom-wallpaper-drop-zone" @dragover.prevent="onDragOver" @dragleave.prevent="onDragLeave" @drop.prevent="onDrop">
                {{ isVideoMode ? '拖放视频到此处' : '拖放图片到此处' }}
              </div>
            </div>
            <div class="form-group" id="wallpaper-opacity-group" v-show="isCustomMode">
              <label>不透明度 <span id="wallpaper-opacity-value">{{ state.opacity }}%</span></label>
              <input type="range" id="wallpaper-opacity-slider" min="0" max="100" value="100" class="wallpaper-slider" v-model.number="state.opacity" @input="onOpacityInput">
            </div>
            <div class="form-group" id="wallpaper-blur-group" v-show="isCustomMode">
              <label>背景模糊 <span id="wallpaper-blur-value">{{ state.blur }}px</span></label>
              <input type="range" id="wallpaper-blur-slider" min="0" max="40" value="0" class="wallpaper-slider" v-model.number="state.blur" @input="onBlurInput">
            </div>
            <div class="form-group" id="wallpaper-fit-group" v-show="isCustomOrAurora">
              <label>自适应方式</label>
              <select id="wallpaper-fit-select" class="custom-select" :value="state.fit" @change="onFitChange">
                <option value="smart">智能</option>
                <option value="center">居中</option>
                <option value="cover">适应</option>
                <option value="stretch">拉伸</option>
                <option value="tile">平铺</option>
                <option value="topLeft">左上</option>
                <option value="topRight">右上</option>
                <option value="bottomLeft">左下</option>
                <option value="bottomRight">右下</option>
              </select>
            </div>
          </div>
  `
  };

  // ============== 视觉效果卡片 ==============

  const VisualEffectsCard = {
    name: 'VisualEffectsCard',
    computed: {
      state() { return personalizeState; }
    },
    methods: {
      onGlassBlurInput(value) {
        if (typeof applyGlassBlurValue === 'function') applyGlassBlurValue(value);
      },
      onLiquidChange(enabled) {
        if (typeof applyLiquidGlassEffectValue === 'function') applyLiquidGlassEffectValue(enabled);
      },
      onLiquidGlassOpacityInput(value) {
        if (typeof applyLiquidGlassOpacityValue === 'function') applyLiquidGlassOpacityValue(value);
      },
      onMinimalNavChange(enabled) {
        if (typeof applyMinimalNavValue === 'function') applyMinimalNavValue(enabled);
      },
      onHideNavLabelsChange(enabled) {
        if (typeof applyHideNavLabelsValue === 'function') applyHideNavLabelsValue(enabled);
      },
      onAutoCollapseNavChange(enabled) {
        if (typeof applyAutoCollapseNavValue === 'function') applyAutoCollapseNavValue(enabled);
      },
      onRememberWindowSizeChange(enabled) {
        if (typeof applyRememberWindowSizeValue === 'function') applyRememberWindowSizeValue(enabled);
      },
      onStartFullscreenChange(enabled) {
        if (typeof applyStartFullscreenValue === 'function') applyStartFullscreenValue(enabled);
      },
      onPageFadeChange(enabled) {
        if (typeof applyPageFadeValue === 'function') applyPageFadeValue(enabled);
      }
    },
    template: `
          <div class="card">
            <h3>视觉效果</h3>
            <div class="form-group">
              <label class="checkbox-label">
                <input type="checkbox" id="setting-liquid-glass" :checked="state.liquidGlass" @change="onLiquidChange($event.target.checked)">
                <span>液态玻璃效果（<span class="opt-exp">实验</span>）</span>
              </label>
              <span class="form-hint">更通透鲜艳的水晶质感，仅作用于标题栏、侧边栏、卡片、弹窗等重要区域；开启后可调节背景虚化与玻璃透明度</span>
            </div>
            <div class="form-group glass-sub-options" v-show="state.liquidGlass">
              <label>背景虚化 <span id="glass-blur-value">{{ state.glassBlur }}%</span></label>
              <input type="range" id="setting-glass-blur" class="wallpaper-slider" min="0" max="100" step="1"
                     :value="state.glassBlur" @input="onGlassBlurInput($event.target.value)">
              <span class="form-hint">0% 不虚化，100% 最大虚化，默认 30%</span>
            </div>
            <div class="form-group glass-sub-options" v-show="state.liquidGlass">
              <label>玻璃透明度 <span id="liquid-glass-opacity-value">{{ state.liquidGlassOpacity }}%</span></label>
              <input type="range" id="setting-liquid-glass-opacity" class="wallpaper-slider" min="0" max="100" step="1"
                     :value="state.liquidGlassOpacity" @input="onLiquidGlassOpacityInput($event.target.value)">
              <span class="form-hint">0% 完全不透明，100% 完全透明，默认 50%</span>
            </div>
            <div class="form-group">
              <label class="checkbox-label">
                <input type="checkbox" id="setting-minimal-nav" :checked="state.minimalNav" @change="onMinimalNavChange($event.target.checked)">
                <span>简约导航栏</span>
              </label>
              <span class="form-hint">关闭时使用经典侧栏（图标 + 名称，资源子菜单在侧栏内展开）；开启后切换为悬浮胶囊导航，默认关闭</span>
            </div>
            <div class="form-group nav-sub-options" v-show="state.minimalNav">
              <label class="checkbox-label">
                <input type="checkbox" id="setting-nav-hide-labels" :checked="state.hideNavLabels" @change="onHideNavLabelsChange($event.target.checked)">
                <span>导航栏钮名称隐藏</span>
              </label>
              <span class="form-hint">开启后简约导航栏只显示图标，不显示按钮名称，默认关闭</span>
            </div>
            <div class="form-group nav-sub-options" v-show="state.minimalNav">
              <label class="checkbox-label">
                <input type="checkbox" id="setting-nav-auto-collapse" :checked="state.autoCollapseNav" @change="onAutoCollapseNavChange($event.target.checked)">
                <span>导航栏单点自动收回</span>
              </label>
              <span class="form-hint">开启后点击简约导航栏的导航项会自动收起，默认关闭</span>
            </div>
            <div class="form-group">
              <label class="checkbox-label">
                <input type="checkbox" id="setting-window-remember-size" :checked="state.rememberWindowSize" @change="onRememberWindowSizeChange($event.target.checked)">
                <span>记住启动器窗口大小</span>
              </label>
              <span class="form-hint">开启后，每次打开启动器都会恢复上次关闭时的窗口大小与最大化状态（关闭时处于全屏则恢复之前的常规大小），默认开启</span>
            </div>
            <div class="form-group">
              <label class="checkbox-label">
                <input type="checkbox" id="setting-window-start-fullscreen" :checked="state.startFullscreen" @change="onStartFullscreenChange($event.target.checked)">
                <span>启动时全屏</span>
              </label>
              <span class="form-hint">开启后，每次打开启动器都以全屏显示（优先于窗口大小记忆）；可按右上角最大化按钮退出全屏，默认关闭</span>
            </div>
            <div class="form-group">
              <label class="checkbox-label">
                <input type="checkbox" id="setting-page-fade" :checked="state.pageFade" @change="onPageFadeChange($event.target.checked)">
                <span>页面贴边渐隐</span>
              </label>
              <span class="form-hint">页面滚动到顶部/底部时内容逐渐淡出；若觉得遮挡信息可关闭，关闭后内容始终完整显示，默认开启</span>
            </div>
          </div>
  `
  };

  // ============== 布局卡片 ==============

  const LayoutCard = {
    name: 'LayoutCard',
    components: { VButton },
    data() {
      return { resettingHome: false, followHomeLayout: false };
    },
    computed: {
      state() { return personalizeState; }
    },
    mounted() {
      // 开关状态存在主页布局里（跟随窗口属于布局属性），挂载时同步一次
      this.followHomeLayout = typeof isHomeLayoutFollowResize === 'function' ? isHomeLayoutFollowResize() : false;
    },
    methods: {
      onFollowHomeLayoutChange(enabled) {
        this.followHomeLayout = !!enabled;
        if (typeof setHomeLayoutFollowResize === 'function') setHomeLayoutFollowResize(!!enabled);
      },
      onNavWidthInput(value) {
        if (typeof applyNavWidthValue === 'function') applyNavWidthValue(value);
      },
      resetNavWidth() {
        if (typeof applyNavWidthValue === 'function') applyNavWidthValue(80);
        if (typeof showToast === 'function') showToast('导航栏宽度已恢复默认', 'success');
      },
      resetHomeLayout() {
        if (this.resettingHome) return;
        try { localStorage.removeItem('versepc_home_layout_v1'); } catch (e) {}
        // 通知主页立即回到默认布局（主页为常驻挂载，不会自动重读存储）
        window.dispatchEvent(new CustomEvent('versepc-home-layout-reset'));
        this.resettingHome = true;
        if (typeof showToast === 'function') showToast('主页布局已恢复默认', 'success');
        const self = this;
        setTimeout(function () { self.resettingHome = false; }, 1500);
      }
    },
    template: `
          <div class="card">
            <h3>布局</h3>
            <div class="form-group">
              <label>默认导航栏宽度 <span id="nav-width-value">{{ state.navWidth }}px</span></label>
              <input type="range" id="setting-nav-width" class="wallpaper-slider" min="64" max="160" step="1"
                     :value="state.navWidth" @input="onNavWidthInput($event.target.value)">
              <span class="form-hint">仅经典导航栏生效，默认 80px；拖动后立即生效</span>
              <div style="margin-top:10px;">
                <VButton variant="secondary" @click="resetNavWidth">恢复默认宽度</VButton>
              </div>
            </div>
            <div class="layout-subsection">
              <h4>主页布局</h4>
              <p class="form-hint" style="color:var(--text-secondary);font-size:13px;margin:0 0 12px;">恢复主页控件（软件名 / 头像 / 版本卡 / 启动按钮）的默认位置与头像缩放</p>
              <div class="form-group">
                <label class="checkbox-label">
                  <input type="checkbox" id="setting-home-layout-follow" :checked="followHomeLayout" @change="onFollowHomeLayoutChange($event.target.checked)">
                  <span>主页布局跟随窗口</span>
                </label>
                <span class="form-hint">开启后，确认过的主页布局在改变启动器窗口大小时按比例跟随，控件保持相对位置；默认关闭，关闭时控件停留在原来的像素位置</span>
              </div>
              <VButton variant="secondary" @click="resetHomeLayout" :disabled="resettingHome">
                {{ resettingHome ? '已恢复' : '恢复主页默认布局' }}
              </VButton>
            </div>
          </div>
  `
  };

  // ============== 壳组件 ==============

  const PageSettingsPersonalize = {
    name: 'PageSettingsPersonalize',
    components: {
      VButton: VButton,
      ThemeAppearanceCard: ThemeAppearanceCard,
      BackgroundCard: BackgroundCard,
      VisualEffectsCard: VisualEffectsCard,
      LayoutCard: LayoutCard
    },
    template: `
          <div class="page-header">
            <h2>个性化设置</h2>
          </div>
          <div class="settings-container">
            <theme-appearance-card></theme-appearance-card>
            <background-card></background-card>
            <visual-effects-card></visual-effects-card>
            <layout-card></layout-card>
            <div class="form-actions">
              <VButton variant="accent" @click="save">保存设置</VButton>
              <VButton variant="secondary" @click="reset">重置默认</VButton>
            </div>
          </div>
  `,
    mounted() {
      // 把 store 中保存的设置灌入共享状态（卡片由此渲染当前选中项）
      if (typeof loadPersonalizeStateIntoStore === 'function') {
        loadPersonalizeStateIntoStore();
      }
    },
    methods: {
      save() {
        if (typeof savePersonalizeSettings === 'function') savePersonalizeSettings();
      },
      reset() {
        if (typeof resetPersonalizeSettings === 'function') resetPersonalizeSettings();
      }
    }
  };

  return PageSettingsPersonalize;
})();

export default PageSettingsPersonalize;
