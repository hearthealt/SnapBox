const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, tick } = require('./wx-fixture.cjs');

const original = id => `/api/v1/attachments/${id}/content`;
const thumb = id => original(id) + '?variant=thumb';

function downloads(ui) {
  const requests = [];
  wx.downloadFile = ({ url, header, success }) => {
    const parsed = new URL(url);
    const local = `wxfile://tmp_preview_${requests.length}.jpg`;
    requests.push({ path: parsed.pathname + parsed.search, token: header.Authorization, complete() {
      ui.files.set(local, new Uint8Array([1, 2, 3]));
      success({ statusCode: 200, tempFilePath: local });
    } });
    return { abort() {} };
  };
  return requests;
}

test('并发缩略图下载合并，回页复用临时文件，失效或换号重新请求', async () => {
  const ui = fixtureWx(), requests = downloads(ui);
  const session = await load('state/session.ts'), { readMedia } = await load('state/media-read.ts');
  await session.signIn();
  const revision = session.sessionView().revision, path = thumb(101);
  const first = readMedia(revision, path, false, 'preview');
  assert.equal(readMedia(revision, path), first);
  assert.equal(requests.length, 1);
  requests[0].complete();
  const local = await first;
  assert.equal(await readMedia(revision, path), local);
  assert.equal(requests.length, 1);
  await assert.rejects(readMedia(revision, path, true), /未下载/);
  ui.files.delete(local);
  const reopened = readMedia(revision, path);
  requests[1].complete();
  assert.notEqual(await reopened, local);
  await session.signOut();

  ui.actor = 'b';
  await session.signIn();
  await assert.rejects(readMedia(revision, path), /登录状态/);
  const switched = readMedia(session.sessionView().revision, path);
  assert.equal(requests.length, 3);
  assert.equal(requests[2].token, 'Bearer ' + 'b'.repeat(43));
  requests[2].complete();
  await switched;
  await session.signOut();
});

test('缩略图满载时原图可先下载，退出后不启动旧队列', async () => {
  const ui = fixtureWx(), requests = downloads(ui);
  const session = await load('state/session.ts'), { readMedia } = await load('state/media-read.ts');
  await session.signIn();
  const revision = session.sessionView().revision;
  const queued = [101, 102, 103, 104].map(id => readMedia(revision, thumb(id), false, 'preview'));
  const settled = Promise.allSettled(queued);
  assert.deepEqual(requests.map(x=>x.path), [101, 102, 103].map(thumb));
  const open = readMedia(revision, original(105));
  assert.equal(requests[3].path, original(105));
  requests[3].complete();
  await open;
  await session.signOut();
  requests.slice(0, 3).forEach(x=>x.complete());
  assert.equal(requests.length, 4);
  assert.deepEqual((await settled).map(x=>x.status), ['rejected','rejected','rejected','rejected']);
});

test('预览与相册复用近期原图，离线只有缩略图时不会当作原图打开', async () => {
  const ui = fixtureWx(), requests = downloads(ui);
  const auth = await load('state/session.ts'), { readMedia } = await load('state/media-read.ts');
  const { openImage } = await load('state/media-draft.ts');
  await auth.signIn();
  try {
    const id='106', revision=auth.sessionView().revision;
    const preview=readMedia(revision,thumb(id));
    requests[0].complete();
    const file={id,kind:'image',local:await preview,remote:original(id),durationMs:0};
    await assert.rejects(openImage(file,()=>true,true,true),/未下载/);
    assert.equal(ui.previews,undefined);
    const open=openImage(file,()=>true,false,true);
    assert.equal(requests[1].path,original(id));
    requests[1].complete(); await open;
    assert.deepEqual(ui.previews,['wxfile://tmp_preview_1.jpg']);
    assert.equal(await readMedia(revision,original(id)),'wxfile://tmp_preview_1.jpg');
    assert.equal(requests.length,2);
  } finally { await auth.signOut(); }
});

test('记录行接近屏幕才下载缩略图，同路径属性更新不重复下载', async () => {
  const ui = fixtureWx(), requests = downloads(ui);
  const session = await load('state/session.ts');
  await session.signIn();
  let options, observe, disconnected = 0;
  global.Component = value => { options = value; };
  try { await load('components/record-row/index.ts', true); }
  finally { delete global.Component; }
  const row = { ...options.methods, data: { ...options.data, item: { coverPath: thumb(101) } },
    setData(patch) { Object.assign(this.data, patch); },
    createIntersectionObserver() { return {
      relativeToViewport() { return this; }, observe(selector, handler) { observe = handler; },
      disconnect() { disconnected++; },
    }; },
  };
  options.lifetimes.attached.call(row);
  options.lifetimes.ready.call(row);
  observe({ intersectionRatio: 0 });
  assert.equal(requests.length, 0);
  observe({ intersectionRatio: 0.5 });
  row.loadCover();
  assert.equal(requests.length, 1);
  requests[0].complete();
  await tick();
  assert.equal(row.data.downloaded, 'wxfile://tmp_preview_0.jpg');
  row.loadCover();
  assert.equal(requests.length, 1);
  assert.equal(disconnected, 1);
  options.lifetimes.detached.call(row);
  await session.signOut();
});
