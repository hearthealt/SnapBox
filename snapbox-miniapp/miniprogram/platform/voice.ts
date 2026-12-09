import { isVoiceAttachment, localId, MAX_VOICE_DURATION_MS } from '../model/record';
import type { VoiceAttachment } from '../model/record';
import { ask, notify, showError } from './actions';

export type VoiceState = 'idle' | 'permission' | 'starting' | 'recording' | 'stopping';
type Update = (state: VoiceState, clip?: VoiceAttachment) => void;
type Host = { simulator: boolean; development: boolean };
interface Capture {
  owner?: object;
  phase: Exclude<VoiceState, 'idle'>;
  update?: Update;
  deadline?: TimerId;
  stalled?: boolean;
  tappedAt: number;
  requestedAt?: number;
}

const START_TIMEOUT_MS = 4_000;
const STOP_TIMEOUT_MS = 5_000;
let active: Capture | undefined;
let recorder: WxRecorderManager | undefined;
let recordPermission: boolean | undefined;
let permissionVersion = 0;
let host: Host | undefined;

function voiceHost(): Host {
  if (host) return host;
  let simulator = false, development = false;
  try { simulator = (wx.getDeviceInfo?.()?.platform || wx.getSystemInfoSync?.()?.platform) === 'devtools'; } catch { /* Older client. */ }
  try { development = wx.getAccountInfoSync().miniProgram.envVersion === 'develop'; } catch { /* No diagnostics. */ }
  return host = { simulator, development };
}

// Local development console only; never log audio, file paths or raw native errors.
function traceStart(capture: Capture, result: string): void {
  const { development, simulator } = voiceHost();
  if (!development || capture.requestedAt === undefined) return;
  console.info('[SnapBox Voice]', { platform: simulator ? 'devtools' : 'device', result,
    beforeStartMs: Math.max(0, capture.requestedAt - capture.tappedAt), nativeWaitMs: Math.max(0, Date.now() - capture.requestedAt) });
}

function simulatorWebm(path: string): boolean {
  if (!voiceHost().simulator) return false;
  try {
    const bytes = new Uint8Array(wx.getFileSystemManager().readFileSync(path, undefined, 0, 4));
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  } catch { return false; }
}

type InputError = 'permission' | 'missing-input' | 'busy-input' | 'other';
function inputError(message: string): InputError {
  if (/NotAllowedError|PermissionDeniedError|permission|auth(?:orize|[ _-]?deny|[ _-]?denied)|权限|未授权/i.test(message)) return 'permission';
  if (/NotFoundError|DevicesNotFoundError|no (?:audio input|recording device)/i.test(message)) return 'missing-input';
  if (/NotReadableError|TrackStartError|AbortError|(?:microphone|audio input).*busy/i.test(message)) return 'busy-input';
  return 'other';
}

/** 准备管理器和授权状态，不调用 start()、不申请权限；点按不等待状态查询。 */
export function prepareVoice(): void {
  if (!wx.getRecorderManager || active?.phase === 'permission') return;
  voiceHost();
  try { getRecorder(); } catch { /* Retried, with feedback, on tap. */ }
  const version = ++permissionVersion;
  try {
    wx.getSetting({
      success({ authSetting }) { if (version === permissionVersion) recordPermission = authSetting['scope.record']; },
      fail() { /* Tap falls back to authorize if the permission is unknown. */ },
    });
  } catch { /* A settings probe must never block the page or the tap. */ }
}

function clearDeadline(capture: Capture): void {
  if (capture.deadline !== undefined) clearTimeout(capture.deadline);
  capture.deadline = undefined;
}

function watchNative(capture: Capture, timeout: number, message: string): void {
  clearDeadline(capture);
  capture.deadline = setTimeout(() => {
    capture.deadline = undefined;
    capture.stalled = true;
    if (capture.phase === 'starting') traceStart(capture, 'timeout');
    abandon(capture, false, message);
  }, timeout);
}

function finish(capture: Capture, clip?: VoiceAttachment, error?: unknown): void {
  if (active !== capture) return;
  clearDeadline(capture);
  active = undefined;
  if (!capture.update) return;
  capture.update('idle', clip);
  if (error) showError(error);
}

function abandon(capture: Capture, silent: boolean, message?: string): void {
  const update = capture.update;
  if (active !== capture || !update) return;
  capture.update = undefined;
  capture.owner = undefined;
  // Native callbacks have no capture ID. Release the UI now, but hold the recorder until it acknowledges the old capture.
  if (capture.phase === 'permission') finish(capture);
  if (!silent) {
    update('idle');
    if (message) notify(message);
  }
  if (capture.phase === 'recording') requestStop(capture);
}

function getRecorder(): WxRecorderManager {
  if (recorder) return recorder;
  const manager = wx.getRecorderManager?.();
  if (!manager) throw new Error('当前微信版本不支持录音');
  // The manager is a singleton. Register each listener once for all captures.
  manager.onStart(() => {
    const capture = active;
    if (capture?.phase !== 'starting') return;
    traceStart(capture, capture.update ? 'started' : 'late-start');
    clearDeadline(capture);
    permissionVersion++;
    recordPermission = true;
    capture.phase = 'recording';
    if (capture.update) capture.update('recording');
    else requestStop(capture);
  });
  manager.onStop(({ tempFilePath, duration }) => {
    const capture = active;
    if (!capture || capture.phase === 'permission') return;
    if (!capture.update) { finish(capture); return; }
    if (capture.phase === 'starting') { finish(capture, undefined, new Error('录音未开始，请重试')); return; }
    const durationMs = Number.isFinite(duration) ? Math.min(MAX_VOICE_DURATION_MS, Math.round(duration)) : 0;
    const clip = { id: localId('voice'), path: tempFilePath, durationMs };
    if (!isVoiceAttachment(clip)) { finish(capture, undefined, new Error('录音不可用，请重新录制')); return; }
    // Some DevTools versions produce WebM despite the requested MP3 extension.
    if (simulatorWebm(clip.path)) { finish(capture, undefined, new Error('模拟器录音不是 MP3，请用真机录制')); return; }
    finish(capture, clip);
  });
  manager.onError((error) => {
    const capture = active;
    if (!capture || capture.phase === 'permission') return;
    const cause = inputError(error?.errMsg || '');
    const { simulator } = voiceHost();
    if (capture.phase === 'starting') traceStart(capture, cause === 'other' ? 'start-failed' : cause);
    if (cause === 'permission') { recordPermission = undefined; prepareVoice(); }
    const inputMessages = {
      permission: simulator ? '请检查电脑是否允许开发者工具访问麦克风' : '请检查微信和系统的麦克风权限',
      'missing-input': simulator ? '电脑未找到可用麦克风' : '未找到可用麦克风',
      'busy-input': '无法打开麦克风，请检查是否被占用',
    };
    const message = cause !== 'other' ? inputMessages[cause] : capture.phase === 'starting' ? '录音未开始，请重试'
      : capture.phase === 'stopping' ? '语音生成失败，请重试' : '录音中断，请重试';
    finish(capture, undefined, new Error(message));
  });
  manager.onInterruptionBegin?.(() => { if (active) requestStop(active); });
  recorder = manager;
  return manager;
}

async function allowRecording(capture: Capture, denied: boolean): Promise<boolean> {
  const version = ++permissionVersion;
  if (denied) {
    if (!await ask('麦克风权限', '在设置中允许麦克风后，再点一次录音。', '去设置') || active !== capture) return false;
    const allowed = await new Promise<boolean>((resolve, reject) => wx.openSetting({
      success: ({ authSetting }) => resolve(authSetting['scope.record'] === true),
      fail: () => reject(new Error('无法打开权限设置')),
    }));
    if (version === permissionVersion) recordPermission = allowed;
    return false; // Returning from Settings must not start a recording on its own.
  }
  try {
    await new Promise<void>((resolve, reject) => wx.authorize({
      scope: 'scope.record', success: resolve, fail: () => reject(new Error('未开启麦克风权限')),
    }));
    if (version === permissionVersion) recordPermission = true;
    return true;
  } catch (error) {
    if (version === permissionVersion) recordPermission = false;
    throw error;
  }
}

export async function startVoice(owner: object, update: Update): Promise<void> {
  if (active) {
    notify(active.stalled ? (voiceHost().simulator ? '模拟器麦克风未响应，建议用真机调试' : '麦克风未响应，请重新进入小程序') : '上一段录音正在结束');
    return;
  }
  if (!wx.getRecorderManager) { notify('当前微信版本不支持录音'); return; }
  const capture: Capture = { owner, phase: 'permission', update, tappedAt: Date.now() };
  active = capture;
  try {
    if (recordPermission !== true) {
      update('permission');
      if (!await allowRecording(capture, recordPermission === false)) { finish(capture); return; }
    }
    if (active !== capture) return;
    const manager = getRecorder();
    capture.phase = 'starting';
    update('starting');
    watchNative(capture, START_TIMEOUT_MS, voiceHost().simulator ? '麦克风启动超时，建议用真机调试' : '麦克风启动超时');
    capture.requestedAt = Date.now();
    manager.start({ duration: MAX_VOICE_DURATION_MS, format: 'mp3', sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000 });
  } catch (error) {
    if (capture.requestedAt !== undefined) { traceStart(capture, 'start-failed'); finish(capture, undefined, new Error('录音未开始，请重试')); }
    else finish(capture, undefined, error);
  }
}

function requestStop(capture: Capture): void {
  if (capture.phase !== 'recording' || !recorder) return;
  capture.phase = 'stopping';
  capture.stalled = false;
  capture.update?.('stopping');
  watchNative(capture, STOP_TIMEOUT_MS, '语音生成超时');
  try { recorder.stop(); } catch {
    clearDeadline(capture);
    capture.stalled = true;
    abandon(capture, false, '无法结束录音');
  }
}

export function stopVoice(owner: object): void {
  if (active?.owner === owner) requestStop(active);
}

export function cancelVoice(owner: object): void {
  if (active?.owner === owner) abandon(active, false);
}

export function discardVoice(owner: object): void {
  if (active?.owner === owner) abandon(active, true);
}
