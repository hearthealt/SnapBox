const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, fixtures, rejected, success, tick, SESSION_KEY } = require('./wx-fixture.cjs');

async function page(route) {
  let definition;
  global.Page = value => { definition = value; };
  try { await load(`pages/${route}.ts`,true); } finally { delete global.Page; }
  return {...definition,data:structuredClone(definition.data),setData(patch,next){ Object.assign(this.data,patch); next?.(); }};
}
const input = value => ({detail:{value}});
const tap = dataset => ({currentTarget:{dataset}});
const detailEvent = id => ({detail:{id}});
const at = '2026-12-08T10:11:12Z';
const attachment = (id,kind) => ({ id,kind,path:`/api/v1/attachments/${id}/content`,durationMs:kind==='voice'?2200:0,
  ...(kind==='image'?{thumbnailPath:`/api/v1/attachments/${id}/content?variant=thumb`}:{}) });
const saved = (id,title,attachments=[],status=0) => ({id,title,content:'正文 '+title,note:'备注',favorite:false,version:4,
  contentType:0,status,excerpt:title,attachmentCount:attachments.length,attachments,createdAt:at,updatedAt:at,
  zoneId:'Asia/Shanghai',tagIds:['901']});
const allIds = inbox => [...inbox.data.groups.flatMap(group=>group.items),...inbox.data.photos].map(row=>row.id);

test('我的进入备份页，鉴权分享 ZIP；由微信选包且确认后才恢复',async()=>{
  const ui=fixtureWx(), auth=await load('state/session.ts');
  await auth.signIn();
  const mine=await page('mine/index'), backup=await page('backup/index');
  const temp='wxfile://tmp/backup-download.zip', picked='wxfile://tmp/from-chat.zip';
  const shared=[], transfers=[];
  ui.files.set(picked, Buffer.from('test restore zip'));
  wx.downloadFile=options=>{
    transfers.push(options);ui.files.set(temp,Buffer.from('test download zip'));
    queueMicrotask(()=>options.success({statusCode:200,tempFilePath:temp}));return {abort(){}};
  };
  wx.shareFileMessage=({filePath,fileName,success:done})=>{shared.push({filePath,fileName});done();};
  wx.chooseMessageFile=options=>{
    assert.deepEqual([options.count,options.type,options.extension],[1,'file',['zip']]);
    options.success({tempFiles:[{path:picked,name:'snapbox.zip',size:50}]});
  };
  const upload=wx.uploadFile;
  wx.uploadFile=options=>{
    assert.equal(new URL(options.url).pathname,'/api/v1/backup/restore');
    assert.equal(options.name,'file');
    return upload(options);
  };
  let duplicate=false;
  ui.handleUpload=()=>success({records:505,attachments:2,tagsAdded:1,duplicate});
  mine.onShow();mine.openMenu(tap({id:'export'}));
  assert.equal(ui.urls.at(-1),'/pages/backup/index');
  try {
    backup.onShow();
    await backup.exportZip();
    assert.equal(new URL(transfers[0].url).pathname,'/api/v1/backup');
    assert.equal(transfers[0].header.Authorization,'Bearer '+'a'.repeat(43));
    assert.equal(shared[0].filePath,temp);assert.match(shared[0].fileName,/\.zip$/);
    assert.ok(!ui.files.has(temp),'发送完成立即清掉下载的临时副本');
    const confirm=wx.showModal;
    wx.showModal=({success})=>success({confirm:false});
    await backup.restoreZip();assert.equal(ui.uploads.length,0);
    wx.showModal=confirm;
    await backup.restoreZip();
    assert.equal(ui.uploads[0].path,picked);
    assert.equal(ui.uploads[0].authorization,'Bearer '+'a'.repeat(43));
    assert.equal(backup.data.result,'已恢复 505 条收纳、2 个附件');
    duplicate=true;await backup.restoreZip();
    assert.equal(backup.data.result,'这份备份已恢复过');

    let share;
    wx.shareFileMessage=options=>{share=options;};
    const sending=backup.exportZip();await tick();
    assert.ok(share);
    assert.ok(ui.files.has(temp),'等待微信回调时不删除文件');
    assert.equal(backup.data.working,'发送备份');
    backup.onHide();
    share.fail({errMsg:'shareFileMessage:fail file too large'});await sending;
    backup.onShow();
    assert.equal(backup.data.result,'未能发送备份文件');
    assert.equal(backup.data.working,'');
    assert.ok(!ui.files.has(temp));
  } finally {backup.onUnload();mine.onUnload();await auth.signOut();}
});

test('先下载离线副本；断网重开后可搜索、看原图、编辑附件并撤销移除，联网按原版本同步',async()=>{
  const ui=fixtureWx(), auth=await load('state/session.ts'), box=await load('state/outbox.ts'), offline=await load('state/offline-cache.ts');
  const settings=await page('settings/index'), inbox=await page('records/index'), edit=await page('records/edit'), detail=await page('records/detail');
  const image=attachment('1001','image'), voice=attachment('1002','voice');
  const server=new Map([['111',saved('111','图文笔记',[image,voice])],['112',saved('112','待删除')],['113',saved('113','归档样例',[],2)]]);
  const mediaCalls=[];
  wx.downloadFile=({url,header,success:done})=>{
    assert.equal(header.Authorization,'Bearer '+'a'.repeat(43));
    const u=new URL(url), path=u.pathname+u.search;
    mediaCalls.push(path);
    const temp=`wxfile://tmp/${mediaCalls.length}${path.includes('1002')?'.mp3':'.jpg'}`;
    ui.files.set(temp,Buffer.from(`offline:${path}`)); queueMicrotask(()=>done({statusCode:200,tempFilePath:temp}));
    return {abort(){}};
  };
  ui.handle=(request,base)=>{
    const {method,path,body,version}=request;
    if(path==='/api/v1/tags')return success([{id:'901',name:'出差'}]);
    if(path==='/api/v1/records' && method==='GET') {
      const status=request.url.searchParams.get('status');
      return success({items:[...server.values()].filter(r=>status===null?r.status!==2:r.status===Number(status)),nextCursor:null});
    }
    if(!path.startsWith('/api/v1/records/'))return base();
    const id=path.split('/').at(-1), row=server.get(id);
    if(!row)return rejected(404,40400);
    if(method==='GET')return success(row);
    if(Number(version)!==row.version)return rejected(409,40901);
    if(method==='DELETE'){server.delete(id);return success({id});}
    if(method==='PUT'){
      const attached=body.attachmentIds.map(mid=>mid===voice.id?voice:attachment(mid,'image'));
      const changed={...row,...body,version:row.version+1,attachments:attached,attachmentCount:attached.length};
      server.set(id,changed);return success(changed);
    }
    return base();
  };
  await auth.signIn();
  box.showOutbox();
  try {
    await tick();settings.onShow();await settings.downloadOffline();
    assert.equal(settings.data.offlineResult,'3 条可离线查看');
    assert.ok(offline.cachedDetail('113'),'归档也可以下载');
    assert.deepEqual(mediaCalls.sort(),[image.path,image.thumbnailPath,voice.path].sort());
    assert.ok([...ui.files.keys()].filter(p=>p.includes('snapbox-offline-v1')).length>=7);
    const credential=ui.storage.get(SESSION_KEY);
    const copy=JSON.stringify([...ui.files.values()].filter(value=>typeof value==='string'));
    assert.ok(!copy.includes(credential.token),'本机副本不含令牌');
    ui.setNetwork('none');
    // 模拟终止并重开：内存会话消失，但未过期的登录凭证和 USER_DATA_PATH 保留。
    await auth.signOut();ui.storage.set(SESSION_KEY,credential);
    assert.equal(auth.sessionView().profile,null);
    const callCount=ui.calls.length;
    inbox.onShow();await tick();
    assert.equal(inbox.data.offlineCopy,true);
    assert.deepEqual(allIds(inbox),['112','111']);
    inbox.inputSearch(input('出差')); await inbox.find();
    assert.deepEqual(allIds(inbox),['112','111']);
    await inbox.clearSearch();
    detail.onLoad({id:'111'});detail.onShow();await tick();
    assert.equal(detail.data.record.title,'图文笔记');
    assert.equal(detail.data.offlineCopy,true);
    assert.ok(detail.data.files.every(file=>file.local.includes('snapbox-offline-v1')));
    await detail.openMedia(detailEvent(image.id));
    assert.equal(String(ui.files.get(ui.previews[0])),`offline:${image.path}`);
    assert.equal(String(ui.files.get(detail.data.files.find(f=>f.id===voice.id).local)),`offline:${voice.path}`);

    edit.onLoad({id:'111'});edit.onShow();await tick();
    edit.changeContent(input('离线新正文'));edit.toggleTag(tap({id:'901'}));
    edit.removeMedia(detailEvent(image.id));
    const photo='wxfile://tmp/new-photo.png';ui.files.set(photo,Buffer.from('added image bytes'));
    wx.chooseMedia=({success:done})=>done({tempFiles:[{tempFilePath:photo,size:17}]});
    await edit.chooseImages();await edit.save();ui.files.delete(photo);
    assert.equal(ui.toasts.at(-1),'已存本机，待同步');
    assert.equal(box.pendingChange('111').content,'离线新正文');
    assert.equal(box.pendingChange('111').files.length,1);

    detail.onHide();detail.onLoad({id:'112'});detail.onShow();
    const actions=[];wx.showActionSheet=({itemList,success:done})=>{actions.push(itemList);done({tapIndex:0});};
    await detail.menu();assert.deepEqual(actions[0],['移入回收站']);
    inbox.onHide();inbox.onShow();await tick();
    assert.deepEqual(allIds(inbox),['111']);
    inbox.togglePending(tap({key:box.pendingChange('112').key}));await inbox.discardPendingItem();await tick();
    assert.deepEqual(allIds(inbox),['112','111']);
    detail.onHide();detail.onShow();await detail.menu();
    assert.equal(ui.calls.length,callCount,'离线浏览、编辑、移除及撤销没有请求云端');
    assert.equal(ui.uploads.length,0);
    assert.equal(server.get('111').content,'正文 图文笔记');
    assert.ok(server.has('112'));

    ui.setNetwork('wifi');
    for(let i=0;i<30&&(box.pendingItems().length||box.outboxBusy());i++)await tick();
    assert.deepEqual(box.pendingItems(),[]);
    assert.equal(server.has('112'),false);
    assert.equal(offline.cachedDetail('112'),undefined);
    assert.equal(offline.cachedDetail('111').content,'离线新正文');
    assert.equal(ui.uploads.length,1);
    const changes=ui.calls.filter(r=>['PUT','DELETE'].includes(r.method)&&r.path.startsWith('/api/v1/records/'));
    assert.equal(changes.length,2);assert.ok(changes.every(r=>Number(r.version)===4));
    assert.deepEqual(changes[0].body.attachmentIds,[voice.id,'31001']);
    assert.deepEqual(changes[0].body.tagIds,[],'清空标签需要显式传空数组');
  } finally {box.hideOutbox();settings.onUnload();detail.onUnload();edit.onUnload();inbox.onUnload();await auth.signOut();}
});

test('云端已更新时离线编辑和删除停止自动重试；换账号不显示旧副本和队列',async()=>{
  const ui=fixtureWx(), auth=await load('state/session.ts'), offline=await load('state/offline-cache.ts');
  const box=await load('state/outbox.ts',true);
  await auth.signIn();
  const oldScope=auth.offlineScope(), original=saved('550','旧版本');
  ui.handle=(r,base)=>r.path==='/api/v1/records/550'&&r.method==='GET'?success(original):
    r.path==='/api/v1/records'&&!r.url.searchParams.has('status')?success({items:[original],nextCursor:null}):base();
  const {revision}=auth.sessionView();
  await offline.downloadOfflineLibrary(revision,()=>true,()=>{});
  assert.equal(offline.cachedDetail('550').version,4);
  await box.queueRecordEdit(oldScope,original,{content:'本机编辑',sourceType:0,tagIds:[]},[]);
  await box.queueRecordTrash(oldScope,saved('551','本机移除'));
  ui.handle=(r,base)=>r.path.startsWith('/api/v1/records/')&&r.method!=='GET'?rejected(409,40901):base();
  assert.equal(await box.syncOutbox(),0);
  assert.equal(box.pendingItems().length,2);
  assert.ok(box.pendingItems().every(row=>row.problem.includes('云端记录已变化')));
  const writes=ui.calls.filter(r=>r.path.startsWith('/api/v1/records/')&&r.method!=='GET');
  assert.deepEqual(writes.map(row=>[row.method,Number(row.version)]),[['PUT',4],['DELETE',4]]);
  await box.syncOutbox();
  assert.equal(ui.calls.filter(r=>r.path.startsWith('/api/v1/records/')&&r.method!=='GET').length,2);
  await auth.signOut();ui.actor='b';await auth.signIn();
  assert.equal(auth.sessionView().profile.id,fixtures.b.id);
  assert.deepEqual(box.pendingItems(),[]);
  assert.equal(offline.cachedDetail('550'),undefined);
  assert.ok(offline.cachedDetail('550',oldScope),'未读到旧账号的数据，但其本机文件没有被另一账号覆盖');
  assert.ok(offline.clearOfflineLibrary(oldScope));
  assert.ok(box.clearAccountOutbox(oldScope));
  await auth.signOut();
});
