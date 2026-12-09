const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, fixtures, success, rejected, tick, SESSION_KEY } = require('./wx-fixture.cjs');

test('未启用局域网时，真机和发布环境缺少 HTTPS 就不索取微信 code', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts', true);
  for (const [env, platform] of [['trial', 'devtools'], ['release', 'devtools'], ['develop', 'ios'], ['develop', 'android']]) {
    ui.env = env;
    ui.platform = platform;
    await assert.rejects(auth.signIn(), /尚未配置/);
  }
  assert.equal(ui.logins, 0);
  assert.deepEqual(ui.calls, []);
});

async function localApiForTest(t, origin) {
  const { localApi } = await import('../local-api.example.ts');
  const original = localApi.lanOrigin;
  t.after(() => { localApi.lanOrigin = original; });
  localApi.lanOrigin = origin;
  return localApi;
}

test('明确配置局域网后，只有开发版使用它，登录凭证绑定该源站', async (t) => {
  const lan = 'http://192.168.8.20:8080';
  await localApiForTest(t, ` ${lan}/ `);
  const ui = fixtureWx();
  const { apiOrigin } = await load('config/api.ts');
  const auth = await load('state/session.ts', true);
  for (const env of ['trial', 'release']) {
    ui.env = env;
    await assert.rejects(auth.signIn(), /尚未配置/);
  }
  assert.equal(ui.logins, 0);
  assert.deepEqual(ui.calls, []);

  ui.env = 'develop';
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
