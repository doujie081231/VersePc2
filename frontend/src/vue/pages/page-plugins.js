/* page-plugins.js - 插件市场页 Vue 组件
 * 说明：从统一 Gitee 插件仓库拉取 index.json，叠加已安装信息，
 * 支持按分类筛选、搜索和一键安装/更新/卸载插件。
 * 通信统一走 bridge.invoke（唯一 IPC 入口）。
 */
import { bridge } from '../../core/tauri-bridge.js';
import { reloadPluginUI } from '../../features/misc/plugin-runtime.js';

import { showToast } from '../../features/misc/ui-components.js';
import VButton from '@/components/verse/VButton.vue';

const PagePlugins = {
  components: { VButton },
  data() {
    return {
      tabs: [
        { key: 'all', name: '全部' },
        { key: 'function', name: '功能' },
        { key: 'personalize', name: '个性化' }
      ],
      curTab: 'all',
      source: 'official',
      keyword: '',
      plugins: [],
      githubPlugins: [],
      loading: true,
      githubLoading: false,
      githubLoaded: false,
      error: '',
      githubError: '',
      busy: '',
      policyOpen: false,
      policies: [],
      auditRows: [],
      policyBusy: '',
      grantKeys: ['network', 'native_exec', 'storage', 'open_external', 'notifications']
    };
  },
  computed: {
    currentLoading() {
      return this.source === 'github' ? this.githubLoading : this.loading;
    },
    currentError() {
      return this.source === 'github' ? this.githubError : this.error;
    },
    filtered() {
      const kw = this.keyword.trim().toLowerCase();
      const list = this.source === 'github' ? this.githubPlugins : this.plugins;
      return list.filter(p => {
        // 开服类插件并入"功能"分类展示
        const cat = p.category || 'function';
        let okTab;
        if (this.curTab === 'all') okTab = true;
        else if (this.curTab === 'function') okTab = cat === 'function' || cat === 'server';
        else okTab = cat === this.curTab;
        if (!okTab) return false;
        if (!kw) return true;
        return (
          (p.name || '').toLowerCase().includes(kw) ||
          (p.description || '').toLowerCase().includes(kw) ||
          (p.id || '').toLowerCase().includes(kw)
        );
      });
    }
  },
  methods: {
    catName(c) {
      const m = { server: '开服', function: '功能', personalize: '个性化' };
      return m[c] || '其他';
    },
    catIcon(c) {
      if (c === 'server') {
        return '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>';
      }
      if (c === 'personalize') {
        return '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>';
      }
      return '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>';
    },
    setTab(k) {
      this.curTab = k;
    },
    async setSource(src) {
      this.source = src;
      if (src === 'github' && !this.githubLoaded && !this.githubLoading) {
        await this.loadGithub();
      }
    },
    async refreshCurrent() {
      if (this.source === 'github') await this.loadGithub();
      else await this.loadMarket();
    },
    /** GitHub 社区插件：仓库加 versepc-plugin topic 并提供 plugin.json 即可被搜到 */
    async loadGithub() {
      this.githubLoading = true;
      this.githubError = '';
      try {
        const res = await bridge.invoke('plugin_github_index', { keyword: '' });
        if (res && res.ok) {
          this.githubPlugins = Array.isArray(res.plugins) ? res.plugins : [];
          this.githubLoaded = true;
        } else {
          this.githubError = (res && res.error) || '无法搜索 GitHub 社区插件';
        }
      } catch (e) {
        this.githubError = e && e.message ? e.message : String(e);
      } finally {
        this.githubLoading = false;
      }
    },
    async togglePolicyView() {
      this.policyOpen = !this.policyOpen;
      if (this.policyOpen) await this.loadPolicyData();
    },
    async loadPolicyData() {
      try {
        const res = await bridge.invoke('plugin_policy_get', { pluginId: null });
        if (res && res.ok) this.policies = Array.isArray(res.plugins) ? res.plugins : [];
        else this.showToast((res && res.error) || '读取权限失败', 'error');
      } catch (e) {
        this.showToast(e && e.message ? e.message : String(e), 'error');
      }
      await this.loadAudit();
    },
    async loadAudit() {
      try {
        const res = await bridge.invoke('plugin_audit_list', { limit: 50 });
        if (res && res.ok) this.auditRows = Array.isArray(res.rows) ? res.rows : [];
      } catch (e) {}
    },
    grantLabel(key) {
      const map = {
        network: '网络访问',
        native_exec: '执行外部程序',
        storage: '数据存储',
        open_external: '打开外链',
        notifications: '发送通知'
      };
      return map[key] || key;
    },
    canGrant(p, key) {
      if (key !== 'native_exec') return true;
      const native = p && p.permissions && p.permissions.native;
      return Array.isArray(native) && native.indexOf('exec') >= 0;
    },
    async toggleGrant(p, key) {
      if (this.policyBusy) return;
      this.policyBusy = p.id + ':' + key;
      const next = !(p.grants && p.grants[key]);
      try {
        const res = await bridge.invoke('plugin_policy_set', { pluginId: p.id, grant: key, granted: next });
        if (res && res.ok) {
          p.grants = res.grants || p.grants;
          this.showToast(next ? '已授权：' + this.grantLabel(key) : '已撤销：' + this.grantLabel(key), 'success');
          if (reloadPluginUI) reloadPluginUI();
          await this.loadAudit();
        } else if (res && res.denied) {
          this.showToast('已取消授权', 'info');
        } else {
          this.showToast((res && res.error) || '授权失败', 'error');
        }
      } catch (e) {
        this.showToast(e && e.message ? e.message : String(e), 'error');
      } finally {
        this.policyBusy = '';
      }
    },
    async resetPolicy(p) {
      if (this.policyBusy) return;
      const ok = await window.showConfirmDialog('撤销权限', '撤销插件「' + (p.name || p.id) + '」的全部权限？', '撤销', '取消');
      if (!ok) return;
      this.policyBusy = p.id + ':reset';
      try {
        const res = await bridge.invoke('plugin_policy_reset', { pluginId: p.id });
        if (res && res.ok) {
          p.grants = res.grants || {};
          this.showToast('已撤销全部权限', 'success');
          if (reloadPluginUI) reloadPluginUI();
          await this.loadAudit();
        } else {
          this.showToast((res && res.error) || '撤销失败', 'error');
        }
      } finally {
        this.policyBusy = '';
      }
    },
    async clearAudit() {
      try {
        const res = await bridge.invoke('plugin_audit_clear');
        if (res && res.ok) {
          this.auditRows = [];
          this.showToast('审计日志已清空', 'success');
        }
      } catch (e) {}
    },
    formatAuditTime(ts) {
      if (!ts) return '';
      try {
        return new Date(ts).toLocaleString('zh-CN', { hour12: false });
      } catch (e) {
        return '';
      }
    },
    openDocs() {
      const url = 'https://doujie081231.github.io/verseplugin-docs/';
      if (bridge && bridge.invoke) {
        bridge.invoke('open_external', { url }).catch(() => {
          if (typeof showToast === 'function') showToast('无法打开开发文档', 'error');
        });
      } else if (typeof window.open === 'function') {
        window.open(url, '_blank');
      }
    },
    async loadMarket() {
      this.loading = true;
      this.error = '';
      try {
        const res = await bridge.invoke('plugin_market_index', { indexUrl: '' });
        if (res && res.ok) {
          this.plugins = Array.isArray(res.plugins) ? res.plugins : [];
        } else {
          this.error = (res && res.error) || '无法拉取插件市场索引';
        }
      } catch (e) {
        this.error = e && e.message ? e.message : String(e);
      } finally {
        this.loading = false;
      }
    },
    // 插件声明的权限中文描述（用于安装前确认卡片）
    pluginPermissionDesc(p) {
      const list = [];
      const perms = (p && p.permissions) || {};
      // 声明仅用于提示与宿主侧授权判断：网络声明无法真正限制插件（同一 WebView），
      // 执行外部程序则由 Rust 宿主授权表 + 原生确认弹窗硬性管控。
      if (perms.network === true) list.push('声明需要网络：插件会请求外部服务、下载数据（声明项，无法限制同权脚本）');
      if (Array.isArray(perms.native) && perms.native.indexOf('exec') >= 0) {
        list.push('申请执行外部程序：可启动/停止本地进程（如 frpc.exe），需安装完成后再经系统弹窗授权');
      }
      return list;
    },
    needsPermissionConfirm(p) {
      return this.pluginPermissionDesc(p).length > 0;
    },
    async install(p) {
      if (this.busy) return;
      // 安装前权限确认：插件声明了网络/执行外部程序等高危权限时，必须用户点「信任并安装」才继续
      const perms = this.pluginPermissionDesc(p);
      if (perms.length) {
        const ok = await window.showConfirmDialog(
          '权限确认',
          '插件「' + (p.name || p.id) + '」声明了以下权限：<br>' +
            perms.map(s => '&#8226; ' + s).join('<br>') +
            '<br><br>注意：插件脚本运行在启动器进程内，JS 无法提供真正的沙箱隔离，请只安装你信任的插件。' +
            '<br>若插件声明了执行外部程序，安装完成时系统还会弹窗再次确认；插件自己修改清单无法获得执行权限。',
          '信任并安装',
          '取消'
        );
        if (!ok) return;
      }
      this.busy = p.id;
      try {
        const res = await bridge.invoke('plugin_download_install', {
          url: p.downloadUrl || p.url || '',
          sha256: p.sha256 || '',
          size: p.size || 0,
          expectedId: p.id
        });
        if (res && res.ok) {
          this.showToast('插件已安装', 'success');
        } else {
          this.showToast((res && res.error) || '安装失败', 'error');
        }
      } catch (e) {
        this.showToast(e && e.message ? e.message : String(e), 'error');
      } finally {
        this.busy = '';
        this.refreshCurrent();
        if (reloadPluginUI) reloadPluginUI();
      }
    },
    async uninstall(p) {
      if (this.busy) return;
      this.busy = p.id;
      try {
        const res = await bridge.invoke('plugin_uninstall', { id: p.id });
        if (res && res.ok) {
          this.showToast('插件已卸载', 'success');
        } else {
          this.showToast((res && res.error) || '卸载失败', 'error');
        }
      } catch (e) {
        this.showToast(e && e.message ? e.message : String(e), 'error');
      } finally {
        this.busy = '';
        this.refreshCurrent();
        if (reloadPluginUI) reloadPluginUI();
      }
    },
    showToast(msg, type) {
      showToast(msg, type);
    }
  },
  async mounted() {
    await this.loadMarket();
  },
  template: `
    <div class="page-header">
      <h2>插件市场</h2>
      <p class="page-subtitle">官方精选与 GitHub 社区插件，作者建仓并添加 topic 即可被搜到</p>
    </div>

    <div class="plugins-toolbar">
      <div class="plugins-top-row">
        <div class="search-bar plugins-search">
          <input type="text" v-model="keyword" placeholder="搜索插件..." class="search-input">
        </div>
        <VButton variant="secondary" size="sm" @click="openDocs">开发文档</VButton>
        <VButton variant="secondary" size="sm" @click="refreshCurrent">刷新市场</VButton>
      </div>
      <div class="plugins-source-row">
        <span class="plugins-source-label">来源</span>
        <button class="plugins-tab" :class="{ active: source === 'official' }" @click="setSource('official')">官方精选</button>
        <button class="plugins-tab" :class="{ active: source === 'github' }" @click="setSource('github')">GitHub 社区</button>
        <button class="plugins-policy-open" :class="{ active: policyOpen }" @click="togglePolicyView">
          {{ policyOpen ? '返回插件列表' : '权限管理' }}
        </button>
      </div>
      <div class="plugins-tabs">
        <button
          v-for="t in tabs"
          :key="t.key"
          class="plugins-tab"
          :class="{ active: curTab === t.key }"
          @click="setTab(t.key)">
          {{ t.name }}
        </button>
      </div>
    </div>

    <template v-if="!policyOpen">
    <div v-if="currentLoading" class="plugins-state">
      <div class="loading-spinner"><div class="spinner"></div></div>
      <p class="plugins-state-text">正在加载{{ source === 'github' ? ' GitHub 社区插件' : '插件市场' }}...</p>
    </div>

    <div v-else-if="currentError" class="plugins-state">
      <div class="plugins-error-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
      </div>
      <p class="plugins-state-text">{{ currentError }}</p>
      <VButton variant="accent" size="sm" @click="refreshCurrent">重试</VButton>
    </div>

    <div v-else-if="!filtered.length" class="plugins-state">
      <p v-if="source === 'github' && !githubPlugins.length" class="plugins-state-text">
        还没有社区插件。作者在 GitHub 仓库添加 versepc-plugin topic 并放好 plugin.json 后会自动出现在这里。
      </p>
      <p v-else class="plugins-state-text">暂无匹配的插件</p>
    </div>

    <div v-else class="plugins-grid">
      <div class="plugin-card" v-for="p in filtered" :key="p.id">
        <div class="plugin-icon-wrap">
          <img v-if="p.icon" :src="p.icon" class="plugin-icon" alt="">
          <span v-else class="plugin-icon-fallback" v-html="'<svg viewBox=&quot;0 0 24 24&quot; fill=&quot;none&quot; stroke=&quot;currentColor&quot; stroke-width=&quot;1.8&quot;>' + catIcon(p.category) + '</svg>'"></span>
        </div>
        <div class="plugin-main">
          <div class="plugin-name">{{ p.name || p.id }}</div>
          <span class="plugin-cat">{{ catName(p.category) }}</span>
          <div class="plugin-description">{{ p.description || '' }}</div>
          <div class="plugin-meta">
            <span v-if="p.source === 'github'" class="plugin-source-tag">GitHub</span>
            <span class="plugin-version">v{{ p.version }}</span>
            <span v-if="p.author" class="plugin-author">{{ p.author }}</span>
            <span v-if="p.source === 'github' && p.stars" class="plugin-stars">★ {{ p.stars }}</span>
            <span v-if="p.isInstalled" class="plugin-installed-tag">已安装 v{{ p.installedVersion }}</span>
          </div>
        </div>
        <div class="plugin-actions">
          <template v-if="p.isInstalled">
            <VButton v-if="p.hasUpdate" variant="accent" size="sm" class="flex-1" :disabled="busy === p.id" @click="install(p)">更新</VButton>
            <VButton variant="secondary" size="sm" class="flex-1" :disabled="busy === p.id" @click="uninstall(p)">卸载</VButton>
          </template>
          <VButton v-else variant="accent" size="sm" class="flex-1" :disabled="busy === p.id" @click="install(p)">
            {{ busy === p.id ? '安装中...' : '安装' }}
          </VButton>
        </div>
      </div>
    </div>
    </template>

    <div v-else class="plugins-policy">
      <div class="policy-toolbar">
        <span class="policy-title">权限管理 · 已安装 {{ policies.length }} 个插件</span>
        <VButton variant="secondary" size="sm" @click="loadPolicyData">刷新</VButton>
        <VButton variant="secondary" size="sm" @click="clearAudit">清空审计</VButton>
      </div>

      <div v-if="!policies.length" class="plugins-state">
        <p class="plugins-state-text">还没有安装插件</p>
      </div>

      <div v-else class="policy-list">
        <div class="policy-card" v-for="p in policies" :key="p.id">
          <div class="policy-head">
            <div class="policy-ident">
              <div class="policy-name">{{ p.name || p.id }}</div>
              <div class="policy-meta">{{ p.id }} · v{{ p.version }}</div>
            </div>
            <VButton variant="secondary" size="sm" :disabled="policyBusy === p.id + ':reset'" @click="resetPolicy(p)">全部撤销</VButton>
          </div>
          <div class="policy-grants">
            <button
              v-for="key in grantKeys"
              :key="key"
              type="button"
              class="policy-grant"
              :class="{ on: p.grants && p.grants[key], disabled: !canGrant(p, key) }"
              :disabled="policyBusy === p.id + ':' + key || !canGrant(p, key)"
              @click="toggleGrant(p, key)">
              <span>{{ grantLabel(key) }}</span>
              <em>{{ p.grants && p.grants[key] ? '已允许' : '未允许' }}</em>
            </button>
          </div>
        </div>
      </div>

      <div class="policy-audit">
        <div class="policy-audit-head">
          <h4>最近操作</h4>
          <span class="policy-audit-count">{{ auditRows.length }} 条</span>
        </div>
        <div v-if="!auditRows.length" class="policy-empty">暂无审计记录</div>
        <div v-else class="policy-audit-list">
          <div v-for="(r, idx) in auditRows" :key="idx" class="policy-audit-row" :class="{ denied: !r.allowed }">
            <span class="policy-time">{{ formatAuditTime(r.at) }}</span>
            <span class="policy-plugin">{{ r.pluginId }}</span>
            <span class="policy-action">{{ r.action }}</span>
            <span class="policy-target" :title="r.target">{{ r.target }}</span>
            <span class="policy-result">{{ r.allowed ? '允许' : '拒绝' }}</span>
          </div>
        </div>
      </div>
    </div>
  `
};

export default PagePlugins;
