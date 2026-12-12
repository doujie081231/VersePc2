<script setup>
// DownloadDock.vue — 全局下载浮窗（对齐 VerseApp DownloadDock，尺寸按桌面窗口放大）
// 最小化态：底部居中胶囊（进度条 + 总进度 + 下载图标）
// 展开态：随窗口自适应的悬浮窗，可拖动顶部横杠移动，任务卡可展开看详细进度
import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { dlManager } from '../features/versions/custom-download-tasks.js';

const tasks = ref([]);
const expanded = ref(false);
const windowEl = ref(null);
const pos = reactive({ x: 0, y: 0, w: 360, h: 500, ready: false });
const openIds = reactive(new Set());

let unsubscribe = null;
let dragging = null;
let moved = false;

unsubscribe = dlManager.subscribe((snap) => {
  tasks.value = snap;
});

watch(
  () => tasks.value.length,
  (len) => {
    if (!len) expanded.value = false;
  }
);

const TYPE_LABEL = {
  mod: '模组',
  modpack: '整合包',
  version: '游戏版本',
  java: 'Java',
  other: '文件',
};

const STATUS_LABEL = {
  downloading: '下载中',
  cancelling: '取消中',
  completed: '已完成',
  failed: '失败',
};

const current = computed(
  () => tasks.value.find((t) => t.status === 'downloading') || tasks.value[0] || null
);

/** 多任务按字节加权；没有总量时按百分比平均 */
const overallPct = computed(() => {
  if (!tasks.value.length) return 0;
  let done = 0;
  let total = 0;
  tasks.value.forEach((t) => {
    if (t.total > 0 && t.downloaded > 0) {
      done += t.downloaded;
      total += t.total;
    } else {
      done += Math.max(0, Math.min(100, t.progress || 0)) / 100;
      total += 1;
    }
  });
  return total > 0 ? Math.round((done / total) * 100) : 0;
});

const pillPct = computed(() => {
  if (!current.value) return 0;
  return Math.round(Math.max(0, Math.min(100, current.value.progress || 0)));
});

const windowStyle = computed(() => {
  if (!pos.ready) {
    return { left: 'calc(50% - 180px)', bottom: '16px' };
  }
  return { left: `${pos.x}px`, top: `${pos.y}px` };
});

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function pct(value) {
  return Math.round(Math.max(0, Math.min(100, value || 0)));
}

function measure() {
  const el = windowEl.value;
  if (!el) return false;
  pos.w = el.offsetWidth || pos.w;
  pos.h = el.offsetHeight || pos.h;
  return true;
}

function resetPosition() {
  if (!measure()) return;
  pos.x = Math.max(0, (window.innerWidth - pos.w) / 2);
  pos.y = Math.max(0, window.innerHeight - 16 - pos.h);
  pos.ready = true;
}

async function expand() {
  if (!tasks.value.length) return;
  expanded.value = true;
  await nextTick();
  if (moved) {
    measure();
    clampIntoView();
  } else {
    resetPosition();
  }
}

function collapse() {
  expanded.value = false;
}

function isOpen(id) {
  return openIds.has(id);
}

function toggleDetail(id) {
  if (openIds.has(id)) openIds.delete(id);
  else openIds.add(id);
}

function visibleFiles(task) {
  return (task.files || []).slice(0, 8);
}

function extraFiles(task) {
  return Math.max(0, (task.files || []).length - 8);
}

function sizeText(task) {
  if (task.total > 0) return `${formatBytes(task.downloaded)} / ${formatBytes(task.total)}`;
  if (task.downloaded > 0) return formatBytes(task.downloaded);
  return '—';
}

function startDrag(event) {
  if (event.button !== 0) return;
  if (event.target.closest('.dl-icon-btn')) return;
  const el = windowEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  pos.x = rect.left;
  pos.y = rect.top;
  pos.w = rect.width;
  pos.h = rect.height;
  pos.ready = true;
  dragging = {
    sx: event.clientX,
    sy: event.clientY,
    px: rect.left,
    py: rect.top,
  };
  window.addEventListener('pointermove', onDrag);
  window.addEventListener('pointerup', stopDrag);
  event.preventDefault();
}

function onDrag(event) {
  if (!dragging) return;
  pos.x = clamp(dragging.px + event.clientX - dragging.sx, 0, window.innerWidth - pos.w);
  pos.y = clamp(dragging.py + event.clientY - dragging.sy, 0, window.innerHeight - pos.h);
  moved = true;
}

function stopDrag() {
  dragging = null;
  window.removeEventListener('pointermove', onDrag);
  window.removeEventListener('pointerup', stopDrag);
}

function clampIntoView() {
  pos.x = clamp(pos.x, 0, Math.max(0, window.innerWidth - pos.w));
  pos.y = clamp(pos.y, 0, Math.max(0, window.innerHeight - pos.h));
}

function onResize() {
  if (!pos.ready) return;
  if (!moved) {
    resetPosition();
    return;
  }
  measure();
  clampIntoView();
}

function taskPct(task) {
  return pct(task.progress);
}

function removeOrCancel(task) {
  if (task.status === 'downloading' || task.status === 'cancelling') {
    dlManager.cancel(task.id);
  } else {
    dlManager.remove(task.id);
  }
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  if (bytes >= 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return bytes + ' B';
}

onMounted(() => {
  window.addEventListener('resize', onResize);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  window.removeEventListener('pointermove', onDrag);
  window.removeEventListener('pointerup', stopDrag);
  if (unsubscribe) unsubscribe();
});
</script>

<template>
  <div class="dl-dock-root">
    <Transition name="dl-fade">
      <div v-if="expanded" class="dl-dock-backdrop" @click="collapse"></div>
    </Transition>

    <div class="dl-pill-slot">
      <Transition name="dl-pop">
        <div v-if="tasks.length && !expanded" class="dl-pill" @click="expand">
          <div class="dl-pill-track">
            <div class="dl-pill-fill" :style="{ width: pillPct + '%' }"></div>
          </div>
          <span class="dl-pill-pct">{{ overallPct }}%</span>
          <svg class="dl-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20 16.6A4.5 4.5 0 0017.5 8h-1.1A7 7 0 104 14.9" />
            <path d="M12 12v7" />
            <path d="M9 16l3 3 3-3" />
          </svg>
        </div>
      </Transition>
    </div>

    <Transition name="dl-pop">
      <div
        v-if="expanded && tasks.length"
        ref="windowEl"
        class="dl-window"
        :style="windowStyle"
        @click.stop>
        <div class="dl-window-head" @pointerdown="startDrag">
          <span class="dl-window-title">⠿ 下载任务</span>
          <button class="dl-icon-btn" type="button" aria-label="最小化" @click="collapse">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </div>
        <div class="dl-window-list">
          <div v-for="task in tasks" :key="task.id" class="dl-task-card" :class="{ 'is-open': isOpen(task.id) }">
            <div class="dl-task-head" @click="toggleDetail(task.id)">
              <button class="dl-icon-btn dl-task-cancel" type="button" :aria-label="task.status === 'downloading' ? '取消下载' : '移除任务'" @click.stop="removeOrCancel(task)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
              <div class="dl-task-main">
                <div class="dl-task-title" :title="task.name">{{ task.name }}</div>
                <template v-if="task.status === 'completed'">
                  <div class="dl-task-wait">下载完成，待安装</div>
                </template>
                <template v-else>
                  <div class="dl-task-track">
                    <div class="dl-task-fill" :class="{ failed: task.status === 'failed' }" :style="{ width: taskPct(task) + '%' }"></div>
                  </div>
                  <div class="dl-task-meta">
                    <span>{{ taskPct(task) }}%</span>
                    <span v-if="task.speed > 0">{{ formatBytes(task.speed) }}/s</span>
                    <span v-if="task.status === 'failed'" class="dl-task-fail">{{ task.message || '下载失败' }}</span>
                  </div>
                </template>
              </div>
              <svg class="dl-task-chevron" :class="{ open: isOpen(task.id) }" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </div>

            <div v-if="isOpen(task.id)" class="dl-task-detail">
              <div class="dl-detail-grid">
                <span>类型</span><span>{{ TYPE_LABEL[task.type] || '文件' }}</span>
                <span>状态</span><span>{{ STATUS_LABEL[task.status] || task.status }}</span>
                <span>已下载</span><span>{{ sizeText(task) }}</span>
                <span>速度</span><span>{{ task.speed ? formatBytes(task.speed) + '/s' : '—' }}</span>
                <template v-if="task.message">
                  <span>信息</span><span class="dl-detail-ellipsis" :title="task.message">{{ task.message }}</span>
                </template>
              </div>

              <div v-if="task.stageHistory && task.stageHistory.length" class="dl-stage-list">
                <div v-for="(stage, index) in task.stageHistory" :key="index" class="dl-stage-row">
                  <span class="dl-stage-name" :title="stage.message || ''">{{ stage.stage || '阶段 ' + (index + 1) }}</span>
                  <div class="dl-stage-track">
                    <div class="dl-stage-fill" :style="{ width: pct(stage.progress) + '%' }"></div>
                  </div>
                  <span class="dl-stage-pct">{{ pct(stage.progress) }}%</span>
                </div>
              </div>

              <div v-else-if="task.files && task.files.length" class="dl-file-list">
                <div v-for="(file, index) in visibleFiles(task)" :key="index" class="dl-file-row">
                  <span class="dl-file-name" :title="file.name || ''">{{ file.name }}</span>
                  <span class="dl-file-pct">{{ pct(file.progress) }}%</span>
                </div>
                <div v-if="extraFiles(task)" class="dl-file-more">还有 {{ extraFiles(task) }} 个文件</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.dl-dock-root {
  --dl-purple: #7c3aed;
  --dl-track: #dddde5;
  position: fixed;
  inset: 0;
  z-index: 950;
  pointer-events: none;
}

:global([data-theme='dark']) .dl-dock-root {
  --dl-purple: #ab47bc;
  --dl-track: #2e2e2e;
}

.dl-dock-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.2);
  pointer-events: auto;
}

.dl-pill-slot {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  pointer-events: none;
}

.dl-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 18px;
  background: var(--bg-card, #fafafa);
  border: 1px solid var(--border, rgba(0, 0, 0, 0.1));
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14);
  cursor: pointer;
  pointer-events: auto;
}

.dl-pill-track {
  width: clamp(120px, 13vw, 200px);
  height: 10px;
  border-radius: 999px;
  background: var(--dl-track);
  overflow: hidden;
}

.dl-pill-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--dl-purple);
  transition: width 0.32s cubic-bezier(0.4, 0, 0.2, 1);
}

.dl-pill-pct {
  min-width: 32px;
  text-align: right;
  font-size: 12px;
  color: var(--text-secondary, #4a4a4a);
}

.dl-pill-icon {
  width: 20px;
  height: 20px;
  flex: none;
  color: var(--text-secondary, #4a4a4a);
}

.dl-window {
  position: absolute;
  width: clamp(320px, 24vw, 400px);
  height: clamp(380px, calc(100vh - 160px), 620px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 20px;
  background: var(--bg-secondary, #f5f5f7);
  border: 1px solid var(--border, rgba(0, 0, 0, 0.1));
  box-shadow: 0 20px 44px rgba(0, 0, 0, 0.35);
  pointer-events: auto;
}

.dl-window-head {
  display: flex;
  align-items: center;
  padding: 8px 8px 2px 14px;
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.dl-window-head:active {
  cursor: grabbing;
}

.dl-window-title {
  flex: 1;
  font-size: 13px;
  color: var(--text-primary, #1a1a1a);
}

.dl-icon-btn {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--text-secondary, #4a4a4a);
  cursor: pointer;
}

.dl-icon-btn:hover {
  background: var(--bg-hover, rgba(0, 0, 0, 0.06));
}

.dl-icon-btn svg {
  width: 18px;
  height: 18px;
}

.dl-window-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 8px 8px;
}

.dl-task-card {
  margin: 4px 0;
  padding: 10px;
  border-radius: 18px;
  background: var(--bg-card, #fafafa);
}

.dl-task-head {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
}

.dl-task-cancel {
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: 8px;
}

.dl-task-cancel svg {
  width: 16px;
  height: 16px;
}

.dl-task-main {
  flex: 1;
  min-width: 0;
}

.dl-task-title {
  font-size: 12px;
  color: var(--text-primary, #1a1a1a);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dl-task-wait {
  margin-top: 3px;
  font-size: 11px;
  color: var(--dl-purple);
}

.dl-task-track {
  height: 8px;
  margin: 4px 0;
  border-radius: 999px;
  background: var(--dl-track);
  overflow: hidden;
}

.dl-task-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--dl-purple);
  transition: width 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}

.dl-task-fill.failed {
  background: var(--red, #dc2626);
}

.dl-task-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--text-muted, #8a8a8a);
}

.dl-task-fail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--red, #dc2626);
}

.dl-task-chevron {
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--text-muted, #8a8a8a);
  transition: transform 0.18s ease;
}

.dl-task-chevron.open {
  transform: rotate(180deg);
}

.dl-task-detail {
  display: block;
  margin-top: 8px;
  padding: 8px 0 0;
  background: transparent;
  border-top: 1px solid var(--border, rgba(0, 0, 0, 0.08));
}

.dl-detail-grid {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 12px;
  font-size: 11px;
}

.dl-detail-grid > span:nth-child(odd) {
  color: var(--text-muted, #8a8a8a);
}

.dl-detail-grid > span:nth-child(even) {
  color: var(--text-secondary, #4a4a4a);
  text-align: right;
}

.dl-detail-ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dl-stage-list,
.dl-file-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dl-stage-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}

.dl-stage-name {
  flex: 0 0 auto;
  max-width: 40%;
  color: var(--text-secondary, #4a4a4a);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dl-stage-track {
  flex: 1;
  height: 4px;
  border-radius: 999px;
  background: var(--dl-track);
  overflow: hidden;
}

.dl-stage-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--dl-purple);
}

.dl-stage-pct {
  flex: none;
  min-width: 30px;
  text-align: right;
  color: var(--text-muted, #8a8a8a);
}

.dl-file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--text-secondary, #4a4a4a);
}

.dl-file-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dl-file-pct {
  flex: none;
  color: var(--text-muted, #8a8a8a);
}

.dl-file-more {
  font-size: 10px;
  color: var(--text-muted, #8a8a8a);
}

.dl-fade-enter-active,
.dl-fade-leave-active {
  transition: opacity 0.18s ease;
}

.dl-fade-enter-from,
.dl-fade-leave-to {
  opacity: 0;
}

.dl-pop-enter-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.dl-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.dl-pop-enter-from,
.dl-pop-leave-to {
  opacity: 0;
  transform: scale(0.92);
}
</style>
