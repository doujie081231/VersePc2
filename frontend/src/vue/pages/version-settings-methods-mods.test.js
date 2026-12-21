// @vitest-environment jsdom
// version-settings-methods-mods.test.js — 版本设置「模组」页的启停方向与反馈
//
// 锁住一个真实 bug：toggleMod 把 mod.disabled 取反后当成 enabled 传给后端，
// 结果点「禁用」发的是启用、点「启用」发的是禁用，两端目标状态都对不上，
// 文件不会发生任何改名，按钮也就一直停在原状态。

import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ toggleMod: vi.fn() }));
const ui = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock('../../core/api.js', () => ({ API: api }));
vi.mock('../../features/misc/ui-components.js', () => ({ showToast: ui.showToast, showConfirmDialog: vi.fn() }));
vi.mock('../../features/mods/mod-browse.js', () => ({ loadMods: vi.fn() }));
vi.mock('../../features/mods/mod-detail.js', () => ({ openModDetail: vi.fn() }));
vi.mock('../../features/versions/version-settings.js', () => ({ openModTranslateDialog: vi.fn(), showModUpdateDialog: vi.fn() }));
vi.mock('../../features/mods/chinese-names.js', () => ({ formatModNameWithChinese: (_slug, name) => name }));
vi.mock('../../core/navigation.js', () => ({ navigateToPage: vi.fn() }));
vi.mock('../../core/app-state.js', () => ({ appState: {} }));
vi.mock('../../features/misc/custom-select.js', () => ({ customSelectInstances: {} }));

const { modMethods } = await import('./version-settings-methods-mods.js');

function makeVm() {
  return {
    versionId: '1.21.1-fabric',
    loadMods: vi.fn(),
  };
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  api.toggleMod.mockReset();
  ui.showToast.mockReset();
});

describe('toggleMod 启停方向', () => {
  it('已启用的模组点「禁用」：发给后端 enabled=false，提示已禁用并刷新列表', async () => {
    api.toggleMod.mockResolvedValue({ success: true, enabled: false });
    const vm = makeVm();
    modMethods.toggleMod.call(vm, { fileName: 'sodium.jar', name: 'Sodium', disabled: false });
    await flush();

    expect(api.toggleMod).toHaveBeenCalledWith('sodium.jar', false, '1.21.1-fabric');
    expect(ui.showToast).toHaveBeenCalledWith('已禁用', 'success');
    expect(vm.loadMods).toHaveBeenCalledTimes(1);
  });

  it('已禁用的模组点「启用」：发给后端 enabled=true（文件名带 .disabled），提示已启用并刷新列表', async () => {
    api.toggleMod.mockResolvedValue({ success: true, enabled: true });
    const vm = makeVm();
    modMethods.toggleMod.call(vm, { fileName: 'sodium.jar.disabled', name: 'Sodium', disabled: true });
    await flush();

    expect(api.toggleMod).toHaveBeenCalledWith('sodium.jar.disabled', true, '1.21.1-fabric');
    expect(ui.showToast).toHaveBeenCalledWith('已启用', 'success');
    expect(vm.loadMods).toHaveBeenCalledTimes(1);
  });

  it('后端返回失败时不刷新列表，并提示错误', async () => {
    api.toggleMod.mockResolvedValue({ success: false, error: '文件被占用' });
    const vm = makeVm();
    modMethods.toggleMod.call(vm, { fileName: 'sodium.jar', disabled: false });
    await flush();

    expect(vm.loadMods).not.toHaveBeenCalled();
    expect(ui.showToast).toHaveBeenCalledWith('文件被占用', 'error');
  });

  it('没有版本时直接返回，不发请求', () => {
    const vm = makeVm();
    vm.versionId = null;
    modMethods.toggleMod.call(vm, { fileName: 'sodium.jar', disabled: false });
    expect(api.toggleMod).not.toHaveBeenCalled();
  });
});
