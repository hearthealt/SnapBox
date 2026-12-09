const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, fixtures, success, rejected, tick, SESSION_KEY } = require('./wx-fixture.cjs');

test('开发版真机未配置局域网时，不索取微信 code', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts', true);
  for (const platform of ['ios', 'android']) {
    ui.platform = platform;
    await assert.rejects(auth.signIn(), /尚未配置/);
  }
  assert.equal(ui.logins, 0);
  assert.deepEqual(ui.calls, []);
});

async function localApiForTest(t, lanOrigin, httpsOrigin = '') {
  const { localApi } = await import('../local-api.example.ts');
  const original = { ...localApi };
  t.after(() => { Object.assign(localApi, original); });
  return Object.assign(localApi, { lanOrigin, httpsOrigin });
}

test('体验版和正式版走固定的线上 HTTPS，不使用开发版配置', async (t) => {
  const online = 'https://api.kunstone.com';
  await localApiForTest(t, 'http://192.168.8.20:8080', 'https://develop.example.invalid');
  for (const env of ['trial', 'release']) {
    const ui = fixtureWx();
    ui.env = env;
    ui.platform = 'ios';
    const auth = await load('state/session.ts', true);
    assert.deepEqual(await auth.signIn(), fixtures.a);
    assert.equal(ui.logins, 1);
    assert.deepEqual(ui.calls.map(({ url }) => url.origin), [online, online]);
    const cached = ui.storage.get(SESSION_KEY);
    assert.equal(cached.origin, online);
    assert.equal(cached.envVersion, env);
  }
});

test('开发版线上 HTTPS 优先于局域网，模拟器和真机都用该源站', async (t) => {
  const online = 'https://api.kunstone.com';
  await localApiForTest(t, 'http://192.168.8.20:8080', ` ${online}/ `);
  const ui = fixtureWx();
  const { apiOrigin } = await load('config/api.ts');
  const auth = await load('state/session.ts', true);
  for (const platform of ['devtools', 'android', 'ios']) {
    ui.platform = platform;
    assert.equal(apiOrigin(), online);
  }
  assert.deepEqual(await auth.signIn(), fixtures.a);
  assert.deepEqual(ui.calls.map(({ url }) => url.origin), [online, online]);
  assert.equal(ui.storage.get(SESSION_KEY).origin, online);
});

test('开发版 HTTPS 不接受 HTTP 或带接口路径的地址，也不会静默回退', async (t) => {
  const config = await localApiForTest(t, 'http://192.168.8.20:8080');
  const ui = fixtureWx();
  const auth = await load('state/session.ts', true);
  for (const address of ['http://api.kunstone.com', 'https://api.kunstone.com/api/v1']) {
    config.httpsOrigin = address;
    await assert.rejects(auth.signIn(), /合法的 HTTPS 域名/);
  }
  assert.equal(ui.logins, 0);
  assert.deepEqual(ui.calls, []);
});

test('开发版使用显式配置的局域网地址，登录凭证绑定该源站', async (t) => {
  const lan = 'http://192.168.8.20:8080';
  await localApiForTest(t, ` ${lan}/ `);
  const ui = fixtureWx();
  const { apiOrigin } = await load('config/api.ts');
  const auth = await load('state/session.ts', true);
  for (const platform of ['devtools', 'android', 'ios']) {
    ui.platform = platform;
    assert.equal(apiOrigin(), lan);
  }
  assert.deepEqual(await auth.signIn(), fixtures.a);
  assert.equal(ui.logins, 1);
  assert.deepEqual(ui.calls.map(({ url }) => url.origin), [lan, lan]);
  assert.equal(ui.storage.get(SESSION_KEY).origin, lan);
});

test('局域网只接受带有效端口的私有 IPv4 源站；无效配置不请求网络', async (t) => {
  const config = await localApiForTest(t, '');
  const ui = fixtureWx();
  const { apiOrigin } = await load('config/api.ts');
  const auth = await load('state/session.ts', true);
  for (const origin of ['http://10.0.0.1:1', 'http://172.16.0.2:65535', 'http://172.31.255.250:8080']) {
    config.lanOrigin = origin;
    assert.equal(apiOrigin(), origin);
  }
  for (const origin of ['https://192.168.8.20:8080', 'http://192.168.8.20', 'http://192.168.8.20:0',
    'http://192.168.8.20:65536', 'http://127.0.0.1:8080', 'http://172.15.0.2:8080', 'http://172.32.0.2:8080',
    'http://192.168.8.256:8080', 'http://192.168.008.20:8080', 'http://8.8.8.8:8080', 'http://example.com:8080',
    'http://192.168.8.20:8080/api/v1', 'http://192.168.8.20:8080?next=1', 'http://192.168.8.20:8080@evil.invalid']) {
    config.lanOrigin = origin;
    await assert.rejects(auth.signIn(), /HTTP 私有 IPv4 地址和端口/);
  }
  assert.equal(ui.logins, 0);
  assert.deepEqual(ui.calls, []);
});

test('会话获取合并重复点击，用 Bearer 验证资料；退出立即清除内存和登录凭证', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts', true);
  const login = auth.signIn();
  assert.equal(auth.signIn(), login);
  assert.deepEqual(await login, fixtures.a);
  assert.equal(ui.logins, 1);
  assert.deepEqual(ui.calls[0].body, { code: 'wechat-code-a' });
  assert.equal(ui.calls[0].url.origin, 'http://127.0.0.1:8080');
  assert.equal(ui.calls[1].authorization, `Bearer ${'a'.repeat(43)}`);
  const revision = auth.sessionView().revision;
  assert.deepEqual(Object.keys(auth.sessionView()), ['profile', 'revision', 'recovery']);
  const { expiresAt, ...remembered } = ui.storage.get(SESSION_KEY);
  assert.ok(expiresAt > Date.now());
  assert.deepEqual(remembered, { appId: ui.appId, envVersion: ui.env, origin: 'http://127.0.0.1:8080',
    userId: fixtures.a.id, token: 'a'.repeat(43) });
  ui.handle = (request, base) => request.path.endsWith('/logout') ? undefined : base();
  const revoked = auth.signOut();
  assert.equal(auth.sessionView().profile, null);
  assert.ok(auth.sessionView().revision > revision);
  assert.equal(await revoked, false);
  assert.equal(ui.storage.size, 0);
});

test('失败不静默重试 wx.login；资料对不上时不建立会话', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts', true);
  ui.failLogin = true;
  await assert.rejects(auth.signIn(), /微信未能登录/);
  assert.equal(ui.logins, 1);
  assert.deepEqual(ui.calls, []);
  ui.failLogin = false;
  ui.handle = (request, base) => request.path.endsWith('/profile') ? success(fixtures.b) : base();
  await assert.rejects(auth.signIn(), { kind: 'protocol' });
  assert.equal(auth.sessionView().profile, null);
  ui.handle = (request, base) => request.path.endsWith('/wechat') ? rejected(400, 40001) : base();
  await assert.rejects(auth.signIn(), /凭证已失效/);
  assert.equal(ui.logins, 3);
  assert.equal(auth.sessionView().profile, null);
});

test('已有账号登录等待服务端确认资料，不能合并到另一种登录方式', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts', true);
  const saved = {...fixtures.a, avatarPath: '/api/v1/user/profile/avatar'};
  let finish;
  ui.handle = (request, base) => request.path === '/api/v1/user/profile'
    ? new Promise((resolve) => { finish = resolve; }) : base();
  const pending = auth.signIn('saved-profile');
  assert.equal(auth.signIn('saved-profile'), pending);
  await assert.rejects(auth.signIn(), /正在登录/);
  await tick();
  assert.equal(ui.logins, 1);
  assert.equal(auth.sessionView().profile, null);
  assert.equal(ui.storage.size, 0);
  finish(success(saved));
  assert.deepEqual(await pending, saved);
  assert.deepEqual(auth.sessionView().profile, saved);
  assert.equal(ui.storage.get(SESSION_KEY).avatarPath, undefined);
  await auth.signOut();
});

test('同一会话的 401 会清会话，旧账号的晚到 401 不影响新账号', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts', true);
  await auth.signIn();
  let finish;
  ui.handle = (request, base) => request.path.endsWith('/records') ? new Promise((resolve) => { finish = resolve; }) : base();
  const old = auth.requestForSession(auth.sessionView().revision, '/api/v1/records', {}, (value) => value);
  const oldRejected = assert.rejects(old, { kind: 'session' });
  await tick();
  assert.equal(await auth.signOut(), true);
  ui.actor = 'b';
  await auth.signIn();
  finish(rejected(401, 40100));
  await oldRejected;
  assert.deepEqual(auth.sessionView().profile, fixtures.b);
  ui.handle = (request, base) => request.path.endsWith('/records') ? rejected(401, 40100) : base();
  await assert.rejects(auth.requestForSession(auth.sessionView().revision, '/api/v1/records', {}, (value) => value), { status: 401 });
  assert.equal(auth.sessionView().profile, null);
  assert.equal(ui.logins, 2);
  assert.equal(ui.storage.size, 0);
});
