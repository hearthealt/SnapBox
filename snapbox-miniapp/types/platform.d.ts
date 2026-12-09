// 只声明当前工程用到的微信能力；实际运行由微信基础库提供。
interface WxFailure { errMsg: string }
interface MiniEvent<T = object> {
  detail: T;
  currentTarget: { dataset: Record<string, string | number | boolean | undefined> };
}
type MiniInput = MiniEvent<{ value: string }>;
type MiniSwitch = MiniEvent<{ value: boolean }>;
type TimerId = ReturnType<typeof setTimeout>;
declare function setTimeout(callback: () => void, delay?: number): number;
declare function clearTimeout(timer: number): void;
declare const console: { info(...args: unknown[]): void };

interface PageContext<D> {
  data: D;
  setData(values: Partial<D>, callback?: () => void): void;
  selectComponent<T>(selector: string): T | null;
}
declare function Page<D extends object, M extends object>(options: { data: D } & M & ThisType<PageContext<D> & M>): void;
declare function App(options: { onLaunch?(): void; onShow?(): void; onHide?(): void }): void;
interface WxIntersectionObserver {
  relativeToViewport(margins?: { top?: number; bottom?: number }): WxIntersectionObserver;
  observe(selector: string, callback: (result: { intersectionRatio: number }) => void): void;
  disconnect(): void;
}
type ComponentContext<P, D> = PageContext<P & D> & {
  triggerEvent(name: string, detail?: object): void;
  createIntersectionObserver?(options?: { thresholds?: number[] }): WxIntersectionObserver;
};
type MiniProperty = { type: StringConstructor | BooleanConstructor | NumberConstructor | ObjectConstructor | ArrayConstructor; value?: unknown };
declare function Component<P extends object, D extends object, M extends object>(options: {
  properties?: { [K in keyof P]-?: MiniProperty };
  data?: D;
  lifetimes?: { attached?(): void; ready?(): void; detached?(): void } & ThisType<ComponentContext<P, D> & M>;
  pageLifetimes?: { show?(): void; hide?(): void } & ThisType<ComponentContext<P, D> & M>;
  observers?: Record<string, (...values: never[]) => void> & ThisType<ComponentContext<P, D> & M>;
  methods?: M & ThisType<ComponentContext<P, D> & M>;
}): void;

interface WxFileSystem {
  accessSync(path: string): void;
  mkdirSync(path: string, recursive?: boolean): void;
  copyFileSync(source: string, destination: string): void;
  writeFileSync(path: string, data: string, encoding: 'utf8'): void;
  readFileSync(path: string, encoding: 'utf8'): string;
  readFileSync(path: string, encoding: undefined, position: number, length: number): ArrayBuffer;
  renameSync(from: string, to: string): void;
  statSync(path: string): { size: number };
  readdirSync(path: string): string[];
  unlinkSync(path: string): void;
}
interface WxTempImage { tempFilePath: string; size: number }
interface WxRecorderManager {
  start(options: { duration: number; format: 'mp3'; sampleRate: number; numberOfChannels: 1; encodeBitRate: number }): void;
  stop(): void;
  onStart(callback: () => void): void;
  onStop(callback: (file: { tempFilePath: string; duration: number }) => void): void;
  onError(callback: (error: WxFailure) => void): void;
  onInterruptionBegin?(callback: () => void): void;
}
interface WxInnerAudioContext {
  src: string;
  play(): void;
  destroy(): void;
  onEnded(callback: () => void): void;
  onError(callback: (error: WxFailure) => void): void;
}
interface WxRecordSettings { authSetting: { 'scope.record'?: boolean; 'scope.writePhotosAlbum'?: boolean } }
interface WxWindow { statusBarHeight?: number; windowWidth: number; platform?: string }
type WxEnvVersion = 'develop' | 'trial' | 'release';
type WxResponseHeaders = Record<string, string | string[]>;
interface WxRequestOptions {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  header: Record<string, string>;
  data?: string;
  timeout: number;
  success(result: { statusCode: number; data: unknown; header?: WxResponseHeaders }): void;
  fail(error: WxFailure): void;
}
interface WxUploadOptions {
  url: string;
  filePath: string;
  name: string;
  formData: Record<string, string>;
  header: Record<string, string>;
  timeout: number;
  success(result: { statusCode: number; data: string; header?: WxResponseHeaders }): void;
  fail(error: WxFailure): void;
}
declare const wx: {
  env: { USER_DATA_PATH: string };
  getStorageSync(key: string): unknown;
  setStorageSync(key: string, data: unknown): void;
  removeStorageSync(key: string): void;
  getAccountInfoSync(): { miniProgram: { appId: string; envVersion: WxEnvVersion } };
  requestSubscribeMessage?(options: { tmplIds: string[];
    success(result: Record<string, string | undefined>): void; fail(error: WxFailure): void }): void;
  getNetworkType?(options: {success(result: {networkType: string}): void; fail?(error: WxFailure): void}): void;
  onNetworkStatusChange?(listener: (result: {isConnected: boolean; networkType: string}) => void): void;
  getDeviceInfo?(): { platform: string };
  login(options: { timeout?: number; success(result: { code?: string }): void; fail(error: WxFailure): void }): void;
  request(options: WxRequestOptions): { abort(): void };
  uploadFile(options: WxUploadOptions): { abort(): void; onProgressUpdate?(listener: (result: { progress: number }) => void): void };
  downloadFile(options: { url: string; header: Record<string, string>; timeout: number;
    success(result: { statusCode: number; tempFilePath?: string; header?: WxResponseHeaders }): void; fail(error: WxFailure): void }): { abort(): void };
  getRandomValues?(options: { length: number; success(result: { randomValues: ArrayBuffer }): void; fail(error: WxFailure): void }): void;
  getWindowInfo?(): WxWindow;
  getSystemInfoSync(): WxWindow;
  getMenuButtonBoundingClientRect(): { top: number; bottom: number; right: number; left: number };
  navigateTo(options: { url: string; fail?: (error: WxFailure) => void }): void;
  navigateBack(options?: { delta?: number; fail?: (error: WxFailure) => void }): void;
  switchTab(options: { url: string }): void;
  setNavigationBarTitle(options: { title: string }): void;
  enableAlertBeforeUnload?(options: { message: string }): void;
  disableAlertBeforeUnload?(options: { complete: () => void }): void;
  stopPullDownRefresh(): void;
  showToast(options: { title: string; icon: 'none' | 'success'; duration?: number }): void;
  showActionSheet(options: { itemList: string[]; success: (res: { tapIndex: number }) => void; fail?: (error: WxFailure) => void }): void;
  showModal(options: { title: string; content?: string; confirmText?: string; cancelText?: string; confirmColor?: string;
    editable?: boolean; placeholderText?: string; showCancel?: boolean;
    success?: (res: { confirm: boolean; cancel: boolean; content?: string }) => void; fail?: (error: WxFailure) => void }): void;
  chooseMedia?(options: { count: number; mediaType: ['image']; sourceType: ['album', 'camera']; sizeType?: ['original'];
    success: (result: { tempFiles: WxTempImage[] }) => void; fail: (error: WxFailure) => void }): void;
  chooseImage(options: { count: number; sourceType: ['album', 'camera']; sizeType?: ['original'];
    success: (result: { tempFiles: { path: string; size: number }[] }) => void; fail: (error: WxFailure) => void }): void;
  saveImageToPhotosAlbum?(options: { filePath: string; success: () => void; fail: (error: WxFailure) => void }): void;
  previewImage(options: { urls: string[]; current?: string; showmenu?: boolean; fail?: (error: WxFailure) => void }): void;
  showShareImageMenu?(options: { path: string; success: () => void; fail: (error: WxFailure) => void }): void;
  chooseMessageFile?(options: { count: number; type: 'file'; extension: string[]; success(result: { tempFiles: { path: string; name: string; size: number }[] }): void; fail(error: WxFailure): void }): void;
  shareFileMessage?(options: { filePath: string; fileName?: string; success?: () => void; fail?: (error: WxFailure) => void; complete?: () => void }): void;
  getSetting(options: { success: (result: WxRecordSettings) => void; fail: (error: WxFailure) => void }): void;
  authorize(options: { scope: 'scope.record'; success: () => void; fail: (error: WxFailure) => void }): void;
  openSetting(options: { success: (result: WxRecordSettings) => void; fail: (error: WxFailure) => void }): void;
  getRecorderManager?(): WxRecorderManager;
  createInnerAudioContext?(): WxInnerAudioContext;
  getClipboardData(options: { success: (data: { data: string }) => void; fail: (error: WxFailure) => void }): void;
  setClipboardData(options: { data: string; fail?: (error: WxFailure) => void }): void;
  makePhoneCall(options: { phoneNumber: string; fail?: (error: WxFailure) => void }): void;
  getFileSystemManager(): WxFileSystem;
};
