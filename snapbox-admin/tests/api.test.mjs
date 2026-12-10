import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, request, setCsrf, statusText } from '../src/api.ts';

const reply = (status, code, data = null, message = 'fixture') => new Response(JSON.stringify({ code, message, data, requestId: 'req_test' }), { status });
test('管理端修改请求先取会话 CSRF，不持久化或自动重试失败操作', async (t) => {
  setCsrf('');
  let count = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    count++;
    assert.equal(init.credentials, 'same-origin'); assert.equal(init.cache, 'no-store');
    if (url.endsWith('/auth/csrf')) return reply(200, 0, { csrfToken: 'fixture-token' });
    assert.equal(init.method, 'POST'); assert.equal(init.headers['X-CSRF-Token'], 'fixture-token');
    return reply(403, 40322);
  });
  await assert.rejects(request('/settings/publish', { body: { expectedVersion: '1' } }), (e) => e instanceof ApiError && e.code === 40322);
  assert.equal(count, 2);
  assert.equal(fetch.mock.calls[0].arguments[0], '/admin-api/v1/auth/csrf');
  await assert.rejects(request('/settings/publish', { body: {} }), ApiError);
  assert.equal(count, 4);
});

test('登录错误提示只显示文案，请求编号保留在错误对象中', async (t) => {
  setCsrf('fixture-token');
  t.after(() => setCsrf(''));
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, '/admin-api/v1/auth/login');
    return reply(401, 40120, null, '用户名或密码不正确');
  });
  await assert.rejects(request('/auth/login', { body: { username: 'tester', password: 'incorrect' } }), (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 401);
    assert.equal(error.code, 40120);
    assert.equal(error.requestId, 'req_test');
    assert.equal(statusText(error), '用户名或密码不正确');
    return true;
  });
});

test('收纳关键词仅在 POST 请求体内发送，不进入 URL 或缓存', async (t) => {
  setCsrf('');
  t.after(() => setCsrf(''));
  const signal = new AbortController().signal;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.signal, signal);
    assert.equal(init.cache, 'no-store');
    if (url === '/admin-api/v1/auth/csrf') return reply(200, 0, { csrfToken: 'fixture-token' });
    assert.equal(url, '/admin-api/v1/records/search');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['X-CSRF-Token'], 'fixture-token');
    assert.deepEqual(JSON.parse(init.body), { keyword: '合成关键词 25%', page: 1, size: 20 });
    return reply(200, 0, { items: [], total: 0, page: 1, size: 20 });
  });
  const page = await request('/records/search', { body: { keyword: '合成关键词 25%', page: 1, size: 20 }, signal });
  assert.equal(page.total, 0);
});
