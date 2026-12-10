import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, request, setCsrf } from '../src/api.ts';

const reply = (status, code, data = null) => new Response(JSON.stringify({ code, message: 'fixture', data, requestId: 'req_test' }), { status });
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
