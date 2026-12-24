/* home-news.js — 主页右下角消息卡片：拉取 GitHub 上的版本更新内容
 * 数据源：仓库根目录 update.json 的 releaseNotes（发布时写入的更新正文）
 * 镜像顺序：ghproxy.net → gh-proxy.com → ghfast.top → 直连 raw.githubusercontent.com
 * 结果缓存 1 小时；全部镜像失败时回退到上次缓存，没缓存则返回 null 由调用方保留占位文案
 */

const RAW_URL = 'https://raw.githubusercontent.com/doujie081231/VersePc2/main/update.json';
const REPO = 'doujie081231/VersePc2';
// 国内访问 GitHub 不稳定，按可用性排序依次尝试（ghfast.top 当前偶发证书错误，放最后）
const MIRRORS = ['https://ghproxy.net/', 'https://gh-proxy.com/', 'https://ghfast.top/', ''];
const CACHE_KEY = 'versepc_home_news_cache';
const CACHE_TTL = 60 * 60 * 1000;
const FETCH_TIMEOUT = 8000;
const MAX_ITEMS = 2;
const MAX_TEXT_LENGTH = 72;

async function fetchJson(url) {
  var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = null;
  if (ctrl) timer = setTimeout(function () { ctrl.abort(); }, FETCH_TIMEOUT);
  try {
    var opts = { method: 'GET', credentials: 'omit', cache: 'no-store' };
    if (ctrl) opts.signal = ctrl.signal;
    var res = await fetch(url, opts);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 把 update.json 转成消息卡片文案。
 * @param {any} data update.json 解析结果
 * @returns {{ version: string, date: string, title: string, text: string, url: string } | null}
 */
export function buildNewsSummary(data) {
  if (!data || typeof data !== 'object') return null;
  var version = String(data.version || '').replace(/^v/i, '').trim();
  var notes = String(data.releaseNotes || '').trim();
  if (!version && !notes) return null;

  var lines = notes.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
  // 首行通常是「VersePC2 v2.0.1」标题，不作为要点展示
  var bullets = lines
    .filter(function (l) { return !/^verse\s*pc2?\s*v/i.test(l) && !/^-{3,}$/.test(l); })
    .map(function (l) { return l.replace(/^[-*•]\s*/, '').trim(); })
    .filter(Boolean);
  if (!bullets.length) bullets = lines;

  var picked = bullets.slice(0, MAX_ITEMS);
  var text = picked.join('；');
  if (text.length > MAX_TEXT_LENGTH) text = text.slice(0, MAX_TEXT_LENGTH - 1) + '…';

  return {
    version: version,
    date: String(data.releaseDate || ''),
    title: version ? 'v' + version + ' 更新' : '版本更新',
    text: text || '已发布新版本，点击查看更新内容。',
    url: version
      ? 'https://github.com/' + REPO + '/releases/tag/v' + version
      : 'https://github.com/' + REPO + '/releases'
  };
}

function readCache() {
  try {
    var raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    var obj = JSON.parse(raw);
    if (!obj || !obj.news || typeof obj.news !== 'object') return null;
    return obj;
  } catch (e) {
    return null;
  }
}

function writeCache(news) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), news: news })); } catch (e) {}
}

/**
 * 拉取最新版本更新内容（带镜像回退与缓存）。
 * @param {{ force?: boolean }} [options] force=true 时忽略缓存有效期
 * @returns {Promise<{ version: string, date: string, title: string, text: string, url: string } | null>}
 */
export async function loadLatestNews(options) {
  options = options || {};
  var cached = readCache();
  if (!options.force && cached && Date.now() - cached.at < CACHE_TTL) return cached.news;

  for (var i = 0; i < MIRRORS.length; i++) {
    try {
      var data = await fetchJson(MIRRORS[i] + RAW_URL);
      var news = buildNewsSummary(data);
      if (news) {
        writeCache(news);
        return news;
      }
    } catch (e) { /* 换下一个镜像 */ }
  }
  return cached ? cached.news : null;
}
