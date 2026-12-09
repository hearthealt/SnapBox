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
  wx.getSetting({
    success({ authSetting }) {
      if (!live()) return;
      if (authSetting['scope.writePhotosAlbum'] !== false) { notify('未能保存，请检查微信和系统相册权限'); return; }
      wx.showModal({ title: '相册权限', content: '允许保存到相册后，请再点一次保存。', confirmText: '去设置',
        success: ({ confirm }) => {
          // 设置页从用户点击进入；开启权限也不会自动保存或再次下载。
          if (confirm && live()) wx.openSetting({ success: () => {}, fail: () => { if (live()) notify('无法打开微信设置'); } });
        } });
    },
    fail() { if (live()) notify('未能保存，请检查相册权限'); },
  });
}
