import { isVoiceAttachment, localId, MAX_VOICE_DURATION_MS } from '../model/record';
import type { VoiceAttachment } from '../model/record';
import { ask, notify, showError } from './actions';

export type VoiceState = 'idle' | 'starting' | 'recording' | 'stopping';
type Update = (state: VoiceState, clip?: VoiceAttachment) => void;
interface Capture {
  phase: Exclude<VoiceState, 'idle'> | 'permission';
  discarded: boolean;
  update: Update;
}

let active: Capture | undefined;
let recorder: WxRecorderManager | undefined;

function finish(capture: Capture, clip?: VoiceAttachment, error?: unknown): void {
  if (active !== capture) return;
  active = undefined;
  if (capture.discarded) return;
  capture.update('idle', clip);
  if (error) showError(error);
}

function getRecorder(): WxRecorderManager {
  if (recorder) return recorder;
  const manager = wx.getRecorderManager?.();
  if (!manager) throw new Error('当前微信版本不支持录音');
  // The manager is a singleton. Register each listener once for all captures.
  manager.onStart(() => {
    const capture = active;
    if (capture?.phase !== 'starting') return;
    capture.phase = 'recording';
    if (capture.discarded) stopVoice();
    else capture.update('recording');
  });
  manager.onStop(({ tempFilePath, duration }) => {
    const capture = active;
    if (!capture || capture.phase === 'permission') return;
    const durationMs = Number.isFinite(duration) ? Math.min(MAX_VOICE_DURATION_MS, Math.round(duration)) : 0;
    const clip = { id: localId('voice'), path: tempFilePath, durationMs };
    if (isVoiceAttachment(clip)) finish(capture, clip);
    else finish(capture, undefined, new Error('录音不可用，请重新录制'));
  });
  manager.onError(() => {
    if (active && active.phase !== 'permission') finish(active, undefined, new Error('录音失败，请检查麦克风权限'));
  });
  manager.onInterruptionBegin?.(stopVoice);
  recorder = manager;
  return manager;
}

async function allowRecording(capture: Capture): Promise<boolean> {
  const current = await new Promise<boolean | undefined>((resolve) => wx.getSetting({
    success: ({ authSetting }) => resolve(authSetting['scope.record']), fail: () => resolve(undefined),
  }));
  if (active !== capture) return false;
  if (current === true) return true;
  if (current === false) {
    if (!await ask('麦克风权限', '允许后才能录音。', '去设置') || active !== capture) return false;
    return new Promise((resolve, reject) => wx.openSetting({
      success: ({ authSetting }) => resolve(authSetting['scope.record'] === true),
      fail: () => reject(new Error('无法打开权限设置')),
    }));
  }
  return new Promise((resolve, reject) => wx.authorize({
    scope: 'scope.record', success: () => resolve(true), fail: () => reject(new Error('未开启麦克风权限')),
  }));
}

export async function startVoice(update: Update): Promise<void> {
  if (active) { notify('录音正在结束，请重试'); return; }
  if (!wx.getRecorderManager) { notify('当前微信版本不支持录音'); return; }
  const capture: Capture = { phase: 'permission', discarded: false, update };
  active = capture;
  update('starting');
  try {
    const allowed = await allowRecording(capture);
    if (active !== capture) return;
    if (!allowed) { finish(capture); return; }
    const manager = getRecorder();
    capture.phase = 'starting';
    manager.start({ duration: MAX_VOICE_DURATION_MS, format: 'mp3', sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000 });
  } catch (error) { finish(capture, undefined, error); }
}

export function stopVoice(): void {
  const capture = active;
  if (capture?.phase !== 'recording' || !recorder) return;
  capture.phase = 'stopping';
  if (!capture.discarded) capture.update('stopping');
  try { recorder.stop(); } catch (error) { finish(capture, undefined, error); }
}

export function discardVoice(): void {
  if (!active) return;
  active.discarded = true;
  if (active.phase === 'permission') active = undefined;
  else stopVoice(); // If still starting, onStart stops it as soon as the manager is ready.
}
