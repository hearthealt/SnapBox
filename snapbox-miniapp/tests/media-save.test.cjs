const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, success, rejected, tick } = require('./wx-fixture.cjs');

const picture = id => ({ id, kind: 'image', local: `wxfile://${id}.png`, durationMs: 0 });
const voice = { id: 'voice', kind: 'voice', local: 'wxfile://voice.mp3', durationMs: 3200 };
const created = { id: '91', title: '测试收纳', contentType: 6, status: 0, version: 1, createdAt: '2026-12-08T08:00:00Z' };

function heldUploads() {
  const calls = [];
  wx.uploadFile = options => {
    const call = { options, finish(reply) { options.success({ statusCode: reply.status, data: JSON.stringify(reply.envelope) }); } };
    calls.push(call);
    return { abort() {}, onProgressUpdate(onUpdate) { call.progress = progress => onUpdate({ progress }); } };
  };
  return calls;
}
const staged = (id, extra = {}) => success({ id, status: 'STAGED', ...extra });

test('最多两项并发上传，返回顺序不打乱，并节流原生上传进度', async () => {
  fixtureWx();
  const calls = heldUploads();
  const auth = await load('state/session.ts');
  const { mediaDraft } = await load('state/media-draft.ts');
  await auth.signIn();
  try {
    const progress = [];
    const prepared = mediaDraft({}).prepare(auth.sessionView().revision, [picture('a'), voice, picture('c')],
      (id, state, pct) => { if (state === 'uploading' && pct !== undefined) progress.push([id, pct]); });
    await tick();
    assert.deepEqual(calls.map(({ options }) => options.filePath), ['wxfile://a.png', voice.local]);
    for (const n of [3, 11, 12, 15, 65, 64, 100, 100]) calls[0].progress(n);
    assert.deepEqual(progress, [['a', 11], ['a', 65], ['a', 100]]);
    assert.equal(calls[1].options.formData.durationMs, '3200');
    calls[1].finish(staged('22'));
    await tick();
    assert.equal(calls.length, 3);
    assert.equal(calls[2].options.filePath, 'wxfile://c.png');
    calls[2].finish(staged('33'));
    calls[0].finish(staged('11'));
    assert.deepEqual((await prepared).ids, ['11', '22', '33']);
  } finally { await auth.signOut(); }
});

test('并发上传一项失败不继续发送，等待已发项并复用有效回执和失败项写键', async () => {
  fixtureWx();
  const calls = heldUploads();
  const auth = await load('state/session.ts');
  const { mediaDraft } = await load('state/media-draft.ts');
  await auth.signIn();
  try {
    const draft = mediaDraft({}), revision = auth.sessionView().revision;
    const files = ['a','b','c'].map(picture);
    let settled = false;
    const started = draft.prepare(revision, files, () => {});
    const expected = assert.rejects(started, { status: 422 }).then(() => { settled = true; });
    await tick();
    calls[0].finish(rejected(422,42200));
    await tick();
    assert.equal(settled, false);
    assert.equal(calls.length, 2);
    calls[1].finish(staged('22'));
    await expected;
    assert.equal(calls.length, 2);
    const retry = draft.prepare(revision, files, () => {});
    await tick();
    const after = calls.slice(2);
    assert.deepEqual(after.map(x=>x.options.filePath), ['wxfile://a.png','wxfile://c.png']);
    assert.equal(after[0].options.formData.uploadKey,calls[0].options.formData.uploadKey);
    after[0].finish(staged('11')); after[1].finish(staged('33'));
    assert.deepEqual((await retry).ids,['11','22','33']);
  } finally { await auth.signOut(); }
});

test('单附件使用新版上传回执查重，保留旧版回退和重复确认', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  const { TextSave } = await load('state/text-save.ts');
  const { saveNew } = await load('state/save-new.ts');
  const { mediaDraft } = await load('state/media-draft.ts');
  await auth.signIn();
  try {
    const matched = {id:'42',title:'已收纳的录音',status:0};
    let legacy = false, confirm = false, prompts = 0;
    wx.uploadFile = ({formData,success:done})=>{
      assert.equal(formData.checkDuplicate,'true');
      const reply = staged('17',legacy ? {} : {duplicateMatches:formData.kind==='voice'?[matched]:[]});
      done({statusCode:200,data:JSON.stringify(reply.envelope)});
      return {abort(){}};
    };
    wx.showModal = ({title,content,success:done})=>{
      assert.equal(title,'已有相同收纳');
      assert.match(content,/已收纳的录音/);
      prompts++;
      done({confirm});
    };
    ui.handle = (request,base)=>{
      if(request.path==='/api/v1/records/duplicates') {
        assert.deepEqual(request.body.attachmentIds,['17']);
        return success([matched]);
      }
      if(request.path==='/api/v1/records'&&request.method==='POST') return success(created,201);
      return base();
    };
    const save = file=>{
      const draft=mediaDraft({}), revision=auth.sessionView().revision;
      return saveNew(new TextSave(),{content:'',sourceType:2},[file],check=>draft.prepare(revision,[file],()=>{},check),()=>true);
    };
    const calls = () => ui.calls.filter(r=>r.method==='POST'&&r.path.startsWith('/api/v1/records')).map(r=>r.path);
    assert.equal(await save(picture('shot')),'online');
    assert.deepEqual(calls(),['/api/v1/records']);
    assert.equal(await save(voice),'cancelled');
    assert.equal(prompts,1);
    assert.deepEqual(calls(),['/api/v1/records']);
    legacy=true; confirm=true;
    assert.equal(await save(voice),'online');
    assert.deepEqual(calls(),['/api/v1/records','/api/v1/records/duplicates','/api/v1/records']);
    assert.equal(prompts,2);
  } finally { await auth.signOut(); }
});

test('选图请求原始文件，不让微信先压缩截图', async () => {
  fixtureWx();
  const { choosePhotos } = await load('platform/actions.ts');
  wx.chooseMedia = options => {
    assert.deepEqual(options.sizeType,['original']);
    options.success({tempFiles:[{tempFilePath:'wxfile://screenshot.png',size:491_520}]});
  };
  assert.equal((await choosePhotos(1))[0].path,'wxfile://screenshot.png');
});
