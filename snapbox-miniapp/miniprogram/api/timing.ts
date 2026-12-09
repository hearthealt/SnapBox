type Result = number | 'ok' | 'network-error';

function correlationId(headers?: WxResponseHeaders, body?: unknown): string | undefined {
  const header = Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === 'x-request-id')?.[1];
  const envelope = body && typeof body === 'object' ? (body as { requestId?: unknown }).requestId : undefined;
  // 只接受服务端生成的请求编号，不把代理错误页、令牌或其它响应头带进日志。
  return [header, envelope].find((value): value is string => typeof value === 'string'
    && /^req_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value));
}

/** 调试及体验版仅打印本机耗时，不采集账号、查询参数、响应内容或文件路径。 */
export function startNetworkTiming(method: string, path?: string):
    ((result: Result, headers?: WxResponseHeaders, body?: unknown) => void) | undefined {
  let env: WxEnvVersion | undefined;
  try { env = wx.getAccountInfoSync()?.miniProgram?.envVersion; }
  catch { return undefined; } // 诊断不可影响接口或微信登录本身。
  if (env !== 'develop' && env !== 'trial') return undefined;
  const route = path?.split('?', 1)[0].replace(/\/\d+(?=\/|$)/g, '/{id}');
  const start = Date.now();
  let reported = false;
  return (result, headers, body) => {
    if (reported) return; // 手动超时中止后，平台也可能补发一次失败回调。
    reported = true;
    console.info('[SnapBox 接口耗时]', { method, route, result, durationMs: Math.max(0, Date.now() - start),
      requestId: correlationId(headers, body) });
  };
}
