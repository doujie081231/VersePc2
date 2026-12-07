(() => {
  'use strict';
  window.VerseStartupPersonalize?.dispose?.();
  const KEY = 'versepc_startup_animation_v1';
  const NS = 'http://www.w3.org/2000/svg';
  const bridge = PluginBridge;
  const svg = (tag, attrs = {}) => {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smooth = p => p * p * (3 - 2 * p);
  const number = (v, fallback, lo, hi) => typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;
  const color = (v, fallback) => typeof v === 'string' && /^(#[0-9a-f]{6}|#[0-9a-f]{8}|none)$/i.test(v) ? v : fallback;
  function validateTemplate(raw) {
    if (!raw || raw.format !== 'versepc-startup-animation' || raw.version !== 1) throw Error('这不是受支持的启动动画模板，请使用下方示例模板的格式。');
    if (!Array.isArray(raw.viewBox) || raw.viewBox.length !== 2 || raw.viewBox.some(n => typeof n !== 'number' || !Number.isFinite(n) || n < 16 || n > 2048)) throw Error('模板画布尺寸必须为 16～2048。');
    if (!Array.isArray(raw.layers) || !raw.layers.length || raw.layers.length > 24) throw Error('模板需包含 1～24 个图层。');
    const duration = number(raw.duration, 600, 120, 4000);
    const layers = raw.layers.map(layer => {
      if (layer.type !== 'path' || typeof layer.d !== 'string' || !layer.d.length || layer.d.length > 24000 || !/^[MmLlHhVvCcSsQqTtAaZzEe0-9+.,\s-]+$/.test(layer.d)) throw Error('模板图层必须使用有效的矢量路径。');
      const path = svg('path', { d: layer.d });
      try { if (!Number.isFinite(path.getTotalLength())) throw Error(); } catch { throw Error('模板包含无法绘制的矢量路径。'); }
      if (!Array.isArray(layer.keyframes) || layer.keyframes.length < 2 || layer.keyframes.length > 32) throw Error('每个图层需包含 2～32 个关键帧。');
      let previous = -1;
      const keyframes = layer.keyframes.map(frame => {
        if (typeof frame.time !== 'number' || !Number.isFinite(frame.time) || frame.time < 0 || frame.time > duration || frame.time <= previous) throw Error('模板关键帧的时间须递增，且位于动画时长以内。');
        previous = frame.time;
        return { time: frame.time, x: number(frame.x, 0, -4096, 4096), y: number(frame.y, 0, -4096, 4096), scale: number(frame.scale, 1, .01, 8), rotation: number(frame.rotation, 0, -3600, 3600), opacity: number(frame.opacity, 1, 0, 1), draw: number(frame.draw, 1, 0, 1) };
      });
      const normalized = { type: 'path', d: layer.d, fill: color(layer.fill, 'none'), stroke: color(layer.stroke, 'none'), strokeWidth: number(layer.strokeWidth, 3, .1, 256), keyframes };
      if (normalized.fill === 'none' && normalized.stroke === 'none') throw Error('模板图层需要设置填充颜色或笔画颜色。');
      return normalized;
    });
    return { format: raw.format, version: 1, name: String(raw.name || '自定义动画').slice(0, 60), viewBox: raw.viewBox.slice(), duration, reveal: raw.reveal === 'hexagon' ? 'hexagon' : 'circle', layers };
  }
  function exampleTemplate() {
    const frame = (time, extra = {}) => ({ time, ...extra });
    return {
      format: 'versepc-startup-animation', version: 1, name: '星环 · 描线汇聚', viewBox: [256, 256], duration: 700, reveal: 'circle',
      layers: [
        { type: 'path', d: 'M128 32 A96 96 0 1 1 127.99 32', fill: 'none', stroke: '#9070ff', strokeWidth: 7, keyframes: [frame(0, { rotation: -90, draw: 0, opacity: 0 }), frame(140, { rotation: -65, draw: .16, opacity: 1 }), frame(700, { rotation: 0, draw: 1, opacity: 1 })] },
        { type: 'path', d: 'M92 94 L128 172 L164 94', fill: 'none', stroke: '#ffffff', strokeWidth: 13, keyframes: [frame(0, { y: 20, draw: 0, opacity: 0 }), frame(100, { y: 16, draw: 0, opacity: 1 }), frame(700, { y: 0, draw: 1, opacity: 1 })] }
      ]
    };
  }
  function normalizeConfig(raw) {
    const result = { version: 1, mode: 'default', size: 120, custom: null };
    if (!raw || typeof raw !== 'object') return result;
    result.size = number(raw.size, 120, 96, 320);
    if (raw.custom && raw.custom.type === 'image' && typeof raw.custom.dataUrl === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(raw.custom.dataUrl) && raw.custom.dataUrl.length <= 3500000) {
      const crop = raw.custom.crop && typeof raw.custom.crop === 'object' ? raw.custom.crop : {};
      const sourceDataUrl = typeof raw.custom.sourceDataUrl === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(raw.custom.sourceDataUrl) && raw.custom.sourceDataUrl.length <= 3500000 ? raw.custom.sourceDataUrl : raw.custom.dataUrl;
      result.custom = { type: 'image', name: String(raw.custom.name || '自定义图片').slice(0, 80), dataUrl: raw.custom.dataUrl, sourceDataUrl, crop: { shape: crop.shape === 'circle' ? 'circle' : 'square', feather: crop.shape === 'circle' ? number(crop.feather, 0, 0, 48) : 0 } };
    } else if (raw.custom && raw.custom.type === 'template') {
      result.custom = { type: 'template', name: String(raw.custom.name || raw.custom.template?.name || '自定义动画').slice(0, 80), template: validateTemplate(raw.custom.template) };
    }
    result.mode = raw.mode === 'custom' && result.custom ? 'custom' : 'default';
    return result;
  }
  function sampleFrames(frames, ms) {
    if (ms <= frames[0].time) return frames[0];
    for (let i = 1; i < frames.length; i++) if (ms < frames[i].time) {
      const a = frames[i - 1], b = frames[i], p = smooth((ms - a.time) / (b.time - a.time));
      const value = {};
      for (const key of ['x', 'y', 'scale', 'rotation', 'opacity', 'draw']) value[key] = a[key] + (b[key] - a[key]) * p;
      return value;
    }
    return frames[frames.length - 1];
  }
  function createVisual(host, custom) {
    const root = svg('svg', { viewBox: '0 0 512 512', 'aria-hidden': true });
    root.classList.add('vsa-logo-svg');
    host.replaceChildren(root);
    if (custom?.type === 'image') {
      root.append(svg('image', { href: custom.dataUrl, width: 512, height: 512, preserveAspectRatio: 'xMidYMid meet' }));
      return { duration: 360, reveal: 'circle', update(ms) { root.style.opacity = smooth(clamp(ms / 360, 0, 1)); } };
    }
    if (custom?.type === 'template') {
      const template = custom.template;
      root.setAttribute('viewBox', `0 0 ${template.viewBox[0]} ${template.viewBox[1]}`);
      const entries = template.layers.map(layer => {
        const group = svg('g');
        const path = svg('path', { d: layer.d, fill: layer.fill, stroke: layer.stroke, 'stroke-width': layer.strokeWidth, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        group.append(path); root.append(group);
        const length = path.getTotalLength();
        return { layer, group, path, length };
      });
      return { duration: template.duration, reveal: template.reveal, update(ms) {
        for (const { layer, group, path, length } of entries) {
          const f = sampleFrames(layer.keyframes, ms), cx = template.viewBox[0] / 2, cy = template.viewBox[1] / 2;
          group.setAttribute('transform', `translate(${f.x} ${f.y}) translate(${cx} ${cy}) rotate(${f.rotation}) scale(${f.scale}) translate(${-cx} ${-cy})`);
          group.style.opacity = f.opacity;
          if (layer.stroke !== 'none') { path.style.strokeDasharray = `${length} ${length + 1}`; path.style.strokeDashoffset = length * (1 - f.draw); }
        }
      } };
    }
    const starts = [[0, -360], [-340, 230], [340, 230]];
    const background = svg('g'); root.append(background);
    const faces = [
      ['M256 26 L467 143 256 259 45 143 Z', '#9070ff'],
      ['M45 143 L256 259 256 486 45 370 Z', '#4a2ecc'],
      ['M467 143 L467 370 256 486 256 259 Z', '#5a3edc']
    ].map(([d, fill]) => { const path = svg('path', { d, fill, stroke: fill, 'stroke-width': .6 }); background.append(path); return path; });
    const pen = svg('path', { d: 'M212 208 L256 306 L300 208', fill: 'none', stroke: '#fff', 'stroke-width': 26, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', pathLength: 100 });
    root.append(pen);
    return { duration: 360, reveal: 'hexagon', expand(scale, progress) {
      background.setAttribute('transform', `translate(256 256) scale(${scale}) translate(-256 -256)`);
      background.style.opacity = String(1 - smooth(clamp(progress / 374, 0, 1)));
      background.style.filter = `blur(${24 * smooth(clamp(progress / 300, 0, 1)) / Math.max(scale, 1)}px)`;
    }, update(ms) {
      const progress = clamp(ms / 360, 0, 1), remaining = 1 - smooth(progress);
      faces.forEach((face, i) => { face.setAttribute('transform', `translate(${starts[i][0] * remaining} ${starts[i][1] * remaining})`); face.style.opacity = smooth(clamp(progress / .22, 0, 1)); });
      pen.style.strokeDasharray = '100 101'; pen.style.strokeDashoffset = 100 * (1 - progress); pen.style.opacity = progress === 0 ? 0 : 1;
    } };
  }
  let config = normalizeConfig(null), loaded = false, loadFailed = false, dirty = false, busy = false, disposed = false;
  let section, mountedParent, thumbnail, thumbnailRaf, previewStop, cropStop;
  let replayButton = null, savingPage = false;
  const $ = selector => section?.querySelector(selector);
  function notify(text, error = false) { const status = $('[data-vsa-status]'); if (status) { status.textContent = text; status.classList.toggle('is-error', error); const footer = status.closest('.vsa-bottom'); if (footer) footer.hidden = !text; } }
  function changed() { dirty = true; updateUI(); notify('尚未保存，请点击页面顶部“保存设置”，下次启动生效。'); }
  function updateUI() {
    if (!section) return;
    section.querySelectorAll('[name="vsa-choice"]').forEach(input => { input.checked = input.value === config.mode; input.disabled = busy || !loaded; });
    $('[data-vsa-current]').textContent = config.mode === 'default' ? '当前：默认动画' : '当前：自定义';
    $('[data-vsa-size]').value = String(config.size);
    $('[data-vsa-size-value]').textContent = `${config.size} px`;
    $('[data-vsa-file]').textContent = config.custom ? `${config.custom.type === 'image' ? '图片' : '动画模板'} · ${config.custom.name}${config.custom.type === 'image' ? ` · ${config.custom.crop.shape === 'circle' ? `圆形${config.custom.crop.feather ? ` · 柔边 ${config.custom.crop.feather}px` : ''}` : '正方形'}` : ''}` : '尚未导入，支持透明图片和动画模板。';
    $('[data-vsa-clear]').disabled = busy || !config.custom || !loaded;
    $('[data-vsa-edit-crop]').hidden = busy || !config.custom || config.custom.type !== 'image';
    $('[data-vsa-edit-crop]').disabled = busy || !loaded;
    $('[data-vsa-preview-custom]').disabled = busy || !config.custom || !loaded;
    section.querySelectorAll('[data-vsa-import], [data-vsa-size]').forEach(button => { button.disabled = busy || !loaded; });
    $('[data-vsa-card="default"]').classList.toggle('selected', config.mode === 'default');
    $('[data-vsa-card="custom"]').classList.toggle('selected', config.mode === 'custom');
  }
  function renderThumbnail() {
    cancelAnimationFrame(thumbnailRaf);
    const host = $('[data-vsa-custom-art]');
    if (!host) return;
    if (!config.custom) { host.replaceChildren(); host.classList.add('empty'); host.textContent = '+'; return; }
    host.classList.remove('empty');
    thumbnail = createVisual(host, config.custom); thumbnail.update(thumbnail.duration);
  }
  async function save() {
    if (!loaded || busy) { notify(loaded ? '正在保存，请稍候。' : '启动动画设置尚未读取完成，请稍后重试。', true); return false; }
    busy = true; updateUI();
    try {
      const value = normalizeConfig(config);
      const ok = await bridge.invoke('store_set', { key: KEY, value });
      if (ok !== true) throw Error('配置未能写入，请重试。');
      const stored = await bridge.invoke('store_get', { key: KEY });
      if (JSON.stringify(normalizeConfig(stored)) !== JSON.stringify(value)) throw Error('保存校验失败，请重试。');
      config = value; dirty = false; notify('已保存，下次启动生效。'); return true;
    } catch (error) { notify(`保存失败：${error.message || error}`, true); return false; }
    finally { busy = false; updateUI(); }
  }
  async function resetStartup() {
    if (!loaded || busy) { notify('启动动画设置尚未就绪，请稍后重试。', true); return false; }
    const previous = config, wasDirty = dirty;
    config = { ...normalizeConfig(null), custom: config.custom };
    dirty = true;
    if (!await save()) { config = previous; dirty = wasDirty; renderThumbnail(); updateUI(); return false; }
    renderThumbnail();
    return true;
  }
  function replayNative(button) {
    replayButton = button;
    try { button.click(); } finally { replayButton = null; }
  }
  async function onUnifiedClick(event) {
    const button = event.target.closest?.('button');
    if (!button || button === replayButton || disposed) return;
    const confirmDialog = button.closest('.modal');
    const confirmTitle = confirmDialog?.querySelector('#confirm-dialog-title')?.textContent.trim();
    const confirmMessage = confirmDialog?.querySelector('.modal-body')?.textContent || '';
    if (button.matches('.confirm-ok') && confirmTitle === '重置设置' && confirmMessage.includes('重置个性化设置为默认值')) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (savingPage) return;
      savingPage = true;
      try { if (await resetStartup()) replayNative(button); }
      finally { savingPage = false; }
      return;
    }
    if (!button.closest('#page-settings-personalize .vsa-page-actions')) return;
    const label = button.textContent.trim();
    if (label === '重置默认') {
      if (!loaded || busy || savingPage) { event.preventDefault(); event.stopImmediatePropagation(); notify('请等待启动动画设置就绪后重试。', true); return; }
      // Let the native confirmation appear. Its confirm button resets both settings groups.
    } else if (label === '保存设置') {
      event.preventDefault(); event.stopImmediatePropagation();
      if (savingPage) return;
      savingPage = true;
      try { if (await save()) replayNative(button); }
      finally { savingPage = false; }
    }
  }
  function cropCanvas(source, outputSize, settings, offsetX, offsetY, zoom) {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = outputSize;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const scale = Math.max(outputSize / source.naturalWidth, outputSize / source.naturalHeight) * zoom;
    const drawWidth = source.naturalWidth * scale, drawHeight = source.naturalHeight * scale;
    const xOffset = clamp(offsetX, -(drawWidth - outputSize) / (2 * outputSize), (drawWidth - outputSize) / (2 * outputSize));
    const yOffset = clamp(offsetY, -(drawHeight - outputSize) / (2 * outputSize), (drawHeight - outputSize) / (2 * outputSize));
    context.drawImage(source, (outputSize - drawWidth) / 2 - xOffset * outputSize, (outputSize - drawHeight) / 2 - yOffset * outputSize, drawWidth, drawHeight);
    if (settings.shape === 'circle') {
      const radius = outputSize / 2;
      if (!settings.feather) {
        context.globalCompositeOperation = 'destination-in'; context.fillStyle = '#fff'; context.beginPath(); context.arc(radius, radius, radius, 0, Math.PI * 2); context.fill();
      } else {
        const gradient = context.createRadialGradient(radius, radius, Math.max(0, radius - settings.feather), radius, radius, radius);
        gradient.addColorStop(0, '#fff'); gradient.addColorStop(1, 'transparent');
        context.globalCompositeOperation = 'destination-in'; context.fillStyle = gradient; context.fillRect(0, 0, outputSize, outputSize);
      }
      context.globalCompositeOperation = 'source-over';
    }
    return canvas;
  }

  function openCropEditor(image, fileName, initial = {}) {
    if (cropStop) cropStop();
    const state = { shape: initial.shape === 'circle' ? 'circle' : 'square', feather: initial.shape === 'circle' ? clamp(Number(initial.feather) || 0, 0, 48) : 0, zoom: 1, x: 0, y: 0 };
    const overlay = document.createElement('div'); overlay.className = 'vsa-crop-overlay';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'vsa-crop-title');
    overlay.innerHTML = `<div class="vsa-crop-dialog"><div class="vsa-crop-head"><div><strong id="vsa-crop-title">裁剪图片</strong><span data-crop-filename></span></div><button type="button" data-crop-cancel aria-label="取消裁剪">×</button></div><div class="vsa-crop-workspace"><div class="vsa-crop-preview"><canvas data-crop-canvas width="320" height="320" aria-label="拖动图片调整裁剪区域"></canvas><span data-crop-tip>拖动图片调整取景</span></div><div class="vsa-crop-controls"><fieldset><legend>裁剪形状</legend><div class="vsa-crop-shapes"><button type="button" data-crop-shape="square">正方形</button><button type="button" data-crop-shape="circle">圆形</button></div></fieldset><label class="vsa-crop-range"><span>缩放</span><input data-crop-zoom type="range" min="1" max="3" step="0.01" value="1"><output data-crop-zoom-value>100%</output></label><label class="vsa-crop-range" data-crop-feather-row><span>边缘虚化</span><input data-crop-feather type="range" min="0" max="48" step="1" value="0"><output data-crop-feather-value>0 px</output></label><span class="vsa-crop-note">圆形裁剪支持柔化边缘，所有调整会显示在预览中。</span></div></div><div class="vsa-crop-footer"><button type="button" data-crop-cancel>取消</button><button type="button" class="vsa-primary" data-crop-confirm>使用此裁剪</button></div></div>`;
    document.body.append(overlay);
    const canvas = overlay.querySelector('[data-crop-canvas]'), context = canvas.getContext('2d'), zoom = overlay.querySelector('[data-crop-zoom]'), feather = overlay.querySelector('[data-crop-feather]');
    overlay.querySelector('[data-crop-filename]').textContent = String(fileName || '').slice(0, 100);
    let frame = 0, closed = false, dragging = false, pointer = 0, lastX = 0, lastY = 0;
    const oldFocus = document.activeElement;
    const promise = new Promise(resolve => {
      function render() {
        frame = 0;
        const size = canvas.width;
        context.clearRect(0, 0, size, size);
        const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight) * state.zoom;
        const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
        const limitX = Math.max(0, (width - size) / 2 / size), limitY = Math.max(0, (height - size) / 2 / size);
        state.x = clamp(state.x, -limitX, limitX); state.y = clamp(state.y, -limitY, limitY);
        const x = (size - width) / 2 - state.x * size, y = (size - height) / 2 - state.y * size;
        context.drawImage(image, x, y, width, height);
        if (state.shape === 'circle') {
          const radius = size / 2;
          if (!state.feather) {
            context.globalCompositeOperation = 'destination-in'; context.fillStyle = '#fff'; context.beginPath(); context.arc(radius, radius, radius, 0, Math.PI * 2); context.fill();
          } else {
            const inner = Math.max(0, radius - state.feather * size / 512), gradient = context.createRadialGradient(radius, radius, inner, radius, radius, radius);
            gradient.addColorStop(0, '#fff'); gradient.addColorStop(1, 'transparent'); context.globalCompositeOperation = 'destination-in'; context.fillStyle = gradient; context.fillRect(0, 0, size, size);
          }
          context.globalCompositeOperation = 'source-over';
        }
      }
      const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
      function close(value) { if (closed) return; closed = true; cancelAnimationFrame(frame); overlay.remove(); document.removeEventListener('keydown', onKey); oldFocus?.focus(); if (cropStop === cancel) cropStop = null; resolve(value); }
      function cancel() { close(null); }
      function onKey(event) {
        if (event.key === 'Escape') { event.preventDefault(); cancel(); }
        if (event.key === 'Tab') {
          const controls = [...overlay.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
          if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus(); }
          else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus(); }
        }
      }
      overlay.querySelectorAll('[data-crop-cancel]').forEach(button => button.addEventListener('click', cancel));
      overlay.addEventListener('click', event => { if (event.target === overlay) cancel(); });
      overlay.querySelectorAll('[data-crop-shape]').forEach(button => button.addEventListener('click', () => {
        state.shape = button.dataset.cropShape; if (state.shape !== 'circle') state.feather = 0;
        overlay.querySelectorAll('[data-crop-shape]').forEach(item => item.classList.toggle('active', item === button));
        overlay.querySelector('[data-crop-feather-row]').classList.toggle('is-disabled', state.shape !== 'circle'); feather.disabled = state.shape !== 'circle'; feather.value = String(state.feather);
        overlay.querySelector('[data-crop-feather-value]').textContent = `${state.feather} px`; schedule();
      }));
      zoom.addEventListener('input', () => { state.zoom = Number(zoom.value); overlay.querySelector('[data-crop-zoom-value]').textContent = `${Math.round(state.zoom * 100)}%`; schedule(); });
      feather.addEventListener('input', () => { state.feather = Number(feather.value); overlay.querySelector('[data-crop-feather-value]').textContent = `${state.feather} px`; schedule(); });
      canvas.addEventListener('pointerdown', event => { dragging = true; pointer = event.pointerId; lastX = event.clientX; lastY = event.clientY; canvas.setPointerCapture(pointer); canvas.classList.add('is-dragging'); });
      canvas.addEventListener('pointermove', event => { if (!dragging || event.pointerId !== pointer) return; const rect = canvas.getBoundingClientRect(); state.x -= (event.clientX - lastX) / rect.width; state.y -= (event.clientY - lastY) / rect.height; lastX = event.clientX; lastY = event.clientY; schedule(); });
      const endDrag = event => { if (dragging && event.pointerId === pointer) { dragging = false; canvas.classList.remove('is-dragging'); } };
      canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
      overlay.querySelector('[data-crop-confirm]').addEventListener('click', () => {
        try { const crop = { shape: state.shape, feather: state.shape === 'circle' ? state.feather : 0 }; const result = cropCanvas(image, 512, crop, state.x, state.y, state.zoom).toDataURL('image/png'); if (result.length > 3500000) throw Error('裁剪结果较大，请降低图片细节或尺寸后重试。'); close({ dataUrl: result, crop }); }
        catch (error) { notify(error.message || String(error), true); }
      });
      overlay.querySelectorAll('[data-crop-shape]').forEach(button => button.classList.toggle('active', button.dataset.cropShape === state.shape));
      overlay.querySelector('[data-crop-feather-row]').classList.toggle('is-disabled', state.shape !== 'circle'); feather.disabled = state.shape !== 'circle'; zoom.value = String(state.zoom); feather.value = String(state.feather); overlay.querySelector('[data-crop-feather-value]').textContent = `${state.feather} px`;
      overlay.querySelector('[data-crop-confirm]').focus(); document.addEventListener('keydown', onKey); cropStop = cancel; schedule();
    });
    return promise;
  }

  async function editCurrentCrop() {
    if (config.custom?.type !== 'image') return false;
    const image = new Image(); image.src = config.custom.sourceDataUrl || config.custom.dataUrl; await image.decode();
    const result = await openCropEditor(image, config.custom.name, config.custom.crop);
    if (!result) return false;
    config.custom = { ...config.custom, dataUrl: result.dataUrl, crop: result.crop }; renderThumbnail(); changed(); return true;
  }

  async function importFile(file, kind) {
    if (!file) return false;
    if (file.size > 8 * 1024 * 1024) throw Error('文件过大，请选择 8 MB 以内的文件。');
    if (kind === 'template') {
      let raw; try { raw = JSON.parse(await file.text()); } catch { throw Error('模板不是有效的 JSON 文件。'); }
      const template = validateTemplate(raw);
      config.custom = { type: 'template', name: template.name, template };
    } else {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw Error('请选择 PNG、JPG 或 WebP 图片。');
      const url = URL.createObjectURL(file), image = new Image();
      try {
        image.src = url; await image.decode();
        if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40000000) throw Error('图片尺寸过大或无法读取。');
        const sourceScale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
        const sourceCanvas = document.createElement('canvas'); sourceCanvas.width = Math.max(1, Math.round(image.naturalWidth * sourceScale)); sourceCanvas.height = Math.max(1, Math.round(image.naturalHeight * sourceScale));
        sourceCanvas.getContext('2d').drawImage(image, 0, 0, sourceCanvas.width, sourceCanvas.height);
        const sourceDataUrl = sourceCanvas.toDataURL('image/png');
        if (sourceDataUrl.length > 3500000) throw Error('原图过大，请使用较小尺寸的图片后重试。');
        const result = await openCropEditor(image, file.name);
        if (!result) return false;
        const dataUrl = result.dataUrl;
        if (dataUrl.length > 3500000) throw Error('图片内容较大，请使用更小或更简洁的图片。');
        config.custom = { type: 'image', name: file.name, dataUrl, sourceDataUrl, crop: result.crop };
      } finally { URL.revokeObjectURL(url); }
    }
    config.mode = 'custom'; renderThumbnail(); changed(); return true;
  }
  function preview(custom = null) {
    if (previewStop) previewStop();
    const dialog = document.createElement('div'); dialog.className = 'vsa-preview-overlay'; dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', '启动动画预览');
    dialog.innerHTML = '<div class="vsa-preview-dialog"><div class="vsa-preview-head"><strong>启动动画预览</strong><button type="button" data-preview-close aria-label="关闭预览">×</button></div><div class="vsa-preview-stage"><div class="vsa-preview-page"><div class="vsa-preview-brand">Verse<span>PC2</span></div><div class="vsa-preview-welcome">欢迎回来</div><div class="vsa-preview-version">Minecraft · 准备就绪</div><div class="vsa-preview-launch">▷ 启动游戏</div></div><div class="vsa-preview-mark"></div></div><div class="vsa-preview-foot"><button type="button" data-preview-replay>重新播放</button></div></div>';
    document.body.append(dialog);
    const stage = dialog.querySelector('.vsa-preview-stage'), page = dialog.querySelector('.vsa-preview-page'), mark = dialog.querySelector('.vsa-preview-mark');
    const durationScale = matchMedia('(prefers-reduced-motion: reduce)').matches ? .18 : 1;
    let raf, began = performance.now(), visual, closed = false;
    const previouslyFocused = document.activeElement;
    function start() { began = performance.now(); page.style.opacity = '0'; page.style.clipPath = 'circle(0px at 50% 50%)'; const size = Math.min(config.size, 190); mark.style.cssText = `width:${size}px;height:${size}px;`; visual = createVisual(mark, custom); visual.update(0); }
    function tick(now) {
      if (closed) return;
      const ms = (now - began) / durationScale;
      visual.update(Math.min(ms, visual.duration));
      const reveal = ms - visual.duration - 650;
      if (reveal >= 0) {
        const p = smooth(clamp(reveal / 374, 0, 1)), w = stage.clientWidth, h = stage.clientHeight;
        const initial = mark.clientWidth / 2;
        const radius = visual.reveal === 'hexagon' ? hexCoverRadius(w, h) : Math.hypot(w, h) / 2 + 2;
        const revealRadius = initial + (radius - initial) * p;
        page.style.opacity = String(smooth(clamp(reveal / 110, 0, 1)));
        page.style.filter = `blur(${20 * (1 - smooth(clamp(reveal / 393, 0, 1)))}px)`;
        page.style.clipPath = visual.reveal === 'hexagon' ? hexPolygon(w, h, revealRadius) : `circle(${revealRadius}px at 50% 50%)`;
        visual.expand?.(revealRadius / initial, reveal);
        mark.style.opacity = String(1 - smooth(clamp((reveal - 432) / 180, 0, 1)));
        if (reveal >= 620) { page.style.clipPath = 'none'; page.style.filter = 'none'; mark.style.opacity = '0'; return; }
      }
      raf = requestAnimationFrame(tick);
    }
    function close() { closed = true; cancelAnimationFrame(raf); dialog.remove(); document.removeEventListener('keydown', keys); previouslyFocused?.focus(); previewStop = null; }
    function keys(event) {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') { const buttons = [...dialog.querySelectorAll('button')]; if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1).focus(); } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0].focus(); } }
    }
    dialog.querySelector('[data-preview-close]').addEventListener('click', close);
    dialog.querySelector('[data-preview-replay]').addEventListener('click', () => { cancelAnimationFrame(raf); start(); raf = requestAnimationFrame(tick); });
    dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
    document.addEventListener('keydown', keys); previewStop = close;
    start(); raf = requestAnimationFrame(tick); dialog.querySelector('[data-preview-close]').focus();
  }
  function downloadExample() {
    const blob = new Blob([JSON.stringify(exampleTemplate(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = '星环-启动动画.vpcanim.json'; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  function mount(parent) {
    if (section?.isConnected && mountedParent === parent) return;
    section?.remove();
    section = document.createElement('section'); section.id = 'versepc-startup-personalize'; section.className = 'vsa-settings'; section.setAttribute('aria-label', '启动动画');
    section.innerHTML = `
      <div class="vsa-heading"><div><h3>启动动画</h3><p>选择启动时的 Logo，保持透明背景与平滑的主页过渡。</p></div><span data-vsa-current>当前：默认动画</span></div>
      <div class="vsa-options" role="radiogroup" aria-label="启动动画类型">
        <div class="vsa-card" data-vsa-card="default"><label class="vsa-choice"><input type="radio" name="vsa-choice" value="default" checked><span>默认动画</span><small>原有 Logo</small></label><div class="vsa-art vsa-default-art" data-vsa-default-art></div><button type="button" data-vsa-preview-default>预览默认动画</button></div>
        <div class="vsa-card" data-vsa-card="custom"><label class="vsa-choice"><input type="radio" name="vsa-choice" value="custom"><span>自定义</span><small>图片 / 动画模板</small></label><div class="vsa-art empty" data-vsa-custom-art>+</div><p data-vsa-file>尚未导入，支持透明图片和动画模板。</p><div class="vsa-import-actions"><button type="button" data-vsa-import="image">导入图片</button><button type="button" data-vsa-import="template">导入动画模板</button></div><div class="vsa-inline-actions"><button type="button" data-vsa-preview-custom>预览自定义</button><button type="button" data-vsa-edit-crop hidden>裁剪 / 虚化</button><button type="button" data-vsa-clear>清除</button></div></div>
      </div>
      <div class="vsa-size-row"><label for="vsa-size">启动 Logo 大小</label><input id="vsa-size" data-vsa-size type="range" min="96" max="320" step="8" value="120"><span data-vsa-size-value>120 px</span></div>
      <div class="vsa-help">图片支持 PNG、JPG、WebP，推荐透明 PNG。动画模板使用 JSON 文件。<button type="button" data-vsa-example>下载示例模板</button></div>
      <div class="vsa-bottom"><div data-vsa-status role="status" aria-live="polite">正在读取设置…</div></div>
      <input type="file" data-vsa-file-image accept="image/png,image/jpeg,image/webp" hidden><input type="file" data-vsa-file-template accept=".json,.vpcanim,application/json" hidden>
    `;
    parent.prepend(section); mountedParent = parent;
    const defaultVisual = createVisual($('[data-vsa-default-art]'), null); defaultVisual.update(360);
    section.querySelectorAll('[name="vsa-choice"]').forEach(input => input.addEventListener('change', () => {
      if (input.value === 'custom' && !config.custom) { updateUI(); notify('请先导入图片或动画模板。'); return; }
      config.mode = input.value; changed();
    }));
    section.querySelectorAll('[data-vsa-import]').forEach(button => button.addEventListener('click', () => $(`[data-vsa-file-${button.dataset.vsaImport}]`).click()));
    $('[data-vsa-edit-crop]').addEventListener('click', async () => { try { await editCurrentCrop(); } catch (error) { notify(error.message || String(error), true); } });
    for (const kind of ['image', 'template']) $(`[data-vsa-file-${kind}]`).addEventListener('change', async event => {
      try { await importFile(event.target.files[0], kind); } catch (error) { notify(error.message || String(error), true); } finally { event.target.value = ''; }
    });
    $('[data-vsa-size]').addEventListener('input', event => { config.size = Number(event.target.value); changed(); });
    $('[data-vsa-clear]').addEventListener('click', () => { config.custom = null; config.mode = 'default'; renderThumbnail(); changed(); });
    $('[data-vsa-example]').addEventListener('click', downloadExample);
    $('[data-vsa-preview-default]').addEventListener('click', () => preview(null));
    $('[data-vsa-preview-custom]').addEventListener('click', () => preview(config.custom));
    renderThumbnail(); updateUI(); notify(loadFailed ? '设置读取失败，请重新打开应用后再试。' : loaded && dirty ? '尚未保存，请点击页面顶部“保存设置”，下次启动生效。' : '', loadFailed);
  }
  function findPage() { const parent = document.querySelector('#page-settings-personalize .settings-container'); if (parent) mount(parent); }
  function placePersonalizeActions() {
    const page = document.querySelector('#page-settings-personalize');
    const heading = page?.querySelector('.page-header');
    const actions = page?.querySelector('.settings-container > .form-actions');
    if (!heading || !actions) return;
    let target = heading.querySelector(':scope > .vsa-page-actions');
    if (!target) {
      target = document.createElement('div');
      target.className = 'vsa-page-actions';
      target.setAttribute('aria-label', '个性化设置操作');
      heading.append(target);
    }
    for (const button of actions.querySelectorAll('button')) target.append(button);
    actions.classList.add('vsa-actions-moved');
  }
  let queued = false;
  const observer = new MutationObserver(() => { if (queued || disposed) return; queued = true; queueMicrotask(() => { queued = false; if (!disposed) { findPage(); placePersonalizeActions(); } }); });
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('click', onUnifiedClick, true);
  findPage(); placePersonalizeActions();
  bridge.invoke('store_get', { key: KEY }).then(raw => { if (disposed) return; try { config = normalizeConfig(raw); } catch { config = normalizeConfig(null); } loaded = true; renderThumbnail(); updateUI(); notify(''); }).catch(() => { if (disposed) return; loadFailed = true; updateUI(); notify('设置读取失败，请重新打开应用后再试。', true); });
  // A local diagnostic may exercise this module without opening the native file picker.
  window.VerseStartupPersonalize = { get ready() { return loaded; }, get config() { return structuredClone(config); }, validateTemplate, exampleTemplate, normalizeConfig, importFile, openCropEditor, cropCanvas, save, resetStartup, preview, refresh: findPage, dispose() { disposed = true; observer.disconnect(); document.removeEventListener('click', onUnifiedClick, true); previewStop?.(); cropStop?.(); section?.remove(); cancelAnimationFrame(thumbnailRaf); } };
  function hexPolygon(w, h, radius) { return `polygon(${[[0,-230/256],[211/256,-113/256],[211/256,114/256],[0,230/256],[-211/256,114/256],[-211/256,-113/256]].map(([x,y]) => `${w/2+x*radius}px ${h/2+y*radius}px`).join(',')})`; }
  function hexCoverRadius(w, h) {
    const vertices = [[0,-230/256],[211/256,-113/256],[211/256,114/256],[0,230/256],[-211/256,114/256],[-211/256,-113/256]], corners = [[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]];
    let radius = 1;
    vertices.forEach((a, i) => { const b = vertices[(i+1)%vertices.length], x = b[0]-a[0], y = b[1]-a[1], denominator = x*a[1]-y*a[0]; for (const point of corners) radius = Math.max(radius, (x*point[1]-y*point[0])/denominator); });
    return radius+3;
  }
})();
