const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, success, tick } = require('./wx-fixture.cjs');

async function register(path, kind) {
  let options;
  global[kind] = (value) => { options = value; };
  try { await load(`${path}.ts`, true); } finally { delete global[kind]; }
  return options;
}

async function mount(route) {
  const { data, ...methods } = await register(route, 'Page');
  return { ...methods, data: structuredClone(data), setData(patch) { Object.assign(this.data, patch); } };
}

function fakeRecorder() {
  const runtime = { starts: [], stops: 0, settingReads: 0, managers: 0 };
  wx.getSetting = ({ success }) => {
    runtime.settingReads++;
    success({ authSetting: { 'scope.record': true } });
  };
  wx.getRecorderManager = () => {
    runtime.managers++;
    return {
      start(options) { runtime.starts.push(options); },
      stop() { runtime.stops++; },
      onStart(callback) { runtime.started = callback; },
      onStop(callback) { runtime.ended = callback; },
      onError(callback) { runtime.failed = callback; },
    };
  };
  return runtime;
}

const clip = { tempFilePath: 'wxfile://tmp_recording.mp3', duration: 4200 };

test('首页可完成、取消和移除录音；只改草稿，退出录音保留已有内容', async () => {
  const ui = fixtureWx();
  const recorder = fakeRecorder();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const home = await mount('pages/index/index');
  home.onShow();
  try {
    assert.equal(recorder.managers, 1, '页面显示时只准备管理器');
    assert.equal(recorder.starts.length, 0, '进入页面不打开麦克风');
    home.onText({ detail: { value: '  \n ' } });
    assert.equal(home.data.hasText, false);
    home.onText({ detail: { value: '留着这段文字' } });
    assert.equal(home.data.hasText, true);
    wx.chooseMedia = ({ success }) => success({ tempFiles: [{ tempFilePath: 'wxfile://pic.png', size: 123 }] });
    await home.captureImage();
    const [photo] = home.data.files;

    const pending = home.captureVoice();
    assert.equal(home.data.voiceState, 'starting');
    assert.equal(recorder.starts.length, 1, '原生启动请求在已授权的点击中立即发出');
    assert.equal(recorder.settingReads, 1, '只在页面显示时读取权限，不在点击时读取');
    await pending;
    await home.captureVoice();
    assert.equal(recorder.starts.length, 1);
    assert.equal(recorder.starts[0].duration, 60000);
    recorder.started();
    assert.equal(home.data.voiceState, 'recording');
    ui.clipboard = '不应粘贴';
    await home.paste();
    await home.save();
    home.removeMedia({ detail: { id: photo.id } });
    assert.deepEqual(home.data.files, [photo]);
    home.finishRecording();
    home.finishRecording();
    assert.equal(recorder.stops, 1);
    assert.equal(home.data.voiceState, 'stopping');
    recorder.ended(clip);
    assert.equal(home.data.voiceState, 'idle');
    const voice = home.data.files[1];
    assert.deepEqual(voice, { id: voice.id, kind: 'voice', local: clip.tempFilePath, durationMs: clip.duration });
    assert.equal(ui.uploads.length, 0);
    assert.ok(!ui.calls.some(({ method, path }) => method === 'POST' && path === '/api/v1/records'));
    home.removeMedia({ detail: { id: voice.id } });

    await home.captureVoice();
    recorder.started();
    home.cancelRecording();
    assert.equal(home.data.voiceState, 'idle');
    recorder.ended(clip);
    assert.deepEqual(home.data.files, [photo]);
    assert.equal(home.data.text, '留着这段文字');

    await home.captureVoice();
    recorder.started();
    home.onHide();
    assert.equal(home.data.voiceState, 'idle');
    assert.equal(recorder.stops, 3);
    recorder.ended(clip);
    assert.deepEqual(home.data.files, [photo]);

    const edit = await mount('pages/records/edit');
    edit.onLoad({});
    edit.onShow();
    try {
      await edit.captureVoice();
      recorder.started();
      edit.finishRecording();
      recorder.ended(clip);
      assert.equal(edit.data.voiceState, 'idle');
      assert.equal(edit.data.files[0].kind, 'voice');
      assert.equal(edit.data.canSave, true);
    } finally { edit.onUnload(); }
  } finally { home.onUnload(); await auth.signOut(); }
});

test('取消授权等待或原生启动不留附件；旧页面不能结束新页面的录音', async () => {
  const ui = fixtureWx();
  const recorder = fakeRecorder();
  const { prepareVoice, startVoice, stopVoice, cancelVoice, discardVoice } = await load('platform/voice.ts', true);
  const owner = {}, other = {};
  const updates = [];
  const update = (state, file) => updates.push([state, file]);
  let grant;
  wx.authorize = ({ success }) => { grant = success; };
  const requesting = startVoice(owner, update);
  await tick();
  cancelVoice(owner);
  grant();
  await requesting;
  assert.equal(recorder.starts.length, 0);

  await startVoice(owner, update);
  cancelVoice(owner);
  assert.deepEqual(updates.at(-1), ['idle', undefined]);
  recorder.started();
  assert.equal(recorder.stops, 1);
  recorder.ended(clip);
  assert.deepEqual(updates, ['permission', 'idle', 'starting', 'idle'].map(s => [s, undefined]));

  await startVoice(other, update);
  recorder.started();
  discardVoice(owner);
  stopVoice(owner);
  cancelVoice(owner);
  assert.equal(recorder.stops, 1);
  stopVoice(other);
  recorder.ended(clip);
  assert.equal(updates.at(-1)[1].path, clip.tempFilePath);
  assert.deepEqual(ui.toasts, []);

  wx.getSetting = ({ success }) => success({ authSetting: {} });
  prepareVoice();
  wx.authorize = ({ fail }) => fail({ errMsg: 'auth deny' });
  await startVoice(owner, update);
  assert.deepEqual(updates.at(-1), ['idle', undefined]);
  assert.match(ui.toasts.at(-1), /麦克风权限/);
});

test('权限预读不申请权限，点击不等旧查询；设置里授权回页不自动录音', async () => {
  fixtureWx();
  const recorder = fakeRecorder();
  const { prepareVoice, startVoice, stopVoice } = await load('platform/voice.ts', true);
  const owner = {};
  const states = [];
  const update = (state) => states.push(state);
  let oldSettings, authorization;
  wx.getSetting = ({ success }) => { oldSettings = success; };
  wx.authorize = ({ success }) => { authorization = success; };
  prepareVoice();
  assert.equal(authorization, undefined);
  assert.equal(recorder.starts.length, 0);
  const starting = startVoice(owner, update);
  assert.equal(states.at(-1), 'permission');
  authorization();
  await starting;
  assert.equal(recorder.starts.length, 1);
  recorder.started();
  stopVoice(owner);
  recorder.ended(clip);

  oldSettings({ authSetting: { 'scope.record': false } });
  const next = startVoice(owner, update);
  assert.equal(recorder.starts.length, 2, '晚到的权限查询不能盖过较新的授权');
  await next;
  // Test revocation while the cached grant was still true.
  wx.getSetting = ({ success }) => success({ authSetting: { 'scope.record': false } });
  recorder.failed({ errMsg: 'start:fail auth deny' });
  assert.equal(states.at(-1), 'idle');
  wx.openSetting = ({ success }) => success({ authSetting: { 'scope.record': true } });
  await startVoice(owner, update);
  assert.equal(states.at(-1), 'idle');
  assert.equal(recorder.starts.length, 2);
  const afterSettings = startVoice(owner, update);
  assert.equal(recorder.starts.length, 3);
  await afterSettings;
  recorder.started();
  stopVoice(owner);
  recorder.ended(clip);
});

test('原生启动和生成超时回到草稿，过期回调不会生成附件或串到下一次录音', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ui = fixtureWx();
  const recorder = fakeRecorder();
  const { prepareVoice, startVoice, stopVoice, cancelVoice } = await load('platform/voice.ts', true);
  const owner = {};
  const updates = [];
  const update = (state, file) => updates.push([state, file]);
  prepareVoice();
  await startVoice(owner, update);
  t.mock.timers.tick(3999);
  assert.deepEqual(updates.at(-1), ['starting', undefined]);
  t.mock.timers.tick(1);
  assert.deepEqual(updates.at(-1), ['idle', undefined]);
  assert.match(ui.toasts.at(-1), /启动超时/);
  await startVoice(owner, update);
  assert.equal(recorder.starts.length, 1, '原生未回应时不能启动第二个没有 ID 的录音');
  recorder.started();
  assert.equal(recorder.stops, 1);
  recorder.ended(clip);
  assert.deepEqual(updates, [['starting', undefined], ['idle', undefined]]);

  await startVoice(owner, update);
  recorder.started();
  stopVoice(owner);
  assert.deepEqual(updates.at(-1), ['stopping', undefined]);
  t.mock.timers.tick(5000);
  assert.deepEqual(updates.at(-1), ['idle', undefined]);
  assert.match(ui.toasts.at(-1), /生成超时/);
  recorder.ended(clip);
  assert.deepEqual(updates.at(-1), ['idle', undefined]);

  await startVoice(owner, update);
  recorder.started();
  cancelVoice(owner);
  assert.deepEqual(updates.at(-1), ['idle', undefined]);
  recorder.ended(clip);
  assert.equal(recorder.starts.length, 3);
});

test('开发者工具区分输入设备错误，记录原生等待耗时，并拒绝假 MP3', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
  const traces = [];
  t.mock.method(console, 'info', (...entry) => traces.push(entry));
  const ui = fixtureWx(), recorder = fakeRecorder();
  const { prepareVoice, startVoice, stopVoice } = await load('platform/voice.ts', true);
  const owner = {}, states = [];
  const update = (state, file) => states.push([state, file]);
  prepareVoice();
  for (const [error, message, result] of [
    ['NotAllowedError', /允许开发者工具访问麦克风/, 'permission'],
    ['NotFoundError', /未找到可用麦克风/, 'missing-input'],
    ['NotReadableError', /是否被占用/, 'busy-input'],
  ]) {
    await startVoice(owner, update);
    t.mock.timers.tick(560);
    recorder.failed({ errMsg: `operateRecorder:fail ${error}` });
    assert.deepEqual(states.at(-1), ['idle', undefined]);
    assert.match(ui.toasts.at(-1), message);
    assert.deepEqual(traces.at(-1), ['[SnapBox Voice]', { platform: 'devtools', result, beforeStartMs: 0, nativeWaitMs: 560 }]);
  }

  ui.files.set(clip.tempFilePath, Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  await startVoice(owner, update);
  t.mock.timers.tick(1830);
  assert.deepEqual(states.at(-1), ['starting', undefined]);
  recorder.started();
  assert.deepEqual(traces.at(-1)[1], { platform: 'devtools', result: 'started', beforeStartMs: 0, nativeWaitMs: 1830 });
  stopVoice(owner);
  recorder.ended(clip);
  assert.deepEqual(states.at(-1), ['idle', undefined]);
  assert.match(ui.toasts.at(-1), /不是 MP3.*真机/);

  ui.files.set(clip.tempFilePath, Buffer.from([0xff, 0xf3, 0x80, 0xc4]));
  await startVoice(owner, update);
  recorder.started();
  stopVoice(owner);
  recorder.ended(clip);
  assert.equal(states.at(-1)[1].path, clip.tempFilePath);
});

test('录音条只在录制时计时，等待和隐藏时停止计时，完成与取消各自触发', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
  const component = await register('components/voice-capture/index', 'Component');
  const events = [];
  const bar = { ...component.methods, data: { ...component.data, state: 'starting' },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name) { events.push(name); } };
  const state = (value) => { bar.data.state = value; component.observers.state.call(bar); };
  state('starting');
  bar.finish();
  bar.cancel();
  state('recording');
  t.mock.timers.tick(2700);
  assert.equal(bar.data.time, '00:02');
  bar.finish();
  state('stopping');
  bar.cancel();
  t.mock.timers.tick(1500);
  assert.equal(bar.data.time, '00:02');
  assert.deepEqual(events, ['cancel', 'finish', 'cancel']);
  state('recording');
  assert.equal(bar.data.time, '00:00');
  t.mock.timers.tick(1000);
  component.pageLifetimes.hide.call(bar);
  t.mock.timers.tick(60000);
  assert.equal(bar.data.time, '00:01');
});

test('首页下拉更新最近收纳；返回首页不闪空，退出账号后清空旧记录', async () => {
  const ui = fixtureWx(), auth = await load('state/session.ts');
  const home = await mount('pages/index/index');
  const row = { id: '99', title: '最近一条', excerpt: '', contentType: 0, status: 0, version: 1,
    favorite: false, attachmentCount: 0, createdAt: '2026-12-01T12:00:00Z' };
  ui.handle = (r, base) => r.path === '/api/v1/records' ? success({ items: [row], nextCursor: null }) : base();
  await auth.signIn();
  home.onShow();
  try {
    await home.onPullDownRefresh();
    assert.equal(ui.pulls, 1);
    assert.deepEqual(home.data.recent.map(({ id }) => id), ['99']);
    home.onHide();
    home.onShow();
    assert.deepEqual(home.data.recent.map(({ id }) => id), ['99']);
    await auth.signOut();
    assert.deepEqual(home.data.recent, []);
  } finally { home.onUnload(); }
});
