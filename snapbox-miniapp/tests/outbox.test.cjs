const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, success, rejected, tick, SESSION_KEY } = require('./wx-fixture.cjs');

const input = value => ({detail:{value}});
const tapKey = key => ({currentTarget:{dataset:{key}}});
const created = title => ({id:'9223372036854775400',title,contentType:0,status:0,version:1,createdAt:'2026-12-09T08:00:00Z'});
const isWrite = r => r.path === '/api/v1/records' && r.method === 'POST';
const stored = ui => [...ui.files.keys()].filter(path=>path.includes('/snapbox-outbox-v1/'));

async function page(name) {
  let registered;
  global.Page = value => { registered=value; };
  try { await load(`pages/${name}.ts`,true); }
  finally { delete global.Page; }
  return {...registered,data:structuredClone(registered.data),setData(value,done){Object.assign(this.data,value);done?.();}};
}

test('断网保存图文和录音，结束进程后临时附件仍可读；恢复原会话后补传并清理', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  const box = await load('state/outbox.ts');
  const home = await page('index/index'), inbox = await page('records/index'), editor = await page('records/edit');
  const picture = 'wxfile://tmp/test.png', voice='wxfile://tmp/test.mp3';
  const imageBytes = Buffer.from([0x89,0x50,0x4e,0x47]), voiceBytes=Buffer.from([0xff,0xf3,0x80,0xc4]);
  ui.files.set(picture,imageBytes);ui.files.set(voice,voiceBytes);
  wx.chooseMedia=({success:done})=>done({tempFiles:[{tempFilePath:picture,size:imageBytes.length}]});
  ui.handle = (r,base) => isWrite(r)?success(created(r.body.title || r.body.content),201):base();
  await auth.signIn();
  const credential = ui.storage.get(SESSION_KEY);
  box.showOutbox();
  try {
    await tick();ui.setNetwork('none');
    home.onShow();
    await home.captureImage();
    home.setData({files:[...home.data.files,{id:'synthetic-voice',kind:'voice',local:voice,durationMs:2200}]});
    home.onText(input('门牌信息'));
    await home.save();
    assert.equal(ui.toasts.at(-1),'已存本机，待同步');
    assert.equal(ui.uploads.length,0);
    assert.equal(ui.calls.filter(isWrite).length,0);
    const key=box.pendingItems()[0].key;
    assert.equal(stored(ui).length,3);
    assert.doesNotMatch(ui.files.get(stored(ui).find(p=>p.endsWith('.json'))),new RegExp(credential.token));
    ui.files.delete(picture);ui.files.delete(voice);
    home.onUnload();
    box.hideOutbox();
    // 模拟进程内会话丢失，保留微信的凭证缓存和 USER_DATA_PATH。
    await auth.signOut();ui.storage.set(SESSION_KEY,credential);
    assert.equal(auth.sessionView().profile,null);
    const restarted = await load('state/outbox.ts',true);
    assert.equal(restarted.pendingItems()[0].key,key);
    assert.equal(await restarted.syncOutbox(),0);
    inbox.onShow();assert.equal(inbox.data.pending.length,1);
    inbox.togglePending(tapKey(key));
    assert.deepEqual(inbox.data.pendingOpen.files.map(f=>ui.files.get(f.local)),[imageBytes,voiceBytes]);
    await inbox.openPendingMedia({detail:{id:inbox.data.pendingOpen.files[0].id}});
    assert.deepEqual(ui.previews,[inbox.data.pendingOpen.files[0].local]);
    editor.onLoad({});editor.onShow();
    assert.equal(editor.data.canEdit,true);
    editor.changeTitle(input('离线新建'));editor.changeContent(input('只写文字'));
    await editor.save();
    assert.equal(box.pendingItems().length,2);
    assert.equal(ui.calls.filter(isWrite).length,0);

    box.showOutbox();ui.setNetwork('wifi');
    // 网络监听负责触发恢复与补传，不需要点击登录或保存。
    for(let i=0;i<20 && (box.pendingItems().length || box.outboxBusy());i++) await tick();
    assert.equal(ui.logins,1);
    assert.equal(ui.uploads.length,2);
    assert.deepEqual(ui.uploads.map(r=>r.fields.kind),['image','voice']);
    assert.equal(ui.uploads[1].fields.durationMs,'2200');
    assert.ok(ui.uploads.every(r=>r.authorization==='Bearer '+credential.token));
    assert.deepEqual(ui.calls.filter(isWrite).map(r=>r.body),[
      {content:'门牌信息',sourceType:2,attachmentIds:['31001','31002']}, {content:'只写文字',title:'离线新建',sourceType:0},
    ]);
    assert.deepEqual(box.pendingItems(),[]);
    assert.deepEqual(stored(ui),[]);
    assert.equal(inbox.data.pending.length,0);
  } finally {
    box.hideOutbox();inbox.onUnload();editor.onUnload();home.onUnload();await auth.signOut();
  }
});

test('创建已送达但回执丢失时，重开后从磁盘重放完全相同的 UUID 和附件清单', async () => {
  const ui=fixtureWx(), auth=await load('state/session.ts'), box=await load('state/outbox.ts',true);
  await auth.signIn();
  const local='wxfile://tmp/durable.png';ui.files.set(local,Buffer.from('test'));
  const draft={content:'有图',sourceType:2};
  await box.queueOffline(auth.offlineScope(),draft,[{id:'draft-img',kind:'image',durationMs:0,local}]);
  let first=true;
  ui.handle=(r,base)=>{
    if(!isWrite(r))return base();
    if(first){first=false;return undefined;}
    return success(created('有图'));
  };
  assert.equal(await box.syncOutbox(),0);
  assert.equal(box.pendingItems().length,1);
  assert.ok(stored(ui).some(path=>path.endsWith('.send.json')));
  const restarted=await load('state/outbox.ts',true);
  assert.equal(await restarted.syncOutbox(),1);
  const writes=ui.calls.filter(isWrite);
  assert.equal(writes.length,2);
  assert.equal(writes[0].key,writes[1].key);
  assert.deepEqual(writes[0].body,writes[1].body);
  assert.equal(ui.uploads.length,1);
  assert.deepEqual(stored(ui),[]);
  await auth.signOut();
});

test('待同步按账号、AppID、环境隔离；结果超出安全重放窗口不自动重发', async () => {
  const ui=fixtureWx(), auth=await load('state/session.ts'), box=await load('state/outbox.ts',true);
  await auth.signIn();
  const key='22222222-2222-4222-a222-222222222222', body={content:'私人待确认',sourceType:0};
  await box.queueOffline(auth.offlineScope(),body,[],{key,body,startedAt:Date.now()-24*60*60_000});
  assert.match(box.pendingItems()[0].problem,/避免重复/);
  assert.equal(await box.syncOutbox(),0);
  await auth.signOut();
  assert.deepEqual(box.pendingItems(),[]);
  ui.actor='b';await auth.signIn();
  assert.deepEqual(box.pendingItems(),[]);box.discardPending(key);await auth.signOut();
  ui.actor='a';ui.env='trial';ui.platform='devtools';await auth.signIn();
  // 同一账号登录线上体验版，也不能读取开发版的队列。
  assert.deepEqual(box.pendingItems(),[]);await auth.signOut();
  ui.env='develop';const originalApp=ui.appId;ui.appId='wx0000000000000002';await auth.signIn();
  assert.deepEqual(box.pendingItems(),[]);await auth.signOut();
  ui.appId=originalApp;await auth.signIn();assert.equal(box.pendingItems()[0].key,key);
  assert.equal(ui.calls.filter(isWrite).length,0);
  box.discardPending(key);
  assert.deepEqual(stored(ui),[]);
  await auth.signOut();
});

test('本机文件复制失败不会清空编辑内容或留下可重复发出的清单', async () => {
  const ui=fixtureWx(),auth=await load('state/session.ts'),box=await load('state/outbox.ts',true);
  await auth.signIn();
  const photo='wxfile://tmp/source.png';ui.files.set(photo,Buffer.from('synthetic'));
  const fs=wx.getFileSystemManager();fs.copyFileSync=()=>{throw new Error('disk full');};
  await assert.rejects(box.queueOffline(auth.offlineScope(),{content:'待保留原文',sourceType:2},[{id:'pic',kind:'image',local:photo,durationMs:0}]),/本机保存失败/);
  assert.equal(ui.files.has(photo),true);
  assert.deepEqual(stored(ui),[]);
  assert.deepEqual(box.pendingItems(),[]);
  await auth.signOut();
});

test('同步遇到登录失效不丢待同步记录；原账号重新验证后继续同键提交', async () => {
  const ui=fixtureWx(),auth=await load('state/session.ts'),box=await load('state/outbox.ts',true);
  await auth.signIn();
  await box.queueOffline(auth.offlineScope(),{content:'要等待重登',sourceType:0},[]);
  let valid=false;
  ui.handle=(r,base)=>isWrite(r)?valid?success(created('要等待重登'),201):rejected(401,40100):base();
  assert.equal(await box.syncOutbox(),0);
  assert.equal(auth.sessionView().profile,null);
  assert.deepEqual(box.pendingItems(),[]);
  valid=true;await auth.signIn();
  assert.equal(box.pendingItems()[0].problem,'');
  assert.equal(await box.syncOutbox(),1);
  const writes=ui.calls.filter(isWrite);
  assert.equal(writes.length,2);
  assert.equal(writes[0].key,writes[1].key);
  assert.deepEqual(stored(ui),[]);
  await auth.signOut();
});
