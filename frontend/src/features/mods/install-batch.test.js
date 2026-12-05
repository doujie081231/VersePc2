// @vitest-environment jsdom
// install-batch.test.js — 模组下载弹窗轮询任务隔离测试
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { updates, getModDownloadStatus } = vi.hoisted(() => ({
  updates: [],
  getModDownloadStatus: vi.fn(),
}));

vi.mock('../../core/api.js', () => ({ API: { getModDownloadStatus } }));
vi.mock('../misc/ui-components.js', () => ({ showToast: vi.fn() }));
vi.mock('../misc/custom-select.js', () => ({ getCustomSelectValue: () => '' }));
vi.mock('../../core/lazy-loaders.js', () => ({ requestLazyLoad: vi.fn() }));
vi.mock('../versions/custom-download.js', () => ({
  dlManager: {
    add: vi.fn(),
    update: vi.fn((id, patch) => updates.push({ id, ...patch })),
    remove: vi.fn(),
  },
}));
vi.mock('./detail-state.js', () => ({ modDetailState: { data: null } }));
vi.mock('./chinese-names.js', () => ({
  formatModNameWithChinese: (slug, title) => title || slug,
  getModChineseName: () => '',
}));
vi.mock('./install-state.js', () => ({ S: {} }));
vi.mock('./install-paths.js', () => ({ resolveModSavePath: vi.fn() }));

import { appState } from '../../core/app-state.js';
import { showModDownloadModal } from './install-batch.js';

beforeEach(() => {
  vi.useFakeTimers();
  updates.length = 0;
  getModDownloadStatus.mockReset();
  appState.modDownloadPollTimers.forEach((t) => clearTimeout(t));
  appState.modDownloadPollTimers = [];
});

afterEach(() => {
  appState.modDownloadPollTimers.forEach((t) => clearTimeout(t));
  appState.modDownloadPollTimers = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('showModDownloadModal', () => {
  it('同时下载多个文件时各自轮询，互不清除定时器', async () => {
    getModDownloadStatus.mockResolvedValue({ status: 'completed', progress: 100, message: '下载完成' });

    showModDownloadModal('a.jar', 's1');
    showModDownloadModal('b.jar', 's2');

    await vi.advanceTimersByTimeAsync(1000);

    expect(updates.some((u) => u.id === 'mod-s1' && u.status === 'completed')).toBe(true);
    expect(updates.some((u) => u.id === 'mod-s2' && u.status === 'completed')).toBe(true);
  });

  it('会话失效后标记失败并停止轮询', async () => {
    getModDownloadStatus.mockResolvedValue({ status: 'unknown' });

    showModDownloadModal('a.jar', 's3');
    await vi.advanceTimersByTimeAsync(4000);

    expect(updates.some((u) => u.id === 'mod-s3' && u.status === 'failed')).toBe(true);
  });
});
