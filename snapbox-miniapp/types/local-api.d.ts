// 开发机旧配置可能只有 lanOrigin；不要求覆盖已有本机文件。
interface SnapBoxLocalApiConfig {
  lanOrigin: string;
  httpsOrigin?: string;
}

// 本机配置未创建时，纯源码也可执行类型检查。
declare module '*/local-api' {
  export const localApi: SnapBoxLocalApiConfig;
}
