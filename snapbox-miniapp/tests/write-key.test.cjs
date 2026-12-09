const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { load } = require('./load-miniapp.cjs');

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function sources(t, native, web) {
  const wx = Object.getOwnPropertyDescriptor(globalThis, 'wx');
  const crypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'wx', { value: native, configurable: true });
  Object.defineProperty(globalThis, 'crypto', { value: web, configurable: true });
  t.after(() => {
    if (wx) Object.defineProperty(globalThis, 'wx', wx); else delete globalThis.wx;
    if (crypto) Object.defineProperty(globalThis, 'crypto', crypto); else delete globalThis.crypto;
  });
}

test('编号优先使用微信随机数，接受跨上下文和带偏移量的缓冲区', async (t) => {
  const buffer = runInNewContext('Uint8Array.from({ length: 16 }, (_, i) => i).buffer');
  assert.equal(buffer instanceof ArrayBuffer, false);
  const storage = new Uint8Array(22).fill(255);
  storage.set(new Uint8Array(buffer), 3);
  const shape = [buffer, storage.subarray(3, 19)];
  sources(t, {
    getRandomValues({ length, success }) {
      assert.equal(length, 16);
      success({ randomValues: shape.shift() });
    },
  }, undefined);
  const { newWriteKey } = await load('platform/write-key.ts', true);
  const expected = '00010203-0405-4607-8809-0a0b0c0d0e0f';
  assert.equal(await newWriteKey(), expected);
  assert.equal(await newWriteKey(), expected);
  assert.equal(storage[9], 6, '格式化不修改平台原始缓冲区');
});

test('微信随机接口缺失、失败、抛异常或结果不正确时可以用兼容随机数', async (t) => {
  const native = {};
  sources(t, native, { getRandomValues(bytes) { bytes.fill(0x2a); return bytes; } });
  const { newWriteKey } = await load('platform/write-key.ts', true);
  for (const value of [undefined,
    ({ fail }) => fail({ errMsg: '不支持' }),
    () => { throw new Error('不支持'); },
    ({ success }) => success({ randomValues: new ArrayBuffer(8) }),
    ({ success }) => success(undefined),
  ]) {
    native.getRandomValues = value;
    assert.equal(await newWriteKey(), '2a2a2a2a-2a2a-4a2a-aa2a-2a2a2a2a2a2a');
  }
});

test('两种安全随机数都不可用时，同毫秒生成的保存与上传编号也不同', async (t) => {
  sources(t, {}, { getRandomValues() { throw new Error('不可用'); } });
  t.mock.method(Date, 'now', () => 1_800_000_000_000);
  t.mock.method(Math, 'random', () => 0.25);
  const { newWriteKey } = await load('platform/write-key.ts', true);
  const keys = await Promise.all(Array.from({ length: 520 }, () => newWriteKey()));
  assert.ok(keys.every((key) => uuid.test(key)));
  assert.equal(new Set(keys).size, keys.length);
});

test('微信接口不回调时有限等待，忽略晚回调，后续请求不逐个等待', async (t) => {
  let calls = 0;
  let callback;
  sources(t, { getRandomValues({ success }) { calls++; callback = success; } }, undefined);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { newWriteKey } = await load('platform/write-key.ts', true);
  const pending = newWriteKey();
  t.mock.timers.tick(450);
  const first = await pending;
  callback({ randomValues: new ArrayBuffer(16) });
  const second = await newWriteKey();
  assert.match(first, uuid);
  assert.match(second, uuid);
  assert.notEqual(first, second);
  assert.equal(calls, 1);
});
