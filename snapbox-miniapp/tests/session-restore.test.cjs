const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, fixtures, success, rejected, tick, SESSION_KEY } = require('./wx-fixture.cjs');

async function mount(path, kind) {
  let options;
  global[kind] = (value) => { options = value; };
  try { await load(path, true); }
  finally { delete global[kind]; }
  return { ...options, data: structuredClone(options.data), setData(patch) { Object.assign(this.data, patch); } };
}

test('重开小程序自动验证会话、展示已保存资料；短暂断网可重试，不再次登录或保存资料', async () => {
  const ui = fixtureWx();
  const first = await load('state/session.ts', true);
  const avatarPath = '/api/v1/user/profile/avatar';
  const avatar = 'wxfile://tmp_restored_avatar.jpg';
  let serverProfile = fixtures.a;
  let uploads = 0;
  let downloads = 0;
  let offline = false;
  ui.handle = (request, base) => request.path !== '/api/v1/user/profile' ? base()
    : offline ? undefined : success(serverProfile);
  wx.uploadFile = ({ formData, success: done }) => {
    uploads++;
    serverProfile = { ...fixtures.a, nickname: formData.nickname, avatarPath };
    done({ statusCode: 200, data: JSON.stringify(success(serverProfile).envelope) });
    return { abort() {} };
  };
  wx.downloadFile = ({ url, header, success: done }) => {
    assert.equal(new URL(url).pathname, avatarPath);
    assert.equal(header.Authorization, 'Bearer ' + 'a'.repeat(43));
    downloads++;
    done({ statusCode: 200, tempFilePath: avatar });
    return { abort() {} };
  };
  await first.signIn();
  await first.saveOwnProfile(first.sessionView().revision, { nickname: '原来的昵称', avatarFile: 'wxfile://tmp_first_avatar.png' });
  assert.equal(uploads, 1);
  assert.equal(ui.storage.get(SESSION_KEY).nickname, undefined);
  assert.equal(ui.storage.get(SESSION_KEY).avatarPath, undefined);

  // App 和页面引用一个新内存会话，但仍使用同一小程序的私有缓存。
  const reopened = await load('state/session.ts');
  const app = await mount('app.ts', 'App');
  const mine = await mount('pages/mine/index.ts', 'Page');
  const home = await mount('pages/index/index.ts', 'Page');
  const inbox = await mount('pages/records/index.ts', 'Page');
  const account = await mount('pages/account/index.ts', 'Page');
  ui.calls.length = 0;
  offline = true;
  app.onLaunch();
  app.onShow();
  await Promise.resolve(); // 等平台返回当前网络类型；登录验证仍未结束。
  for (const page of [mine, home, inbox]) page.onShow();
  assert.equal(mine.data.recovery, 'checking');
  assert.equal(mine.data.signedIn, false);
  mine.account();
  app.onShow();
  const request = reopened.restoreSession();
  assert.equal(reopened.restoreSession(), request);
  assert.equal(await request, null);
  assert.equal(mine.data.recovery, 'retry');
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.storage.size, 1);
  assert.deepEqual(ui.urls, ['/pages/account/index']);

  account.onLoad();
  account.onShow();
  assert.equal(account.data.recovery, 'retry');
  offline = false;
  account.retrySession();
  // 用户返回「我的」后再展示头像，不测重复下载。
  account.onHide();
  account.onUnload();
  assert.deepEqual(await reopened.restoreSession(), serverProfile);
  await tick();
  app.onShow();
  assert.equal(mine.data.signedIn, true);
  assert.equal(mine.data.nickname, '原来的昵称');
  assert.equal(mine.data.avatar, avatar);
  assert.equal(home.data.authenticated, true);
  assert.equal(inbox.data.authenticated, true);
  assert.equal(ui.logins, 1);
  assert.equal(uploads, 1);
  assert.equal(downloads, 1);
  assert.deepEqual(ui.calls.filter(({ path }) => path === '/api/v1/user/profile').map(({ method }) => method), ['GET', 'GET']);
  assert.deepEqual(ui.urls, ['/pages/account/index']);
  for (const page of [mine, home, inbox]) page.onUnload();
  assert.equal(await reopened.signOut(), true);
});

test('恢复登录超时也能打开各入口；手动登录校验资料，重试恢复不覆盖原资料', async (t) => {
  const ui = fixtureWx();
  const first = await load('state/session.ts', true);
  await first.signIn();
  const cached = ui.storage.get(SESSION_KEY);
  const reopened = await load('state/session.ts');
  const home = await mount('pages/index/index.ts', 'Page');
  const inbox = await mount('pages/records/index.ts', 'Page');
  const mine = await mount('pages/mine/index.ts', 'Page');
  const account = await mount('pages/account/index.ts', 'Page');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const originalRequest = wx.request;
  let hangingRequest;
  let aborted = 0;
  wx.request = (options) => {
    hangingRequest = options;
    return { abort() { aborted++; } };
  };
  const restore = reopened.restoreSession();
  assert.equal(reopened.sessionView().recovery, 'checking');
  assert.equal(hangingRequest.timeout, 5000);
  for (const page of [home, inbox, mine]) page.onShow();
  ui.clipboard = '恢复中也能粘贴';
  await home.paste();
  assert.equal(home.data.text, ui.clipboard);
  home.login();
  inbox.login();
  mine.account();
  mine.openMenu({ currentTarget: { dataset: { id: 'settings' } } });
  assert.deepEqual(ui.urls, ['/pages/account/index', '/pages/account/index', '/pages/account/index', '/pages/settings/index']);

  account.onLoad();
  account.onShow();
  assert.equal(account.data.recovery, 'checking');
  t.mock.timers.tick(5000);
  assert.equal(await restore, null);
  assert.equal(aborted, 1);
  assert.equal(account.data.recovery, 'retry');
  assert.deepEqual(ui.storage.get(SESSION_KEY), cached);
  assert.equal(ui.logins, 1);

  wx.request = originalRequest;
  // 恢复超时也不能跳过资料发起新登录；手动登录失败不能丢掉原凭证。
  await account.confirm({ detail: { value: { nickname: '' } } });
  assert.match(account.data.error, /选择头像并填写昵称/);
  assert.equal(ui.logins, 1);
  ui.handle = (req, base) => req.path === '/api/v1/auth/wechat' ? rejected(503, 50300) : base();
  account.chooseAvatar({ detail: { avatarUrl: 'wxfile://tmp_retry_avatar.png' } });
  account.updateNickname({ detail: { value: '还未保存的昵称' } });
  await account.confirm({ detail: { value: { nickname: account.data.nickname } } });
  assert.match(account.data.error, /暂不可用/);
  assert.deepEqual(ui.storage.get(SESSION_KEY), cached);
  assert.equal(ui.uploads.length, 0);
  ui.handle = undefined;
  account.retrySession();
  assert.deepEqual(await reopened.restoreSession(), fixtures.a);
  assert.equal(account.data.signedIn, true);
  assert.equal(account.data.nickname, fixtures.a.nickname);
  assert.equal(account.data.selectedAvatar, '');
  assert.equal(ui.logins, 2, '恢复原凭证不再调用 wx.login');
  assert.equal(reopened.sessionView().recovery, 'idle');
  assert.equal(reopened.sessionView().profile.nickname, fixtures.a.nickname);
  assert.equal(ui.calls.some((req) => req.path === '/api/v1/user/profile' && req.method !== 'GET'), false);
  // 超时后才到的旧响应不能替换已经恢复的账号。
  hangingRequest.success({ statusCode: 200, data: success(fixtures.b).envelope });
  await tick();
  assert.equal(reopened.sessionView().profile.id, fixtures.a.id);
  for (const page of [home, inbox, mine, account]) page.onUnload();
  await reopened.signOut();
});

test('首次启动、过期、损坏、跨 AppID / 版本 / 源站的缓存都不自动发起微信登录', async () => {
  const ui = fixtureWx();
  const first = await load('state/session.ts', true);
  assert.equal(await first.restoreSession(), null);
  assert.deepEqual(ui.calls, []);
  await first.signIn();
  const valid = ui.storage.get(SESSION_KEY);
  const before = ui.calls.length;
  for (const invalid of [false, { ...valid, expiresAt: Date.now() - 1000 }, { ...valid, token: 'invalid' },
    { ...valid, appId: 'wx0000000000000002' }, { ...valid, envVersion: 'trial' }, { ...valid, origin: 'https://example.invalid' }]) {
    ui.storage.set(SESSION_KEY, invalid);
    const reopened = await load('state/session.ts', true);
    assert.equal(await reopened.restoreSession(), null);
    assert.equal(reopened.sessionView().recovery, 'idle');
    assert.equal(ui.storage.size, 0);
  }
  assert.equal(ui.calls.length, before);
  assert.equal(ui.logins, 1);
});

test('服务端拒绝会话或返回不同账号时清除缓存，不自动重登', async () => {
  const ui = fixtureWx();
  const first = await load('state/session.ts', true);
  await first.signIn();
  const valid = ui.storage.get(SESSION_KEY);
  for (const reply of [rejected(401, 40100), success(fixtures.b)]) {
    ui.storage.set(SESSION_KEY, valid);
    ui.handle = (request, base) => request.path === '/api/v1/user/profile' ? reply : base();
    const reopened = await load('state/session.ts', true);
    assert.equal(await reopened.restoreSession(), null);
    assert.equal(reopened.sessionView().profile, null);
    assert.equal(reopened.sessionView().recovery, 'idle');
    assert.equal(ui.storage.size, 0);
  }
  assert.equal(ui.logins, 1);
});

test('主动退出后重开不恢复登录，退出前发出的恢复请求也不能覆盖新账号', async () => {
  const ui = fixtureWx();
  const first = await load('state/session.ts', true);
  await first.signIn();
  let finish;
  ui.handle = (request, base) => request.path === '/api/v1/user/profile' && request.authorization === 'Bearer ' + 'a'.repeat(43)
    ? new Promise((resolve) => { finish = resolve; }) : base();
  const reopened = await load('state/session.ts', true);
  const restoring = reopened.restoreSession();
  await tick();
  assert.equal(await reopened.signOut(), true);
  assert.equal(ui.storage.size, 0);
  const following = await load('state/session.ts', true);
  assert.equal(await following.restoreSession(), null);
  assert.equal(ui.logins, 1);
  ui.actor = 'b';
  await reopened.signIn();
  finish(success(fixtures.a));
  assert.equal(await restoring, null);
  assert.deepEqual(reopened.sessionView().profile, fixtures.b);
  assert.equal(ui.storage.get(SESSION_KEY).userId, fixtures.b.id);
});
