// @vitest-environment jsdom
// fancy-launch-ui.test.js — 默认模式启动按钮的阶段/进度指示
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isFancyHome,
  fancyLaunchStart,
  fancyLaunchStep,
  fancyLaunchProgress,
  fancyLaunchFail,
  fancyLaunchFinish,
} from './fancy-launch-ui.js';

function setupDom() {
  document.body.className = '';
  document.body.innerHTML = `
    <div class="pvp-launch-box">
      <button id="pvp-launch-btn" class="pvp-launch-btn">
        <span>启动 1.21.1</span>
        <span class="pvp-launch-text">
          <strong id="pvp-launch-title">启动 1.21.1</strong>
          <small id="pvp-launch-sub">VersePC2 · 原版</small>
        </span>
      </button>
    </div>`;
}

beforeEach(() => {
  setupDom();
  vi.useRealTimers();
});

describe('fancy-launch-ui', () => {
  it('isFancyHome 跟随 body.home-fancy-active', () => {
    expect(isFancyHome()).toBe(false);
    document.body.classList.add('home-fancy-active');
    expect(isFancyHome()).toBe(true);
  });

  it('启动时切换标题、进入启动中状态', () => {
    fancyLaunchStart();
    const btn = document.getElementById('pvp-launch-btn');
    expect(btn.classList.contains('is-launching')).toBe(true);
    expect(document.getElementById('pvp-launch-title').textContent).toBe('正在启动');
    expect(document.getElementById('pvp-launch-sub').textContent).toBe('准备启动 0%');
    expect(btn.style.getPropertyValue('--launch-progress')).toBe('0');
  });

  it('阶段文案与进度同步到副标题与进度变量', () => {
    fancyLaunchStart();
    fancyLaunchStep('正在检测 Java 环境...');
    fancyLaunchProgress(35);
    const btn = document.getElementById('pvp-launch-btn');
    expect(document.getElementById('pvp-launch-sub').textContent).toBe('正在检测 Java 环境 35%');
    expect(btn.style.getPropertyValue('--launch-progress')).toBe('35');
  });

  it('结束后恢复原始文案与进度', () => {
    fancyLaunchStart();
    fancyLaunchStep('正在启动 Minecraft');
    fancyLaunchProgress(95);
    fancyLaunchFinish();
    const btn = document.getElementById('pvp-launch-btn');
    expect(btn.classList.contains('is-launching')).toBe(false);
    expect(document.getElementById('pvp-launch-title').textContent).toBe('启动 1.21.1');
    expect(document.getElementById('pvp-launch-sub').textContent).toBe('VersePC2 · 原版');
    expect(btn.style.getPropertyValue('--launch-progress')).toBe('0');
  });

  it('失败时显示失败态，数秒后自动复原', () => {
    vi.useFakeTimers();
    fancyLaunchStart();
    fancyLaunchFail();
    expect(document.getElementById('pvp-launch-title').textContent).toBe('启动失败');
    vi.advanceTimersByTime(4000);
    expect(document.getElementById('pvp-launch-title').textContent).toBe('启动 1.21.1');
    vi.useRealTimers();
  });
});
