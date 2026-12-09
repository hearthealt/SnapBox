const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

const fixtures = {
  a: { id: '9007199254740993', nickname: '联调甲', zoneId: 'Asia/Shanghai' },
  b: { id: '9007199254740995', nickname: '联调乙', zoneId: 'Asia/Shanghai' },
};
const success = (data, status = 200) => ({ status, envelope: { code: 0, message: 'success', data, requestId: 'req_fixture' } });
const rejected = (status, code) => ({ status, envelope: { code, message: '上游明细不应外显', data: null } });
const tick = () => new Promise((resolve) => setImmediate(resolve));
const SESSION_KEY = 'snapbox.auth.session.v1';

function fixtureWx() {
  const ui = {
    actor: 'a', appId: 'wx0000000000000001', env: 'develop', platform: 'devtools', calls: [], logins: 0, toasts: [], urls: [], storage: new Map(),
    network: 'wifi', uploads: [], clipboard: '', copy: '', back: 0, warnings: 0, pulls: 0, confirm: true, handle: undefined,
  };
  const fs = new Map();
  const dirs = new Set();
  const networkObservers = new Set();
  ui.setNetwork = (network) => {
    ui.network = network;
    for (const observe of networkObservers) observe({networkType:network,isConnected:network!=='none'});
  };
  const fileSystem = {
    accessSync(path) { if (!fs.has(path) && !dirs.has(path)) throw new Error('not found'); },
    mkdirSync(path) { dirs.add(path); },
    writeFileSync(path, value) { fs.set(path, value); },
    readFileSync(path) { this.accessSync(path); return fs.get(path); },
    statSync(path) { this.accessSync(path); return {size:Buffer.byteLength(fs.get(path))}; },
    copyFileSync(from, to) { this.accessSync(from); fs.set(to, fs.get(from)); },
    renameSync(from, to) { this.copyFileSync(from,to); fs.delete(from); },
    readdirSync(path) { return [...fs.keys()].filter((name) => name.startsWith(`${path}/`)).map((name) => name.slice(path.length + 1)); },
    unlinkSync(path) { fs.delete(path); },
  };
  ui.files = fs;
  const checkedKey = (key) => { assert.equal(key, SESSION_KEY, '只能访问登录凭证缓存'); return key; };
  global.wx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getFileSystemManager: () => fileSystem,
    getStorageSync: (key) => structuredClone(ui.storage.get(checkedKey(key))),
    setStorageSync: (key, data) => ui.storage.set(checkedKey(key), structuredClone(data)),
    removeStorageSync: (key) => ui.storage.delete(checkedKey(key)),
    getAccountInfoSync: () => ({ miniProgram: { appId: ui.appId, envVersion: ui.env } }),
    getDeviceInfo: () => ({ platform: ui.platform }),
    getNetworkType: ({success:done}) => queueMicrotask(() => done({networkType:ui.network})),
    onNetworkStatusChange: (observe) => networkObservers.add(observe),
    login({ success, fail }) {
      ui.logins++;
      const code = `wechat-code-${ui.actor}`;
      queueMicrotask(() => ui.failLogin ? fail({ errMsg: 'synthetic platform failure' }) : success({ code }));
    },
    getRandomValues({ length, success }) { queueMicrotask(() => success({ randomValues: Uint8Array.from(randomBytes(length)).buffer })); },
    request(options) {
      const url = new URL(options.url);
      const request = { url, path: url.pathname, method: options.method,
        authorization: options.header.Authorization, key: options.header['Idempotency-Key'], version: options.header['X-Record-Version'], body: options.data ? JSON.parse(options.data) : undefined };
      ui.calls.push(request);
      const base = () => {
        if (request.path === '/api/v1/auth/wechat') {
          assert.equal(request.authorization, undefined);
          const actor = request.body.code.slice(-1);
          return success({ user: fixtures[actor], token: actor.repeat(43), tokenType: 'Bearer', expiresAt: new Date(Date.now() + 86400000).toISOString() });
        }
        const actor = request.authorization?.slice(7, 8);
        if (!fixtures[actor]) return rejected(401, 40100);
        if (request.path === '/api/v1/user/profile') return success(fixtures[actor]);
        if (request.path === '/api/v1/auth/logout') return success({ loggedOut: true });
        if (request.path === '/api/v1/records') return success({ items: [], nextCursor: null });
        if (request.path === '/api/v1/tags') return success([]);
        return rejected(404, 40400);
      };
      void Promise.resolve().then(() => ui.network === 'none' ? undefined : ui.handle ? ui.handle(request, base) : base()).then((reply) => {
        if (reply) options.success({ statusCode: reply.status, data: reply.envelope });
        else options.fail({ errMsg: 'synthetic transport error' });
      }, () => options.fail({ errMsg: 'synthetic transport error' }));
      return { abort() {} };
    },
    uploadFile(options) {
      const request = {path:options.filePath,fields:options.formData,authorization:options.header.Authorization};
      ui.uploads.push(request);
      queueMicrotask(() => {
        if (ui.network === 'none' || !fs.has(request.path)) { options.fail({errMsg:'synthetic transfer failure'}); return; }
        const reply=ui.handleUpload?.(request) || success({id:String(31_000+ui.uploads.length),status:'STAGED'});
        options.success({statusCode:reply.status,data:JSON.stringify(reply.envelope)});
      });
      return { abort() {} };
    },
    previewImage({urls}) { ui.previews = urls; },
    navigateTo({ url, fail }) {
      ui.urls.push(url);
      const errMsg = ui.navigateError;
      if (errMsg) queueMicrotask(() => fail?.({ errMsg }));
    },
    switchTab: ({ url }) => ui.urls.push(url),
    navigateBack: () => { ui.back++; },
    enableAlertBeforeUnload: () => { ui.warnings++; },
    disableAlertBeforeUnload: ({ complete }) => { ui.warnings = 0; complete(); },
    stopPullDownRefresh: () => { ui.pulls++; },
    showToast: ({ title }) => ui.toasts.push(title),
    showModal: ({ success: done }) => done?.({ confirm: ui.confirm, cancel: !ui.confirm }),
    getClipboardData: ({ success: done }) => done({ data: ui.clipboard }),
    setClipboardData: ({ data }) => { ui.copy = data; },
  };
  return ui;
}

module.exports = { fixtureWx, fixtures, success, rejected, tick, SESSION_KEY };
