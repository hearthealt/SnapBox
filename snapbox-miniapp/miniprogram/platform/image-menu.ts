import { canceled, notify, pick } from './actions';
import { albumAvailable, saveToAlbum } from './album';

/** 图片只以本地文件交给微信；长按时不保存、不主动分享。 */
export async function showImageMenu(path: string, live: () => boolean): Promise<void> {
  if (!live()) return;
  const nativeMenu = wx.showShareImageMenu;
  if (typeof nativeMenu === 'function') {
    const handled = await new Promise<boolean>((resolve) => nativeMenu({
      path, success: () => resolve(true), fail: (error) => resolve(canceled(error)),
    })).catch(() => false);
    // 原生菜单取消后直接结束，不能再弹一个菜单。
    if (handled || !live()) return;
  }

  // 开发工具或旧版微信不能打开原生图片菜单时，用微信操作表兜底。
  const actions: { label: string; run: () => Promise<void> }[] = [];
  if (albumAvailable()) actions.push({ label: '保存到相册', run: () => saveToAlbum(path, live) });
  const share = wx.shareFileMessage;
  if (typeof share === 'function') actions.push({
    label: '分享给朋友',
    run: () => new Promise<void>((resolve) => share({ filePath: path, complete: resolve,
      fail: (error) => { if (live() && !canceled(error)) notify('分享失败，请重试'); },
    })),
  });
  if (!actions.length) { notify('当前微信不支持图片操作'); return; }
  const choice = await pick(actions.map(({ label }) => label));
  if (choice !== undefined && live()) await actions[choice]?.run();
}
