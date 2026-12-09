import { canceled, notify } from './actions';

export function albumAvailable(): boolean { return typeof wx.saveImageToPhotosAlbum === 'function'; }

/** 本机相册只接收已鉴权下载的本地文件；用户触发保存时才申请权限。 */
export async function saveToAlbum(filePath: string, live: () => boolean): Promise<void> {
  if (!live()) return;
  const save = wx.saveImageToPhotosAlbum;
  if (!save) { notify('当前微信不支持保存到相册'); return; }
  const result = await new Promise<true | WxFailure>((resolve) => save({ filePath, success: () => resolve(true), fail: resolve }));
  if (!live()) return;
  if (result === true) { notify('已保存到相册', true); return; }
  if (canceled(result)) return;
  const settings = await new Promise<WxRecordSettings | undefined>((resolve) => wx.getSetting({
    success: resolve, fail: () => resolve(undefined),
  }));
  if (!live()) return;
  if (settings?.authSetting['scope.writePhotosAlbum'] !== false) {
    notify('未能保存，请检查微信和系统相册权限'); return;
  }
  await new Promise<void>((resolve) => wx.showModal({
    title: '相册权限', content: '授权后，请长按图片，再选「保存到相册」。', confirmText: '去设置',
    success: ({ confirm }) => {
      // 开启权限也不会自动保存；由用户返回后重新选择。
      if (!confirm || !live()) { resolve(); return; }
      wx.openSetting({ success: () => resolve(),
        fail: () => { if (live()) notify('无法打开微信设置'); resolve(); },
      });
    },
    fail: () => resolve(),
  }));
}
