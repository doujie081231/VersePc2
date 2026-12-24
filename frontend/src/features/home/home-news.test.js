// @vitest-environment jsdom
// home-news.test.js — 主页消息卡片：GitHub 版本更新解析、镜像回退与缓存
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildNewsSummary, loadLatestNews } from './home-news.js';

const SAMPLE = {
  version: '2.0.1',
  releaseName: 'v2.0.1',
  releaseDate: '2026-12-16',
  releaseNotes: 'VersePC2 v2.0.1\n\n修复：\n- 整合包导入阶段文案与进度显示更准确\n- 微软账号启动前自动刷新过期令牌\n- 外部文件夹中的版本「打开文件夹」现在会打开实际的外部目录',
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('buildNewsSummary', () => {
  it('取版本号与更新要点，跳过首行标题', () => {
    const news = buildNewsSummary(SAMPLE);
    expect(news.version).toBe('2.0.1');
    expect(news.title).toBe('v2.0.1 更新');
    expect(news.text).toContain('整合包导入阶段文案与进度显示更准确');
    expect(news.date).toBe('2026-12-16');
    expect(news.url).toBe('https://github.com/doujie081231/VersePc2/releases/tag/v2.0.1');
  });

  it('要点过多时只取两条并截断超长文案', () => {
    const news = buildNewsSummary(SAMPLE);
    expect(news.text.split('；').length).toBeLessThanOrEqual(2);
    expect(news.text.length).toBeLessThanOrEqual(72);
  });

  it('缺少版本与正文时返回 null', () => {
    expect(buildNewsSummary(null)).toBeNull();
    expect(buildNewsSummary({})).toBeNull();
  });
});

describe('loadLatestNews', () => {
  it('第一个镜像失败后回退到下一个镜像', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ ok: true, json: async () => SAMPLE });
    vi.stubGlobal('fetch', fetchMock);

    const news = await loadLatestNews();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain('ghproxy.net');
    expect(fetchMock.mock.calls[1][0]).toContain('gh-proxy.com');
    expect(news.version).toBe('2.0.1');
  });

  it('成功结果写入缓存，有效期内不再请求', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => SAMPLE });
    vi.stubGlobal('fetch', fetchMock);

    await loadLatestNews();
    const cached = await loadLatestNews();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cached.title).toBe('v2.0.1 更新');
  });

  it('全部镜像失败时回退到上次缓存', async () => {
    const okFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => SAMPLE });
    vi.stubGlobal('fetch', okFetch);
    await loadLatestNews();

    const failFetch = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', failFetch);
    const news = await loadLatestNews({ force: true });
    expect(failFetch).toHaveBeenCalledTimes(4);
    expect(news.version).toBe('2.0.1');
  });

  it('无缓存且全部失败时返回 null', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await loadLatestNews()).toBeNull();
  });
});
