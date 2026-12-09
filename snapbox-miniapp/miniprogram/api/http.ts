import { startNetworkTiming } from './timing';

export type ApiErrorKind = 'http' | 'network' | 'protocol' | 'session';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly code: number | undefined;

  constructor(kind: ApiErrorKind, message: string, status = 0, code?: number) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  recordVersion?: number;
  body?: object;
  idempotencyKey?: string;
  timeoutMs?: number;
}

export function protocolError(): ApiError {
  return new ApiError('protocol', '服务返回异常，请重试');
}
export function objectOf(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw protocolError();
  return value as Record<string, unknown>;
}

function rejectionMessage(status: number, code: number | undefined, path: string): string {
  if (path === '/api/v1/backup' && status === 413) return '备份超过服务端大小限制';
  if (path === '/api/v1/backup/restore') {
    if (status === 400 || status === 415 || status === 422) return '请选择 SnapBox 导出的完整 ZIP 备份';
    if (status === 413) return '备份文件超过大小限制';
    if (status === 409) return '账号空间或标签数量不足，未恢复任何记录';
  }
  if (path === '/api/v1/user/deletion') {
    if (status === 400) return '微信身份验证失败，请重新确认';
    if (status === 422) return '请使用登录时的微信账号确认注销';
  }
  if (path === '/api/v1/user/profile') {
    if (status === 413) return '头像不能超过 2 MB';
    if (status === 400 || status === 422) return '请检查昵称、时区或 JPG、PNG 头像格式';
  }
  if (path === '/api/v1/attachments/upload') {
    if (status === 413) return '图片最多 10 MiB，语音最多 2 MiB';
    if (status === 422) return '图片需为 JPG 或 PNG，语音请重新录制';
    if (code === 40903) return '文件处理中，请稍后重试';
    if (status === 409) return '文件已过期，请移除后重新添加';
  }
  if (code === 40901) return '记录已更新，请重新加载';
  if (code === 40904) return '当前状态不允许，请刷新后重试';
  if (status === 429) return '操作太频繁，请稍后重试';
  if (status === 401) return '登录已失效，请重新登录';
  if (status === 403) return '此操作暂不可用';
  if (status === 404) return '记录不存在或已不可访问';
  if (status === 409) return '请先到收纳列表核对上次保存';
  if (status === 413) return '收纳内容太长';
  if (status === 422) return '收纳内容不符合要求';
  if (status === 429) return '操作太频繁，请稍后再试';
  if (status >= 500) return '服务暂不可用，请稍后再试';
  if (code === 40002) return '列表已更新，请刷新';
  if (path === '/api/v1/auth/wechat' && status === 400) return '微信登录凭证已失效，请重试';
  return '请求未完成，请重试';
}

function decodeResponse<T>(status: number, payload: unknown, path: string, decode: (data: unknown) => T): T {
  const result = payload && typeof payload === 'object' && !Array.isArray(payload) ? objectOf(payload) : undefined;
  const code = typeof result?.code === 'number' && Number.isInteger(result.code) ? result.code : undefined;
  if (status !== 200 && status !== 201) throw new ApiError('http', rejectionMessage(status, code, path), status, code);
  if (code !== 0 || !result || !Object.prototype.hasOwnProperty.call(result, 'data')) throw protocolError();
  return decode(result.data);
}

/** origin 来自客户端配置，path 由 API 模块拼接，不接受外部提供的跳转地址。 */
export function request<T>(origin: string, path: string, options: RequestOptions,
    decode: (data: unknown) => T, token?: string): Promise<T> {
  const header: Record<string, string> = { Accept: 'application/json' };
  if (token) header.Authorization = `Bearer ${token}`;
  if (options.body) header['Content-Type'] = 'application/json';
  if (options.idempotencyKey) header['Idempotency-Key'] = options.idempotencyKey;
  if (options.recordVersion !== undefined) header['X-Record-Version'] = String(options.recordVersion);

  return new Promise<T>((resolve, reject) => {
    const method = options.method || 'GET';
    const endTiming = startNetworkTiming(method, path);
    let task: ReturnType<typeof wx.request> | undefined;
    let watchdog: TimerId | undefined;
    const stopWatchdog = () => { if (watchdog !== undefined) clearTimeout(watchdog); };
    const offline = () => {
      stopWatchdog();
      endTiming?.('network-error');
      reject(new ApiError('network', '连接失败，请检查网络后重试'));
    };
    if (options.timeoutMs !== undefined) {
      // 恢复登录等有短时限的读取，即使微信没有返回回调，也不会一直卡在等待状态。
      watchdog = setTimeout(() => {
        offline();
        try { task?.abort(); } catch { /* 请求可能已被平台关闭。 */ }
      }, options.timeoutMs);
    }
    try {
      task = wx.request({ url: `${origin}${path}`, method, header, timeout: options.timeoutMs ?? 25_000,
        ...(options.body ? { data: JSON.stringify(options.body) } : {}),
        success: ({ statusCode, data, header: received }) => {
          stopWatchdog();
          endTiming?.(statusCode, received, data);
          try {
            resolve(decodeResponse(statusCode, data, path, decode));
          } catch (error) { reject(error); }
        }, fail: offline,
      });
    } catch { offline(); }
  });
}

/** multipart 由微信生成边界；只上传用户选择的临时头像文件。 */
export function uploadAvatar<T>(origin: string, path: string, token: string, filePath: string,
    fields: Record<string, string>, decode: (data: unknown) => T): Promise<T> {
  return uploadFile(origin,path,token,filePath,'avatar',fields,decode);
}

export function uploadFile<T>(origin: string, path: string, token: string, filePath: string, name: 'file' | 'avatar',
    fields: Record<string,string>, decode: (data: unknown) => T, onProgress?: (progress:number)=>void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const endTiming = startNetworkTiming('UPLOAD', path);
    let finished = false;
    const offline = () => {
      finished = true;
      endTiming?.('network-error');
      reject(new ApiError('network', '上传失败，请检查网络后重试'));
    };
    try {
      const task = wx.uploadFile({ url: `${origin}${path}`, filePath, name, formData: fields, timeout: path === '/api/v1/backup/restore' ? 300_000 : 60_000,
        header: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        success: ({ statusCode, data, header: received }) => {
          finished = true;
          let payload: unknown;
          try { payload = JSON.parse(data); } catch { /* 非 JSON 错误正文不使用。 */ }
          endTiming?.(statusCode, received, payload);
          try { resolve(decodeResponse(statusCode, payload, path, decode)); }
          catch (error) { reject(error); }
        }, fail: offline,
      });
      if (onProgress && task?.onProgressUpdate && !finished) {
        let last = 0;
        try {
          task.onProgressUpdate(({progress})=>{
            const value = Math.floor(Math.min(100,progress));
            // 进度仅用于反馈，每十个百分点刷新一次，避免大文件产生大量 setData。
            if (finished || !Number.isFinite(value) || value<=last || (value<100 && value-last<10)) return;
            last=value;
            onProgress(value);
          });
        } catch { /* 不支持进度时，仍照常上传。 */ }
      }
    } catch { offline(); }
  });
}

/** 只拼接已验证的相对 API 路径，令牌放请求头，不经公开图片地址。 */
export function isDownloadPath(path: unknown): path is string {
  return typeof path === 'string' && /^\/api\/v1\/(?:attachments\/[1-9][0-9]{0,18}\/content(?:\?variant=thumb)?|user\/profile\/avatar|export|backup)$/.test(path);
}
export function downloadFile(origin: string, path: string, token: string): Promise<string> {
  if (!isDownloadPath(path)) return Promise.reject(protocolError());
  return new Promise((resolve,reject) => {
    const endTiming = startNetworkTiming('DOWNLOAD', path);
    const fail = () => {
      endTiming?.('network-error');
      reject(new ApiError('network','无法读取文件，请重试'));
    };
    try {
      wx.downloadFile({url:origin+path,header:{Authorization:'Bearer '+token},timeout:path === '/api/v1/backup' ? 300_000 : 30_000,
        success:({statusCode,tempFilePath,header:received})=>{
          endTiming?.(statusCode,received);
          if(statusCode!==200) { reject(new ApiError('http',rejectionMessage(statusCode,undefined,path),statusCode)); return; }
          if(typeof tempFilePath !== 'string' || !tempFilePath) { reject(protocolError()); return; }
          resolve(tempFilePath);
        }, fail});
    } catch { fail(); }
  });
}
