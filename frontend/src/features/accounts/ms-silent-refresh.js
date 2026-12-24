// ms-silent-refresh.js — 启动时静默续期已过期的微软账号
// 与 PCL2 行为一致：用保存的 refreshToken 自动续期，用户不需要每次重新登录。
// 只在后台跑一次，失败也不打扰（保留账号，启动/皮肤等操作仍会各自重试）。
import { API } from '../../core/api.js';

let _done = false;

export async function refreshExpiredMsAccountsOnce() {
  if (_done) return;
  _done = true;
  try {
    const res = await API.refreshExpiredMsAccounts();
    if (!res || !res.success) return;
    if (res.updated > 0) {
      // 续期成功：重新渲染账号列表，让头像/皮肤用上新的 MC 令牌
      const m = await import('./accounts-list.js');
      await m.loadAccounts();
    }
    if (Array.isArray(res.failed) && res.failed.length) {
      console.warn('[Auth] 部分微软账号静默续期失败:', res.failed);
    }
  } catch (e) {
    // 网络异常等场景静默忽略，启动流程不受影响
  }
}
