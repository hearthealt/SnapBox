import { localId } from '../model/record';

import type { Attachment } from '../model/record';

const MAX_IMAGES = 9;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function notify(title: string, success = false): void { wx.showToast({ title, icon: success ? 'success' : 'none' }); }
export function showError(error: unknown): void { notify(error instanceof Error ? error.message : '操作失败，请重试'); }
export function canceled(error: WxFailure): boolean { return /cancel/i.test(error.errMsg); }

export async function choosePhotos(remaining: number): Promise<Attachment[]> {
  if (remaining <= 0) { notify('最多收纳 9 张图片'); return []; }
  const count = Math.min(MAX_IMAGES, Math.floor(remaining));
  const chosen = await new Promise<WxTempImage[]>((resolve, reject) => {
    const fail = (error: WxFailure) => canceled(error) ? resolve([]) : reject(new Error('未能选择图片，请检查权限'));
    if (typeof wx.chooseMedia === 'function') {
      // 不让微信先压缩截图；列表仍使用服务端生成的缩略图。
      wx.chooseMedia({ count, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['original'],
        success: (result) => resolve(result.tempFiles), fail });
    } else {
      wx.chooseImage({ count, sourceType: ['album', 'camera'], sizeType: ['original'],
        success: (result) => resolve(result.tempFiles.map((file) => ({ tempFilePath: file.path, size: file.size }))), fail });
    }
  });
  const accepted = chosen.filter((image) => image.tempFilePath && image.size > 0 && image.size <= MAX_IMAGE_BYTES).slice(0, count);
  if (accepted.length < chosen.length) notify('已跳过超过 10 MiB 或不可用的图片');
  return accepted.map((image) => ({ id: localId('image'), path: image.tempFilePath }));
}

export function clipboardText(): Promise<string> {
  return new Promise((resolve, reject) => wx.getClipboardData({
    success: (data) => resolve(data.data || ''), fail: () => reject(new Error('无法读取剪贴板，请长按输入框粘贴')),
  }));
}
export function copyText(value: string): void {
  if (!value.trim()) return;
  wx.setClipboardData({ data: value, fail: () => notify('复制失败') });
}
export function ask(title: string, content: string, confirmText = '确定'): Promise<boolean> {
  return new Promise((resolve) => wx.showModal({ title, content, confirmText, confirmColor: '#242426',
    success: (res) => resolve(res.confirm), fail: () => resolve(false) }));
}
export function pick(items: string[]): Promise<number | undefined> {
  return new Promise((resolve) => wx.showActionSheet({ itemList: items, success: (res) => resolve(res.tapIndex), fail: () => resolve(undefined) }));
}
