import { localId } from '../model/record';
import { canceled, notify } from './actions';

function shareDir(): string { return `${wx.env.USER_DATA_PATH}/snapbox-share-v1`; }

function unlink(fs: WxFileSystem, path: string): void {
  try { fs.unlinkSync(path); } catch { /* 下次启动再清理残留文件 */ }
}

export function clearShareCache(): void {
  try {
    const dir = shareDir();
    const fs = wx.getFileSystemManager();
    for (const name of fs.readdirSync(dir)) if (/^share-[a-z0-9-]+\.txt$/.test(name)) unlink(fs, `${dir}/${name}`);
  } catch { /* 目录尚未建立或存储暂不可用 */ }
}

function sendFile(filePath: string, fileName: string, complete?: () => void): void {
  try {
    if (!wx.shareFileMessage) throw new Error('当前微信版本不支持转发文件');
    wx.shareFileMessage({ filePath, fileName, complete, fail: (error) => {
      if (!canceled(error)) notify('分享失败，请重试');
    } });
  } catch (error) {
    complete?.();
    throw error;
  }
}

function sendText(text: string): void {
  if (!wx.shareFileMessage) throw new Error('当前微信版本不支持转发文件，可复制文字');
  const fs = wx.getFileSystemManager();
  const dir = shareDir();
  const path = `${dir}/${localId('share')}.txt`;
  const cleanup = () => unlink(fs, path);
  try {
    try { fs.accessSync(dir); } catch { fs.mkdirSync(dir, true); }
    fs.writeFileSync(path, text, 'utf8');
  } catch {
    cleanup();
    throw new Error('无法生成分享文件');
  }
  sendFile(path, '收纳.txt', cleanup);
}

/** 只转发用户主动选中的文字副本；不会提供公开的记录或附件链接。 */
export function shareRecordText(content: string, note: string): void {
  const text = [content, note].filter((part) => part.trim()).join('\n\n');
  if (text) sendText(text);
}
