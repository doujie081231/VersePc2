/* plugin-runtime.js - 插件前端运行时
 * 说明：扫描已安装插件，按其 plugin.json 的 ui 声明动态注册：
 *   main   : 插件主脚本（与启动器前端同一环境执行，可任意自定义前端）
 *   style  : 注入全局 CSS（主题/外观覆盖）
 *   pages  : 新增整页（侧边栏按钮 + SVG + Vue 组件）
 *   cards  : 向现有页面注入卡片（Vue 组件）
 *   pet    : 宠物/挂件（个性化浮层组件）
 * 页面走现有 navigateToPage 路由；cards/pet/main 均依赖同一 webview 环境的全局对象。
 */
import { navigateToPage } from '../../core/navigation.js';
import { bridge } from '../../core/tauri-bridge.js';
import { createApp, nextTick } from 'vue';
import { isVueMountDone } from '../../core/vue-ready.js';
import { showToast } from './ui-components.js';

const pluginComponents = {};
let policyMap = {};
export let reloadPluginUI = null;

(function () {
  if (!bridge || !bridge.invoke) return;

  const COMP_PREFIX = 'Plugin_';
  const PAGE_PREFIX = 'plugin_';

  function waitForVue(cb) {
    if (isVueMountDone()) { cb(); return; }
    const t = setInterval(() => {
      if (isVueMountDone()) { clearInterval(t); cb(); }
    }, 200);
    setTimeout(() => clearInterval(t), 20000);
  }

  // 兼容三种返回：Base64 字符串 / number[] / Uint8Array
  async function bytesToText(res) {
    if (typeof res === 'string') {
      const bin = atob(res);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    }
    const arr = res instanceof Uint8Array ? res : new Uint8Array(res || []);
    return new TextDecoder('utf-8').decode(arr);
  }

  async function readText(dir, file) {
    if (!file) return '';
    // 正确入口是顶层 bridge.readFileBuffer（system 子命名空间未实现）
    const res = await bridge.readFileBuffer(dir + '\\' + file);
    return bytesToText(res);
  }

  // 读取宿主权限策略（plugin_policy_get），按插件 id 缓存
  async function loadPolicies() {
    try {
      const res = await bridge.invoke('plugin_policy_get', { pluginId: null });
      const list = (res && res.ok && Array.isArray(res.plugins)) ? res.plugins : [];
      const next = {};
      list.forEach(function (p) {
        if (p && p.id) next[p.id] = p.grants || {};
      });
      policyMap = next;
    } catch (e) {
      console.warn('[plugin-runtime] 读取插件权限失败', e);
      policyMap = {};
    }
  }

  // ===== 插件权限兼容层（不是安全边界） =====
  // 插件脚本与启动器前端运行在同一 WebView，拥有相同的 window/document/网络能力。
  // 这里只提供一层“最小权限”兼容桥，方便插件按声明调用：
  //   - 低风险命令直接放行；未列出的命令拒绝（仅约束走 PluginBridge 的调用）。
  //   - permissions.network 仅作为声明提示，无法阻止插件直接使用 window.fetch。
  //   - permissions.native 含 "exec" 仅是申请条件；真正的硬边界在 Rust 宿主侧授权表
  //     （安装时原生弹窗确认，见 plugins.rs / .grants.json）。
  // 因此：安装插件等同于信任其拥有启动器同等权限，只应安装可信来源的插件。

  // 后端命令白名单（无害/只读/本地配置类）
  const PLUGIN_ALLOWLIST = ['get_app_version', 'store_get', 'store_set', 'store_delete'];

  function _pluginDeny(pid, what) {
    console.warn('[plugin-bridge] 拦截插件 ' + pid + ' 的越权桥调用: ' + what);
    return Promise.reject(new Error('permission denied by bridge: ' + what));
  }

  function _hasPerm(plugin, key) {
    return !!(plugin && plugin.permissions && plugin.permissions[key]);
  }
  function _hasNativeExec(plugin) {
    var native = plugin && plugin.permissions && plugin.permissions.native;
    return Array.isArray(native) && native.indexOf('exec') >= 0;
  }

  // 受限 bridge：只暴露低风险 + 已授权能力；未列出的桥能力一律拒绝
  function _restrictedBridge(pid, dir, plugin) {
    var base = String(dir || '').toLowerCase().replace(/[\\/]+$/, '');
    var grants = policyMap[pid] || {};
    // 策略里没有记录时回退到清单声明，保证旧插件升级后不会被一刀切
    var allowNetwork = grants.network === undefined ? _hasPerm(plugin, 'network') : !!grants.network;
    var hasExec = grants.native_exec === undefined ? _hasNativeExec(plugin) : !!grants.native_exec;
    var allowStorage = !!grants.storage;
    var allowOpenExternal = grants.open_external !== false;
    var allowNotify = grants.notifications !== false;
    var native = bridge || {};
    var restricted = {
      invoke: function (cmd, args) {
        cmd = String(cmd || '');
        if (PLUGIN_ALLOWLIST.indexOf(cmd) >= 0) return native.invoke(cmd, args);
        if (allowNetwork && cmd === 'api_proxy') {
          return native.invoke('api_proxy', Object.assign({}, args || {}, { method: (args && args.method) || 'GET' }));
        }
        if (hasExec && (cmd === 'plugin_process_exec' || cmd === 'plugin_process_stop' || cmd === 'plugin_process_status')) {
          // 闭包锁定本插件 id，防伪造他人进程；探针返回真值
          if (args && args.__probe) return Promise.resolve({ ok: true, _probe: true });
          return native.invoke(cmd, Object.assign({}, args || {}, { pluginId: pid }));
        }
        return _pluginDeny(pid, 'invoke:' + cmd);
      },
      readFileBuffer: function (path) {
        path = String(path || '');
        if (base && path.toLowerCase().indexOf(base + '\\') === 0) {
          return native.invoke('read_file_buffer', { path: path });
        }
        return _pluginDeny(pid, 'readFileBuffer:' + path);
      },
      apiProxy: function (method, path, params, body) {
        if (!allowNetwork) return _pluginDeny(pid, 'apiProxy');
        return native.invoke('api_proxy', {
          method: method || 'GET',
          path: path || '',
          params: params || {},
          body: body || null
        }).then(function (r) {
          // 兼容 api.js 对 fetch Response 的模拟
          var status = (r && r.status) || 500;
          return { ok: status < 400, status: status, json: function () { return Promise.resolve(r && r.body); }, _raw: r };
        });
      },
      // 本地/用户触发/只读能力：直接透传
      store: native.store,
      clipboard: native.clipboard,
      openExternal: function (url) {
        if (!allowOpenExternal) return _pluginDeny(pid, 'openExternal');
        return native.invoke('plugin_open_external', { pluginId: pid, url: String(url || '') });
      },
      selectFile: native.selectFile,
      showOpenDialog: native.showOpenDialog,
      showSaveDialog: native.showSaveDialog,
      showMessageDialog: native.showMessageDialog
    };
    // 插件专属数据目录（storage 授权）
    if (allowStorage) {
      restricted.data = {
        list: function () { return native.invoke('plugin_data_list', { pluginId: pid }); },
        read: function (key) { return native.invoke('plugin_data_read', { pluginId: pid, key: String(key || '') }); },
        write: function (key, data) { return native.invoke('plugin_data_write', { pluginId: pid, key: String(key || ''), data: data }); },
        delete: function (key) { return native.invoke('plugin_data_delete', { pluginId: pid, key: String(key || '') }); }
      };
    }
    // 宿主代理 HTTP（network 授权 + 域名白名单）
    if (allowNetwork) {
      var request = function (method, url, opts) {
        return native.invoke('plugin_http_request', {
          pluginId: pid,
          method: method || 'GET',
          url: String(url || ''),
          headers: (opts && opts.headers) || null,
          body: opts && opts.body != null ? String(opts.body) : null
        });
      };
      restricted.http = {
        request: request,
        get: function (url, opts) { return request('GET', url, opts); },
        post: function (url, body, opts) { return request('POST', url, Object.assign({}, opts || {}, { body: body })); }
      };
    }
    // 通知（notifications 授权）
    if (allowNotify) {
      restricted.notify = function (message, type) {
        try { showToast(String(message || ''), type || 'info'); } catch (e) {}
        return Promise.resolve({ ok: true });
      };
    }
    // exec 专属方法（声明 native:exec 才注入）
    if (hasExec) {
      restricted.exec = function (opts) {
        return native.invoke('plugin_process_exec', Object.assign({}, opts || {}, { pluginId: pid }));
      };
      restricted.stopExec = function (opts) {
        return native.invoke('plugin_process_stop', Object.assign({}, opts || {}, { pluginId: pid }));
      };
      restricted.execStatus = function (opts) {
        return native.invoke('plugin_process_status', Object.assign({}, opts || {}, { pluginId: pid }));
      };
      restricted.onExecLog = function (cb) { return _listenTauri('plugin:' + pid + ':exec-log', cb); };
      restricted.onExecExit = function (cb) { return _listenTauri('plugin:' + pid + ':exec-exit', cb); };
    }
    // 未显式提供的桥能力（窗口/开服/联机/AI/更新器等）一律拦截
    return new Proxy(restricted, {
      get: function (t, prop) {
        if (prop in t) return t[prop];
        if (typeof prop !== 'symbol') return function () { return _pluginDeny(pid, 'bridge.' + prop); };
        return undefined;
      }
    });
  }

  // 事件监听 helper（onExecLog/onExecExit 用；bridge 未直接暴露 listen）
  function _listenTauri(eventName, cb) {
    var evt = (window.__TAURI__ && window.__TAURI__.event)
      || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.event)
      || window.__TAURI_INTERNALS__
      || null;
    if (!evt || typeof evt.listen !== 'function') return function () {};
    var disposed = false, un = null;
    evt.listen(eventName, function (ev) { if (disposed) return; try { cb(ev.payload); } catch (e) { console.error(e); } })
      .then(function (fn) { if (disposed) { try { fn(); } catch (_) {} } else { un = fn; } })
      .catch(function () {});
    return function () { disposed = true; if (un) { try { un(); } catch (_) {} } un = null; };
  }

  // 在启动器同一环境执行插件脚本。
  // window/self/globalThis 传真实 window：插件与启动器同权限，不做无法兑现的“沙箱”承诺。
  // PluginBridge 只是最小权限兼容桥：插件若绕过它直接调用 __TAURI_INTERNALS__，
  // 仍能发起任意已注册命令；宿主侧能校验参数与授权记录，但无法辨识调用者身份。
  // 因此安装插件等同于完全信任该插件。
  function execPluginScript(code, plugin) {
    var pid = plugin && plugin.id;
    var dir = plugin && plugin.installedDir;
    var w = window;
    var br = _restrictedBridge(pid, dir, plugin);
    var runner = new Function(
      'window', 'self', 'globalThis', 'navigator', 'document',
      'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'PluginBridge',
      code
    );
    try {
      runner(
        w,
        w,
        w,
        window.navigator,
        window.document,
        window.fetch.bind(window),
        window.XMLHttpRequest,
        window.WebSocket || function () { throw new Error('WebSocket unavailable'); },
        window.EventSource || function () { throw new Error('EventSource unavailable'); },
        br
      );
    } catch (e) {
      console.error('[plugin-runtime] 插件 ' + pid + ' 执行失败', e);
    }
  }

  // 插件脚本按既有约定注册到 window.VersePC，执行后同步进内部组件表
  function syncPluginComponents() {
    var registry = window.VersePC;
    if (!registry || typeof registry !== 'object') return;
    Object.keys(registry).forEach(function (key) {
      if (key.indexOf(COMP_PREFIX) === 0 && registry[key]) {
        pluginComponents[key] = registry[key];
      }
    });
  }

  // 读取插件内 JS 并执行（使插件能注册组件/做任意定制）
  async function loadPluginScriptFile(plugin, dir, file) {
    const code = await readText(dir, file);
    execPluginScript(code, plugin);
    syncPluginComponents();
  }

  // 注入全局 CSS
  function injectStyle(cssText, id) {
    if (!cssText) return;
    if (id && document.getElementById(id)) return;
    const el = document.createElement('style');
    if (id) el.id = id;
    el.textContent = cssText;
    document.head.appendChild(el);
  }

  // 轮询等待选择器出现（cards 目标容器可能在某页面渲染后才存在）
  function waitForSelector(selector, cb, timeout) {
    const found = document.querySelector(selector);
    if (found) { cb(found); return; }
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      const el = document.querySelector(selector);
      if (el || tries > (timeout || 30)) {
        clearInterval(t);
        if (el) cb(el);
      }
    }, 400);
  }

  // 插件模板沿用内联事件写法（onclick="fn()"）。应用 CSP 的 script-src 不含
  // 'unsafe-inline'，浏览器会直接拒绝内联事件处理器，表现为按钮点了没反应。
  // 这里在挂载后改写为 addEventListener，函数名仍按全局作用域解析
  // （兼容接口见 core/plugin-compat.js）。
  const INLINE_EVENT_ATTRS = ['onclick', 'onchange', 'oninput', 'onkeydown', 'onkeyup', 'onsubmit'];

  function bindInlineHandlers(root) {
    if (!root || !root.querySelectorAll) return;
    INLINE_EVENT_ATTRS.forEach(function (attr) {
      root.querySelectorAll('[' + attr + ']').forEach(function (el) {
        const code = el.getAttribute(attr);
        el.removeAttribute(attr);
        if (!code) return;
        let fn;
        try {
          fn = new Function('event', code);
        } catch (e) {
          console.warn('[plugin-runtime] 内联事件解析失败: ' + code, e);
          return;
        }
        el.addEventListener(attr.slice(2), function (ev) { fn.call(el, ev); });
      });
    });
  }

  // 加载并挂载 Vue 组件到容器（组件注册名 Plugin_<id>_<key>）
  async function mountComponent(pid, key, container) {
    const compKey = COMP_PREFIX + pid + '_' + key;
    if (!pluginComponents[compKey]) return false;
    if (container.__plugin_mounted) return true;
    try {
      container.__plugin_mounted = true;
      createApp(pluginComponents[compKey]).mount(container);
      nextTick(function () { bindInlineHandlers(container); });
      return true;
    } catch (e) {
      console.error('[plugin-runtime] mount 失败 ' + compKey, e);
      return false;
    }
  }

  async function buildPages(plugin, dir) {
    const pages = Array.isArray(plugin.ui.pages) ? plugin.ui.pages : [];
    if (!pages.length) return;
    const pid = plugin.id;
    const contentArea = document.querySelector('.content-area');
    const navAnchor = document.getElementById('nav-plugins-btn');

    for (const p of pages) {
      const pageId = PAGE_PREFIX + pid + '_' + p.id;
      const compKey = COMP_PREFIX + pid + '_' + p.id;

      let pageEl = document.getElementById('page-' + pageId);
      if (!pageEl) {
        pageEl = document.createElement('div');
        pageEl.id = 'page-' + pageId;
        pageEl.className = 'page';
        contentArea.appendChild(pageEl);
      }

      if (navAnchor) {
        let btn = document.getElementById('nav-btn-' + pageId);
        if (!btn) {
          btn = document.createElement('button');
          btn.id = 'nav-btn-' + pageId;
          btn.className = 'nav-btn plugin-page-btn';
          btn.setAttribute('data-page', pageId);
          btn.setAttribute('title', p.title || p.id);
          btn.innerHTML = '<svg class="nav-icon-svg plugin-page-icon"></svg><span>' + (p.title || p.id) + '</span>';
          navAnchor.insertAdjacentElement('afterend', btn);
          btn.addEventListener('click', function () {
            if (typeof navigateToPage === 'function') navigateToPage(pageId);
          });
          if (p.icon) {
            readText(dir, p.icon).then(function (svg) {
              const ico = btn.querySelector('.plugin-page-icon');
              if (ico && svg) ico.innerHTML = svg;
            }).catch(function () {});
          }
        }
      }

      try {
        if (!pluginComponents[compKey] && p.component) {
          await loadPluginScriptFile(plugin, dir, p.component);
        }
        mountComponent(pid, p.id, pageEl);
      } catch (e) {
        console.error('[plugin-runtime] 页面组件加载失败 ' + compKey, e);
      }
    }
  }

  async function buildCards(plugin, dir) {
    const cards = Array.isArray(plugin.ui.cards) ? plugin.ui.cards : [];
    const pid = plugin.id;
    for (const c of cards) {
      const key = 'card_' + (c.id || c.component);
      try {
        if (c.component) await loadPluginScriptFile(plugin, dir, c.component);
      } catch (e) {
        console.error('[plugin-runtime] 卡片组件加载失败 ' + c.component, e);
        continue;
      }
      if (!c.anchor) continue;
      const slotId = 'plugin-card-' + pid + '-' + (c.id || c.component);
      waitForSelector(c.anchor, function (target) {
        if (target.querySelector('#' + slotId)) return;
        const slot = document.createElement('div');
        slot.id = slotId;
        slot.className = 'plugin-card-slot';
        target.appendChild(slot);
        mountComponent(pid, key, slot);
      }, 30);
    }
  }

  async function buildPet(plugin, dir) {
    const pet = plugin.ui.pet;
    if (!pet || !pet.component) return;
    const pid = plugin.id;
    try {
      await loadPluginScriptFile(plugin, dir, pet.component);
    } catch (e) {
      console.error('[plugin-runtime] 宠物挂件组件加载失败', e);
      return;
    }
    let host = document.getElementById('plugin-pet-layer');
    if (!host) {
      host = document.createElement('div');
      host.id = 'plugin-pet-layer';
      host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:9999;pointer-events:none;';
      document.body.appendChild(host);
    }
    mountComponent(pid, 'pet', host);
  }

  async function buildPlugin(plugin) {
    const dir = plugin.installedDir || '';
    const ui = plugin.ui || {};

    // main：插件主脚本，先进环境，可做任意前端定制
    if (ui.main) {
      try { await loadPluginScriptFile(plugin, dir, ui.main); } catch (e) { console.error('[plugin-runtime] main 脚本失败 ' + plugin.id, e); }
    }
    // style：注入全局样式
    if (ui.style) {
      try {
        const css = await readText(dir, ui.style);
        injectStyle(css, 'plugin-style-' + plugin.id);
      } catch (e) { console.error('[plugin-runtime] style 注入失败 ' + plugin.id, e); }
    }
    // pages / cards / pet（可并行，按需 await）
    const jobs = [];
    jobs.push(buildPages(plugin, dir));
    jobs.push(buildCards(plugin, dir));
    jobs.push(buildPet(plugin, dir));
    await Promise.all(jobs);
  }

  // 重扫前清理所有由插件运行时创建/注入的 UI 与组件，
  // 使卸载插件后按钮/页面/卡片/挂件/样式都能被移除（再按当前已装重建）。
  function cleanupAllRuntimeUI() {
    if (pluginComponents) {
      Object.keys(pluginComponents)
        .filter(function (k) { return k.indexOf('Plugin_') === 0; })
        .forEach(function (k) { delete pluginComponents[k]; });
    }
    document.querySelectorAll('.plugin-page-btn').forEach(function (e) { e.remove(); });
    document.querySelectorAll('[id^="page-plugin_"]').forEach(function (e) { e.remove(); });
    document.querySelectorAll('[id^="plugin-card-"]').forEach(function (e) { e.remove(); });
    document.querySelectorAll('[id^="plugin-style-"]').forEach(function (e) { e.remove(); });
    var pet = document.getElementById('plugin-pet-layer');
    if (pet) pet.remove();
  }

  async function init() {
    cleanupAllRuntimeUI();
    let res;
    try { res = await bridge.invoke('plugin_list'); }
    catch (e) { console.error('[plugin-runtime] 插件列表失败', e); return; }
    await loadPolicies();
    const plugins = (res && res.plugins) ? res.plugins : [];
    for (const pl of plugins) {
      if (pl && pl.ui) {
        try { await buildPlugin(pl); } catch (e) { console.error('[plugin-runtime] buildPlugin 失败 ' + pl.id, e); }
      }
    }
  }

  window.addEventListener('DOMContentLoaded', function () {
    waitForVue(function () { init(); });
  });

  // 暴露重扫入口：插件安装/卸载后可调用，使侧边栏按钮/页面/卡片/挂件即时生效
  reloadPluginUI = init;
})();
