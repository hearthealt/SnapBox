const SIZE = 16;
const RANDOM_TIMEOUT_MS = 400;
let nativeTimedOut = false;
let sequence = 0;

function copyBytes(value: unknown): Uint8Array | undefined {
  // 不用 instanceof 判断 ArrayBuffer：开发工具桥接返回的缓冲区可能来自另一上下文。
  if (ArrayBuffer.isView(value)) {
    if (value.byteLength === SIZE) return new Uint8Array(value.buffer, value.byteOffset, SIZE).slice();
  } else if (Object.prototype.toString.call(value) === '[object ArrayBuffer]') {
    const bytes = new Uint8Array(value as ArrayBuffer);
    if (bytes.length === SIZE) return bytes.slice();
  }
}

function wechatBytes(): Promise<Uint8Array | undefined> {
  if (nativeTimedOut || typeof wx === 'undefined' || typeof wx.getRandomValues !== 'function') return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let finished = false;
    const finish = (bytes?: Uint8Array) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(bytes);
    };
    const timer = setTimeout(() => {
      // 接口不回调时，本次运行后续附件不必逐个等待同样的超时。
      nativeTimedOut = true;
      finish();
    }, RANDOM_TIMEOUT_MS);
    try {
      wx.getRandomValues!({ length: SIZE, success: (result) => {
        if (finished) return;
        try { finish(copyBytes(result?.randomValues)); }
        catch { finish(); }
      }, fail: () => finish() });
    } catch { finish(); }
  });
}

function webBytes(): Uint8Array | undefined {
  try {
    if (typeof globalThis === 'undefined') return;
    const { crypto } = globalThis as { crypto?: { getRandomValues(bytes: Uint8Array): Uint8Array } };
    if (typeof crypto?.getRandomValues === 'function') return copyBytes(crypto.getRandomValues(new Uint8Array(SIZE)));
  } catch { /* 当前运行环境不能用 Web Crypto，退到本地编号。 */ }
}

function localBytes(): Uint8Array {
  const bytes = Uint8Array.from({ length: SIZE }, () => Math.floor(Math.random() * 256));
  // 仅做同一账号的写入去重，不是登录凭证或签名。时间和共享序号区分同毫秒的写入。
  let time = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = time % 256;
    time = Math.floor(time / 256);
  }
  sequence = (sequence + 1) & 0xffffff;
  bytes[9] = sequence >>> 16;
  bytes[10] = (sequence >>> 8) & 255;
  bytes[11] = sequence & 255;
  return bytes;
}

/** 生成保存或上传的请求编号。重试应沿用同一次操作的编号，而不是重新生成。 */
export async function newWriteKey(): Promise<string> {
  const bytes = (await wechatBytes()) ?? webBytes() ?? localBytes();
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
