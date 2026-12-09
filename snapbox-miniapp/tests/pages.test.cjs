const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { load, mountLogin } = require('./load-miniapp.cjs');
const { fixtureWx, fixtures, success, rejected, tick, SESSION_KEY } = require('./wx-fixture.cjs');

const root = resolve(__dirname, '../miniprogram');
const recording = { tempFilePath: 'wxfile://tmp_voice.mp3', duration: 4200 };
const input = (value) => ({ detail: { value } });
const dataset = (value) => ({ currentTarget: { dataset: value } });
const inboxIds = (inbox) => [...inbox.data.groups.flatMap(group => group.items), ...inbox.data.photos].map(({ id }) => id);
const createdAt = '2026-12-08T10:11:12Z';
const common = { id: '9223372036854775801', title: '接口收纳', contentType: 0, status: 0, version: 1, createdAt };
const summary = { ...common, favorite: false, excerpt: '接口收纳', attachmentCount: 0 };

async function register(path, kind) {
  let options;
  global[kind] = (value) => { options = value; };
  try { await load(`${path}.ts`, true); }
  finally { delete global[kind]; }
  assert.ok(options, `${path} 没有调用 ${kind}`);
  return options;
}

async function mount(route) {
  const { data, ...methods } = await register(route, 'Page');
  return { ...methods, data: structuredClone(data), setData(patch, next) { Object.assign(this.data, patch); next?.(); } };
}

test('所有 WXML 事件均有实际注册的 Page / Component 处理函数', async () => {
  const app = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8'));
  const componentRoutes = new Set(Object.values(app.usingComponents));
  for (const route of app.pages) {
    const unit = JSON.parse(readFileSync(resolve(root, `${route}.json`), 'utf8'));
    for (const component of Object.values(unit.usingComponents || {})) componentRoutes.add(component);
  }
  const units = [...app.pages.map((route) => [route, 'Page']), ...[...componentRoutes].map((route) => [route.slice(1), 'Component'])];
  for (const [route, kind] of units) {
    const options = await register(route, kind);
    const template = readFileSync(resolve(root, `${route}.wxml`), 'utf8');
    const methods = kind === 'Page' ? options : options.methods;
    for (const [, handler] of template.matchAll(/\b(?:bind|catch):?[a-z][a-z-]*="([a-z]\w*)"/gi)) {
      assert.equal(typeof methods?.[handler], 'function', `${route} 缺少 ${handler}`);
    }
  }
});

test('游客选图只预览；无微信随机接口时，仍可上传、复用编号重试并保存纯图', async () => {
  const ui=fixtureWx();
  const auth=await load('state/session.ts');
  const home=await mount('pages/index/index');
  const mine=await mount('pages/mine/index');
  delete wx.getRandomValues;
  const picked='wxfile://tmp_picture.png';
  const uploaded=[]; const attachmentId='30012';
  wx.chooseMedia=({success:done})=>done({tempFiles:[{tempFilePath:picked,size:880}]});
  wx.uploadFile=({url,filePath,formData,header,success:done,fail})=>{
    assert.equal(url,'http://127.0.0.1:8080/api/v1/attachments/upload');
    assert.equal(filePath,picked);
    assert.equal(header.Authorization,'Bearer '+'a'.repeat(43));
    uploaded.push(formData.uploadKey);
    queueMicrotask(()=>uploaded.length===1?fail({errMsg:'断线'}):done({statusCode:200,data:JSON.stringify(success({id:attachmentId,status:'STAGED'}).envelope)}));
    return {abort(){}};
  };
  ui.handle=(r,base)=>r.method==='POST'&&r.path==='/api/v1/records'?success({...common,contentType:6},201):base();
  home.onShow(); mine.onShow();
  await home.captureImage();
  assert.equal(home.data.files[0].local,picked);
  assert.equal(uploaded.length,0);assert.equal(ui.calls.length,0);
  const menus=mine.data.menuItems;
  assert.deepEqual(menus.map(t=>t.label),['标签管理','提醒管理','回收站','备份与恢复','设置','关于 SnapBox']);
  for(const {icon} of menus)assert.ok(existsSync(resolve(root,'assets/icons',icon+'.png')));
  const tap=(id)=>mine.openMenu({currentTarget:{dataset:{id}}});
  let guestLogin=0;
  mine.selectComponent=()=>({start:()=>{guestLogin++;}});
  tap('tags');assert.equal(guestLogin,1);assert.deepEqual(ui.urls,[]);
  home.onHide();await auth.signIn();home.onShow();
  for(const page of ['tags','reminders','trash']){tap(page);assert.equal(ui.urls.at(-1),'/pages/'+page+'/index');}
  await home.save();assert.equal(home.data.files[0].state,'failed');
  assert.equal(ui.calls.filter(r=>r.key).length,0);
  await home.save();assert.equal(uploaded.length,2);assert.equal(uploaded[0],uploaded[1]);
  assert.match(uploaded[0], /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.notEqual(ui.calls.find(r=>r.key).key, uploaded[0]);
  assert.deepEqual(ui.calls.find(r=>r.key).body,{content:'',sourceType:2,attachmentIds:[attachmentId]});
  assert.equal(home.data.files.length,0);
  assert.equal(ui.storage.size,1);assert.equal(ui.files.size,0);
  home.onUnload(); mine.onUnload(); await auth.signOut();
});

const avatarPath = '/api/v1/user/profile/avatar';
const profileForm = (nickname) => ({ detail: { value: { nickname } } });
const avatarPick = (avatarUrl) => ({ detail: { avatarUrl } });

test('首页、收纳、我的直接验证微信账号，资料齐全不进入账号资料页', async () => {
  const ui = fixtureWx(), auth = await load('state/session.ts');
  const saved={...fixtures.a, avatarPath};
  ui.handle=(request,base)=>request.path==='/api/v1/user/profile'?success(saved):base();
  for (const [route, method, field] of [
    ['pages/index/index','login','authenticated'],
    ['pages/records/index','login','authenticated'],
    ['pages/mine/index','account','signedIn'],
  ]) {
    const page=await mount(route), panel=await mountLogin(page);
    page.onShow();
    const logins=ui.logins;
    await Promise.all([page[method](),page[method]()]);
    assert.equal(ui.logins,logins+1);
    assert.equal(page.data[field],true);
    assert.equal(panel.data.step,'');
    assert.deepEqual(auth.sessionView().profile,saved);
    assert.deepEqual(ui.urls,[]);
    panel.detach();page.onUnload();await auth.signOut();
  }
  assert.equal(ui.uploads.length,0);
  assert.equal(ui.calls.some(r=>r.path==='/api/v1/user/profile'&&r.method!=='GET'),false);
});

test('首次登录在原地先选头像，昵称可用默认编号；失败重试不重新换码', async () => {
  const ui=fixtureWx(), auth=await load('state/session.ts');
  const mine=await mount('pages/mine/index'), panel=await mountLogin(mine);
  let saved={...fixtures.a,nickname:'收纳用户'};
  const downloaded='wxfile://tmp_downloaded_avatar.jpg', filePath='wxfile://tmp_avatar.png';
  wx.downloadFile=({url,header,success:done})=>{
    assert.equal(new URL(url).pathname,avatarPath);
    assert.equal(header.Authorization,'Bearer '+'a'.repeat(43));
    queueMicrotask(()=>done({statusCode:200,tempFilePath:downloaded}));
    return {abort(){}};
  };
  ui.handle=(request,base)=>{
    if(request.path!=='/api/v1/user/profile')return base();
    if(request.method==='POST') saved={...saved,...request.body};
    return success(saved);
  };
  const uploads=[];
  wx.uploadFile=({filePath,header,formData,success:done})=>{
    uploads.push({filePath,authorization:header.Authorization,formData});
    const reply=uploads.length===1?rejected(413,41300):success(saved={...saved,...formData,avatarPath});
    queueMicrotask(()=>done({statusCode:reply.status,data:JSON.stringify(reply.envelope)}));
    return {abort(){}};
  };
  mine.onShow();
  await mine.account();
  assert.equal(ui.logins,1);
  assert.equal(panel.data.step,'avatar');
  assert.equal(panel.data.suggestedNickname,'收纳用户_'+fixtures.a.id);
  assert.equal(mine.data.signedIn,false);
  assert.equal(auth.sessionView().profile,null);
  assert.equal(ui.storage.size,0);
  assert.deepEqual(ui.urls,[]);
  await panel.submit(profileForm('抢先填写'));
  panel.pickAvatar(avatarPick('https://example.invalid/avatar.png'));
  assert.equal(panel.data.step,'avatar');
  assert.equal(uploads.length,0);
  panel.pickAvatar(avatarPick(filePath));
  assert.equal(panel.data.step,'nickname');
  panel.updateNickname(input('名'.repeat(33)));
  await panel.submit(profileForm('名'.repeat(33)));
  assert.match(panel.data.error,/32/);
  assert.equal(uploads.length,0);
  await panel.submit(profileForm('   '));
  assert.match(panel.data.error,/2 MB/);
  assert.equal(panel.data.avatar,filePath);
  assert.equal(panel.data.step,'nickname');
  assert.equal(ui.storage.size,0);
  const form=profileForm('');
  await Promise.all([panel.submit(form),panel.submit(form)]);
  assert.equal(ui.logins,1);
  assert.deepEqual(uploads[1],{filePath,authorization:'Bearer '+'a'.repeat(43),formData:{nickname:'收纳用户_'+fixtures.a.id}});
  assert.equal(panel.data.step,'');
  assert.equal(mine.data.signedIn,true);
  assert.equal(mine.data.nickname,'收纳用户_'+fixtures.a.id);
  await tick();
  assert.equal(mine.data.avatar,downloaded);
  assert.equal(ui.storage.size,1);
  assert.deepEqual(ui.urls,[]);

  mine.account();
  assert.deepEqual(ui.urls,['/pages/account/index'],'资料页只用来编辑');
  const edit=await mount('pages/account/index');
  edit.onLoad();edit.onShow();
  await edit.confirm(profileForm('整理员'));
  assert.equal(ui.back,1);
  assert.equal(mine.data.nickname,'整理员');
  assert.equal(ui.logins,1);
  assert.equal(uploads.length,2);
  edit.onUnload();
  await mine.logout();
  assert.equal(auth.sessionView().profile,null);
  assert.equal(ui.storage.size,0);
  await mine.account();
  await tick();
  assert.equal(ui.logins,2);
  assert.equal(mine.data.nickname,'整理员');
  assert.equal(mine.data.avatar,downloaded);
  assert.equal(panel.data.step,'');
  assert.equal(uploads.length,2);
  assert.deepEqual(ui.urls,['/pages/account/index']);
  panel.detach();mine.onUnload();await auth.signOut();
});

test('已有头像缺昵称时只补昵称，支持自定义；取消不会缓存会话', async () => {
  const ui=fixtureWx(), auth=await load('state/session.ts');
  const inbox=await mount('pages/records/index'), panel=await mountLogin(inbox);
  let saved={...fixtures.a,avatarPath,nickname:''};
  const writes=[];
  ui.handle=(request,base)=>{
    if(request.path!=='/api/v1/user/profile')return base();
    if(request.method==='POST') { writes.push(request.body);saved={...saved,...request.body}; }
    return success(saved);
  };
  inbox.onShow();
  await inbox.login();
  assert.equal(panel.data.step,'nickname');
  assert.equal(panel.data.avatar,'');
  panel.close();
  assert.equal(panel.data.step,'');
  assert.equal(ui.calls.at(-1).path,'/api/v1/auth/logout');
  assert.equal(ui.storage.size,0);
  assert.equal(inbox.data.authenticated,false);
  await inbox.login();
  await panel.submit(profileForm('  我的归档  '));
  assert.deepEqual(writes,[{nickname:'我的归档'}]);
  assert.equal(ui.uploads.length,0);
  assert.equal(inbox.data.authenticated,true);
  assert.deepEqual(ui.urls,[]);
  panel.detach();inbox.onUnload();await auth.signOut();
});

test('首次资料保存中切换 Tab 不会撤销上传或重复登录', async () => {
  const ui = fixtureWx(), auth = await load('state/session.ts');
  const home = await mount('pages/index/index'), homePanel = await mountLogin(home);
  const mine = await mount('pages/mine/index'), minePanel = await mountLogin(mine);
  const saved = { ...fixtures.a, nickname: '我的收纳', avatarPath };
  let finishUpload;
  wx.uploadFile = ({ success: done }) => {
    finishUpload = () => done({ statusCode: 200, data: JSON.stringify(success(saved).envelope) });
    return { abort() {} };
  };
  home.onShow();
  await home.login();
  homePanel.pickAvatar(avatarPick('wxfile://tmp_avatar.png'));
  homePanel.keyboardChange({ detail: { height: 300 } });
  assert.equal(homePanel.data.keyboard, 300);
  const saving = homePanel.submit(profileForm(saved.nickname));
  home.onHide(); homePanel.hide();
  homePanel.keyboardChange({ detail: { height: 300 } });
  assert.equal(homePanel.data.keyboard, 0);
  mine.onShow(); minePanel.show();
  await mine.account();
  assert.equal(ui.logins, 1);
  assert.equal(minePanel.data.step, '');
  assert.equal(ui.calls.some(r => r.path === '/api/v1/auth/logout'), false);
  finishUpload();
  await saving;
  assert.equal(mine.data.signedIn, true);
  assert.equal(mine.data.nickname, saved.nickname);
  assert.equal(homePanel.data.step, '');
  assert.deepEqual(ui.urls, []);
  homePanel.detach(); home.onUnload(); minePanel.detach(); mine.onUnload(); await auth.signOut();
});

test('首页、收纳、详情、我的串起登录、文字保存与退出；只缓存登录凭证', async () => {
  const ui = fixtureWx();
  wx.getRandomValues = ({ fail }) => queueMicrotask(() => fail({ errMsg: '随机数接口不可用' }));
  const auth = await load('state/session.ts');
  const home = await mount('pages/index/index');
  const inbox = await mount('pages/records/index');
  const mine = await mount('pages/mine/index');
  const detail = await mount('pages/records/detail');
  const content = '  微信 API 联调 📎\n保留原文  ';
  let stored;
  let loseReply = true;
  ui.handle = (request, base) => {
    if (request.path === '/api/v1/user/profile') return success({...fixtures.a,avatarPath});
    if (request.method === 'POST' && request.path === '/api/v1/records') {
      assert.equal(request.authorization, `Bearer ${'a'.repeat(43)}`);
      assert.deepEqual(request.body, { content, sourceType: 1 });
      if (loseReply) { loseReply = false; stored = request.body; return undefined; }
      return success(common);
    }
    if (request.path === '/api/v1/records') return success({ items: stored ? [summary] : [], nextCursor: null });
    if (request.path === `/api/v1/records/${common.id}`) return success({ ...summary, content: stored.content, note: '', zoneId: 'Asia/Shanghai', updatedAt: createdAt });
    return base();
  };
  inbox.onShow();
  assert.equal(inbox.data.authenticated, false);
  assert.deepEqual(inboxIds(inbox), []);
  inbox.capture();
  assert.equal(ui.urls.at(-1), '/pages/index/index');
  inbox.onHide();
  home.onShow();
  assert.equal(home.data.authenticated, false);
  assert.deepEqual(home.data.recent, []);
  ui.clipboard = content;
  await home.paste();
  assert.equal(home.data.text, content);
  await home.save();
  assert.equal(ui.calls.length, 0);
  const panel = await mountLogin(home);
  await home.login();
  assert.equal(ui.logins, 1);
  assert.equal(ui.uploads.length, 0);
  assert.deepEqual(ui.urls, ['/pages/index/index']);
  assert.equal(home.data.authenticated, true);
  panel.detach();
  home.onHide();
  mine.onShow();
  assert.equal(mine.data.nickname, fixtures.a.nickname);
  assert.doesNotMatch(JSON.stringify(mine.data), /Bearer|wechat-code|a{43}/);
  mine.onHide();
  home.onShow();
  await tick();
  assert.deepEqual(home.data.recent, []);
  assert.equal(home.data.text, content);
  assert.equal(ui.calls.some(({ path, method }) => path === '/api/v1/records' && method === 'POST'), false);
  await home.save();
  const {pendingItems,syncOutbox} = await load('state/outbox.ts');
  assert.equal(home.data.retry, false);
  assert.equal(home.data.text, '');
  assert.equal(pendingItems()[0]?.content, content);
  assert.equal(await syncOutbox(), 1);
  assert.deepEqual(pendingItems(), []);
  await tick();
  assert.equal(home.data.retry, false);
  assert.equal(home.data.text, '');
  assert.deepEqual(home.data.recent.map(({ id }) => id), [common.id]);
  const writes = ui.calls.filter(({ key }) => key);
  assert.equal(writes.length, 2);
  assert.match(writes[0].key, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(writes[0].key, writes[1].key);
  assert.deepEqual(writes[0].body, writes[1].body);
  home.onHide();
  inbox.onShow();
  await tick();
  assert.deepEqual(inboxIds(inbox), [common.id]);
  inbox.open({ detail: { id: common.id } });
  assert.equal(ui.urls.at(-1), `/pages/records/detail?id=${common.id}`);
  inbox.onHide();
  detail.onLoad({ id: common.id });
  detail.onShow();
  await tick();
  assert.equal(detail.data.record.content, content);
  detail.copyEntry();
  assert.equal(ui.copy, content);
  const shares = [];
  wx.shareFileMessage = (payload) => { shares.push(ui.files.get(payload.filePath)); payload.complete(); };
  await detail.share();
  assert.deepEqual(shares, [content]);
  assert.equal(ui.files.size, 0);
  detail.onHide();
  mine.onShow();
  await mine.logout();
  assert.equal(mine.data.signedIn, false);
  assert.equal(auth.sessionView().profile, null);
  assert.equal(detail.data.record, null);
  assert.deepEqual(inboxIds(inbox), []);
  assert.equal(ui.storage.size, 0);
  for (const page of [mine, home, inbox, detail]) page.onUnload();
});

test('详情单图通栏、多图并列且语音后置；点图仍通过媒体接口打开原图', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const detail = await mount('pages/records/detail');
  const media = (id, kind) => {
    const path = `/api/v1/attachments/${id}/content`;
    return { id, kind, path, durationMs: kind === 'voice' ? 4000 : 0,
      ...(kind === 'image' ? { thumbnailPath: `${path}?variant=thumb` } : {}) };
  };
  const first = media('30012', 'image');
  const second = media('30013', 'image');
  const voice = media('30014', 'voice');
  let attachments = [voice, first];
  ui.handle = (request, base) => request.path === `/api/v1/records/${common.id}`
    ? success({ ...summary, contentType: 6, content: '', note: '只读备注', zoneId: 'Asia/Shanghai',
      updatedAt: createdAt, attachments, attachmentCount: attachments.length })
    : base();
  const downloads = [];
  wx.downloadFile = ({ url, header, success: done }) => {
    const target = new URL(url);
    const path = target.pathname + target.search;
    downloads.push({ path, authorization: header.Authorization });
    const id = target.pathname.split('/').at(-2);
    queueMicrotask(() => done({ statusCode: 200, tempFilePath: `wxfile://tmp_${id}${target.search ? '_thumb' : ''}` }));
    return { abort() {} };
  };
  detail.onLoad({ id: common.id });
  detail.onShow();
  await tick();
  assert.equal(detail.data.record.attachmentLayout, 'cover');
  assert.deepEqual(detail.data.files.map(({ id }) => id), [first.id, voice.id]);
  assert.equal(detail.data.files[0].local, 'wxfile://tmp_30012_thumb');
  assert.equal(detail.data.files[1].local, 'wxfile://tmp_30014');
  attachments = [first, voice, second];
  await detail.refresh();
  await tick();
  assert.equal(detail.data.record.attachmentLayout, 'gallery');
  assert.deepEqual(detail.data.files.map(({ id }) => id), [first.id, second.id, voice.id]);
  assert.deepEqual(downloads.map(({ path }) => path), [first.thumbnailPath, voice.path, second.thumbnailPath]);
  let preview;
  wx.previewImage = ({ current }) => { preview = current; };
  await detail.openMedia({ detail: { id: second.id } });
  assert.equal(downloads.at(-1).path, second.path);
  assert.ok(downloads.every(({ authorization }) => authorization === `Bearer ${'a'.repeat(43)}`));
  assert.equal(preview, 'wxfile://tmp_30013');
  detail.onHide();
  detail.onUnload();
});

test('提醒快捷时间只改草稿，过期日期及处理中不会提交', async () => {
  const ui = fixtureWx();
  const component = await register('components/reminder-form/index', 'Component');
  const events = [];
  const form = { ...component.methods, data: { ...component.data, busy: false, at: '' },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent(...event) { events.push(event); } };
  component.lifetimes.attached.call(form);
  assert.equal(form.data.preset, 'morning');
  assert.equal(form.data.time, '09:00');
  form.setPreset({ currentTarget: { dataset: { preset: 'hour' } } });
  assert.equal(form.data.preset, 'hour');
  assert.deepEqual(events, []);
  form.setTime(input('10:30'));
  assert.equal(form.data.preset, '');
  form.setDate(input('2000-01-01'));
  form.save();
  assert.equal(ui.toasts.at(-1), '请选择未来时间');
  assert.deepEqual(events, []);
  form.setPreset({ currentTarget: { dataset: { preset: 'morning' } } });
  form.data.busy = true;
  form.save();
  form.cancel();
  assert.deepEqual(events, []);
  form.data.busy = false;
  form.save();
  assert.equal(events[0][0], 'submit');
  const selected = new Date(events[0][1].at);
  const nextMorning = new Date();
  nextMorning.setDate(nextMorning.getDate() + 1);
  nextMorning.setHours(9,0,0,0);
  assert.equal(selected.getTime(), nextMorning.getTime());
});

test('提醒面板关闭不提交，保存后退场，移除前单独确认', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const detail = await mount('pages/records/detail');
  const basePath = `/api/v1/records/${common.id}`;
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const record = { ...summary, content: '设置提醒', note: '', zoneId: 'Asia/Shanghai', updatedAt: createdAt };
  let remindAt;
  let failNext = true;
  ui.handle = (request, base) => {
    if (request.path === basePath) return success({ ...record, remindAt });
    if (request.path !== `${basePath}/reminder`) return base();
    if (failNext) { failNext = false; return undefined; }
    remindAt = request.method === 'DELETE' ? undefined : request.body.remindAt;
    return success({ ...record, remindAt });
  };
  detail.onLoad({ id: common.id });
  detail.onShow();
  await tick();
  const writes = () => ui.calls.filter(({ path }) => path === `${basePath}/reminder`);
  detail.openReminder();
  assert.equal(detail.data.reminderForm, true);
  detail.closeReminder();
  assert.equal(detail.data.reminderForm, false);
  assert.equal(detail.data.reminderMounted, true);
  await detail.saveReminder({ detail: { at } });
  assert.equal(writes().length, 0);
  detail.finishReminderClose();
  assert.equal(detail.data.reminderMounted, false);
  detail.openReminder();
  await detail.saveReminder({ detail: { at } });
  assert.equal(detail.data.reminderForm, true, '失败时保留面板草稿供重试');
  assert.equal(detail.data.working, false);
  await detail.saveReminder({ detail: { at } });
  assert.equal(writes().length, 2);
  assert.deepEqual(writes().at(-1).body, { remindAt: at });
  assert.equal(detail.data.record.remindAt, at);
  assert.equal(detail.data.reminderForm, false);
  detail.finishReminderClose();
  detail.openReminder();
  ui.confirm = false;
  await detail.clearReminder();
  assert.equal(writes().length, 2);
  ui.confirm = true;
  await detail.clearReminder();
  assert.equal(writes().at(-1).method, 'DELETE');
  assert.equal(detail.data.record.remindAt, undefined);
  assert.equal(detail.data.reminderForm, false);
  detail.onHide();
  detail.onUnload();
});

test('微信提醒只有在点击保存且微信接受后入队，保存网络失败保留同一次同意', async () => {
  const ui = fixtureWx();
  const { signIn } = await load('state/session.ts');
  await signIn();
  const detail = await mount('pages/records/detail');
  const path = `/api/v1/records/${common.id}`;
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const template = 'fixture-reminder-template';
  const record = { ...summary, content: '私有内容', note: '', zoneId: 'Asia/Shanghai', updatedAt: createdAt,
    wechatReminderTemplateId: template };
  let failNext = true;
  let prompt;
  let promptCount = 0;
  wx.requestSubscribeMessage = (options) => { prompt = options; promptCount++; };
  ui.handle = (request, base) => {
    if (request.path === path) return success(record);
    if (request.path !== `${path}/reminder`) return base();
    if (failNext) { failNext = false; return undefined; }
    return success({ ...record, remindAt: request.body.remindAt,
      wechatReminderStatus: request.body.wechatTemplateId ? 'PENDING' : null });
  };
  const writes = () => ui.calls.filter(({ path: target }) => target === `${path}/reminder`);
  detail.onLoad({ id: common.id });
  detail.onShow();
  await tick();
  assert.equal(detail.data.record.wechatAvailable, true);
  detail.openReminder();
  assert.equal(promptCount, 0);
  const write = detail.saveReminder({ detail: { at, wechat: true } });
  assert.deepEqual(prompt.tmplIds, [template], '不先等待网络请求');
  assert.equal(writes().length, 0);
  assert.equal(detail.data.working, true);
  await detail.saveReminder({ detail: { at, wechat: true } });
  prompt.success({ [template]: 'accept' });
  await write;
  assert.equal(detail.data.reminderForm, true);
  assert.deepEqual(writes()[0].body, { remindAt: at, wechatTemplateId: template });
  await detail.saveReminder({ detail: { at, wechat: true } });
  assert.equal(promptCount, 1);
  assert.deepEqual(writes()[1].body, writes()[0].body);
  assert.equal(detail.data.record.wechatLabel, '微信待发送');
  assert.equal(ui.toasts.at(-1), '已设置微信提醒');

  detail.finishReminderClose();
  detail.openReminder();
  const reject = detail.saveReminder({ detail: { at, wechat: true } });
  prompt.success({ [template]: 'reject' });
  await reject;
  assert.deepEqual(writes()[2].body, { remindAt: at });
  assert.equal(ui.toasts.at(-1), '已保存站内提醒');

  detail.finishReminderClose();
  detail.openReminder();
  const interrupted = detail.saveReminder({ detail: { at, wechat: true } });
  detail.onHide();
  prompt.success({ [template]: 'accept' });
  await interrupted;
  assert.equal(writes().length, 3, '离开详情后的迟到授权不能保存');
  detail.onUnload();
});

test('提醒详情到点后静默刷新微信状态，投递失败保留站内提醒', async (t) => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const detail = await mount('pages/records/detail');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const path = `/api/v1/records/${common.id}`;
  const remindAt = new Date(Date.now() + 20_000).toISOString();
  const tag = { id: '9235', name: '退回清单' };
  const record = { ...summary, content: '提醒内容', note: '', zoneId: 'Asia/Shanghai', updatedAt: createdAt,
    remindAt, tagIds: [tag.id], wechatReminderTemplateId: 'fixture-reminder-template' };
  let status = 'PENDING';
  let offline = false;
  ui.handle = (request, base) => {
    if (request.path === path) return offline ? undefined : success({ ...record, wechatReminderStatus: status });
    return request.path === '/api/v1/tags' ? success([tag]) : base();
  };
  const reads = () => ui.calls.filter((r) => r.path === path);
  detail.onLoad({ id: common.id });
  detail.onShow();
  await tick();
  assert.equal(detail.data.record.wechatLabel, '微信待发送');
  assert.deepEqual(detail.data.labels, [tag.name]);
  t.mock.timers.tick(19_999);
  await tick();
  assert.equal(reads().length, 1, '未到点不轮询');
  offline = true;
  t.mock.timers.tick(1);
  await tick();
  assert.equal(reads().length, 2);
  assert.equal(detail.data.record.wechatLabel, '微信待发送', '断网时不能猜测发送结果');
  offline = false;
  status = 'SENDING';
  t.mock.timers.tick(6_000);
  await tick();
  assert.equal(detail.data.record.wechatLabel, '微信发送中');
  status = 'FAILED';
  t.mock.timers.tick(6_000);
  await tick();
  assert.equal(detail.data.record.wechatLabel, '微信发送失败');
  assert.equal(detail.data.record.remindAt, remindAt);
  assert.ok(detail.data.record.reminderLabel);
  assert.equal(detail.data.record.version, record.version);
  assert.equal(ui.calls.filter((r) => r.path === '/api/v1/tags').length, 1, '只更新投递状态，不重读标签');
  assert.deepEqual(ui.toasts, []);
  t.mock.timers.tick(30_000);
  await tick();
  assert.equal(reads().length, 4, '终态后不继续请求');
  assert.ok(reads().every((r) => r.method === 'GET'), '详情刷新不能触发投递');
  detail.onUnload();
});

test('提醒状态刷新不改编辑草稿，也不接收切换账号或离开页面前的响应', async (t) => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const detail = await mount('pages/records/detail');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const path = `/api/v1/records/${common.id}`;
  const remindAt = new Date(Date.now() - 1_000).toISOString();
  const record = { ...summary, content: '旧账号内容', note: '', zoneId: 'Asia/Shanghai', updatedAt: createdAt, remindAt };
  const waiting = success({ ...record, wechatReminderStatus: 'PENDING' });
  const failed = success({ ...record, wechatReminderStatus: 'FAILED' });
  let hold = false;
  let release;
  ui.handle = (request, base) => {
    if (request.path !== path) return base();
    if (request.authorization.includes('b'.repeat(43))) return success({ ...record, content: '新账号内容', wechatReminderStatus: 'SENT' });
    if (hold) return new Promise((resolve) => { release = resolve; });
    return waiting;
  };
  const reads = () => ui.calls.filter((r) => r.path === path);
  detail.onLoad({ id: common.id });
  detail.onShow();
  await tick();
  hold = true;
  t.mock.timers.tick(6_000);
  await tick();
  detail.openReminder();
  release(failed);
  await tick();
  assert.equal(detail.data.reminderForm, true);
  assert.equal(detail.data.record.wechatLabel, '微信待发送');
  t.mock.timers.tick(12_000);
  await tick();
  assert.equal(reads().length, 2, '弹层打开期间没有后台刷新');
  detail.closeReminder();
  detail.finishReminderClose();
  t.mock.timers.tick(6_000);
  await tick();
  assert.equal(reads().length, 3, '关闭弹层后恢复读取');
  detail.onHide();
  release(failed);
  await tick();
  t.mock.timers.tick(12_000);
  await tick();
  assert.equal(detail.data.record, null);
  assert.equal(reads().length, 3, '隐藏后既不刷新也不渲染迟到的回执');

  hold = false;
  detail.onShow();
  await tick();
  hold = true;
  t.mock.timers.tick(6_000);
  await tick();
  assert.equal(reads().length, 5);
  await auth.signOut();
  ui.actor = 'b';
  await auth.signIn();
  await tick();
  release(failed);
  await tick();
  assert.equal(detail.data.record.content, '新账号内容');
  assert.equal(detail.data.record.wechatLabel, '微信已受理');
  detail.onUnload();
  await auth.signOut();
});

test('到点过久不持续轮询，详情可下拉获取最新状态', async (t) => {
  const ui = fixtureWx();
  const { signIn } = await load('state/session.ts');
  await signIn();
  const detail = await mount('pages/records/detail');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const path = `/api/v1/records/${common.id}`;
  const remindAt = new Date(Date.now() - 179_000).toISOString();
  let status = 'PENDING';
  ui.handle = (r, base) => r.path === path ? success({ ...summary, content: '提醒内容', note: '', zoneId: 'Asia/Shanghai',
    updatedAt: createdAt, remindAt, wechatReminderStatus: status }) : base();
  detail.onLoad({ id: common.id });
  detail.onShow();
  await tick();
  status = 'EXPIRED';
  t.mock.timers.tick(60_000);
  await tick();
  assert.equal(ui.calls.filter((r) => r.path === path).length, 1);
  await detail.onPullDownRefresh();
  assert.equal(ui.pulls, 1);
  assert.equal(detail.data.record.wechatLabel, '微信投递已过期');
  detail.onUnload();
});

test('收纳组合筛选先改草稿，再一次提交；删除标签只移除对应条件', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const inbox = await mount('pages/records/index');
  const lateTag = { id: '9900', name: '项目文档归档标签九月' };
  let tags = [...Array.from({ length: 9 }, (_, i) => ({ id: String(9000 + i), name: `标签${i + 1}` })), lateTag];
  ui.handle = (request, base) => {
    if (request.path === '/api/v1/tags') return success(tags);
    if (request.path === '/api/v1/records') {
      const photo = request.url.searchParams.get('contentType') === '6';
      return success({ items: [{ ...summary, contentType: photo ? 6 : 0 }], nextCursor: null });
    }
    return base();
  };
  const choose = (kind, id) => { inbox.switchFilter(dataset({ kind })); inbox.chooseFilter(dataset({ id })); };
  const reads = () => ui.calls.filter(({ path }) => path === '/api/v1/records');
  const lastFilter = () => Object.fromEntries(reads().at(-1).url.searchParams);
  inbox.onShow(); await tick();
  assert.deepEqual(lastFilter(), { limit: '20' });
  assert.deepEqual(inbox.data.chips, []);
  assert.equal(inbox.data.typeOptions.length, 9);

  inbox.openFilter(); choose('type', '7'); choose('status', '2');
  inbox.toggleDraftFavorite();
  assert.equal(inbox.data.draft.type, '7');
  assert.equal(inbox.data.applied.type, 'all');
  assert.equal(inbox.data.draft.status, '2');
  inbox.closeFilter();
  inbox.openFilter();
  assert.deepEqual(inbox.data.draft, inbox.data.applied);
  assert.equal(reads().length, 1, '改选项和取消都不查询');
  inbox.closeFilter();

  inbox.inputSearch(input(' 旅行 ')); await inbox.find();
  inbox.inputSearch(input('尚未提交'));
  const beforeApply = reads().length;
  inbox.openFilter();
  choose('type', '6'); choose('status', '0');
  inbox.switchFilter(dataset({ kind: 'tag' }));
  assert.equal(inbox.data.tagChoices.length, 11, '长标签列表显示完整，不截断选项');
  inbox.searchTags(input('项目文档'));
  assert.deepEqual(inbox.data.tagChoices.map(({ id }) => id), ['all', lateTag.id]);
  choose('tag', lateTag.id);
  inbox.toggleDraftFavorite();
  assert.deepEqual(inbox.data.chips, []);
  assert.equal(reads().length, beforeApply);
  await inbox.applyFilters();
  assert.equal(reads().length, beforeApply + 1);
  assert.equal(inbox.data.panelOpen, false);
  assert.deepEqual(lastFilter(), { limit: '20', keyword: '旅行', contentType: '6', status: '0', tagId: lateTag.id, favorite: 'true' });
  assert.deepEqual(inbox.data.chips.map(chip => chip.id), ['type', 'status', 'tag', 'favorite']);
  assert.deepEqual(inbox.data.photos.map(({ id }) => id), [summary.id]);
  assert.deepEqual(inbox.data.groups, []);

  inbox.openFilter(); inbox.resetDraft();
  assert.equal(inbox.data.draft.type, 'all');
  assert.equal(inbox.data.applied.type, '6');
  inbox.closeFilter();
  assert.equal(reads().length, beforeApply + 1, '重置草稿不清除当前筛选');

  inbox.onHide();
  tags = [{ ...lateTag, name: '已改名的项目' }, ...tags.slice(0, -1).reverse()];
  inbox.onShow(); await tick();
  assert.equal(inbox.data.chips.find(chip => chip.id === 'tag').label, '标签：已改名的项目');
  assert.equal(lastFilter().tagId, lateTag.id);
  await inbox.removeFilter(dataset({ kind: 'favorite' }));
  assert.equal(lastFilter().favorite, undefined);
  assert.equal(lastFilter().tagId, lateTag.id);

  inbox.openFilter(); inbox.switchFilter(dataset({ kind: 'tag' }));
  tags = tags.slice(1);
  await inbox.refreshTags();
  assert.equal(inbox.data.applied.tag, 'all');
  assert.equal(inbox.data.draft.tag, 'all');
  assert.ok(!inbox.data.chips.some(chip => chip.id === 'tag'));
  assert.equal(lastFilter().tagId, undefined);
  assert.equal(lastFilter().contentType, '6');
  assert.equal(lastFilter().status, '0');
  inbox.closeFilter();
  await inbox.resetFilters();
  assert.deepEqual(inbox.data.chips, []);
  assert.deepEqual(lastFilter(), { limit: '20', keyword: '旅行' });
  assert.equal(inbox.data.searchText, '尚未提交');
  assert.equal(inbox.data.photos.length, 0);
  assert.deepEqual(inboxIds(inbox), [summary.id]);
  await inbox.clearSearch();
  assert.deepEqual(lastFilter(), { limit: '20' });
  inbox.onUnload(); await auth.signOut();
});

test('收纳标签加载失败可重试，打开或切换面板不重查记录', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const inbox = await mount('pages/records/index');
  let unavailable = true;
  const tag = { id: '9900', name: '测试标签' };
  ui.handle = (request, base) => request.path === '/api/v1/tags'
    ? (unavailable ? rejected(503, 50300) : success([tag])) : base();
  inbox.onShow(); await tick();
  inbox.openFilter(); inbox.switchFilter(dataset({ kind: 'tag' })); await tick();
  assert.equal(inbox.data.tagsError, true);
  assert.equal(inbox.data.panelOpen, true);
  unavailable = false;
  await inbox.refreshTags();
  assert.equal(inbox.data.tagsError, false);
  assert.deepEqual(inbox.data.tagChoices.map(({ id }) => id), ['all', tag.id]);
  assert.equal(ui.calls.filter(({ path }) => path === '/api/v1/records').length, 1);
  inbox.onUnload(); await auth.signOut();
});

test('收纳按账号时区分组，两页中的同一天只出现一次', async () => {
  const { emptyResults, extendResults } = await load('model/inbox.ts');
  const now = new Date('2026-12-08T18:00:00Z'); // 上海已是 12 月 9 日。
  const first = { ...summary, id: '105', createdAt: '2026-12-08T17:30:00Z' };
  const second = { ...summary, id: '104', createdAt: '2026-12-08T16:15:00Z' };
  const yesterday = { ...summary, id: '103', createdAt: '2026-12-08T15:59:00Z' };
  const earlier = { ...summary, id: '102', createdAt: '2025-12-08T12:00:00Z' };
  const page1 = extendResults(emptyResults, [first], 'Asia/Shanghai', false, now);
  const page2 = extendResults(page1, [first, second, yesterday, earlier], 'Asia/Shanghai', false, now);
  assert.deepEqual(page2.photos, []);
  assert.deepEqual(page2.groups.map(({ day, label }) => [day, label]), [
    ['2026-12-09', '今天'], ['2026-12-08', '昨天'], ['2025-12-08', '2025年12月8日'],
  ]);
  assert.deepEqual(page2.groups[0].items.map(({ id, time, meta }) => [id, time, meta]), [
    ['105', '01:30', '文本'], ['104', '00:15', '文本'],
  ]);
  assert.equal(page1.groups[0].items.length, 1, '追加不修改上一页展示数据');
  assert.equal(page2.groups[1].items[0].time, '23:59');
});

test('同账号返回收纳保留上一屏，回包后刷新，退出即清空', async () => {
  const ui=fixtureWx(), auth=await load('state/session.ts');
  await auth.signIn();
  const inbox=await mount('pages/records/index');
  ui.handle=(request,base)=>request.path==='/api/v1/records'?success({items:[summary],nextCursor:null}):base();
  inbox.onShow(); await tick(); inbox.onHide();
  let finish;
  ui.handle=(request,base)=>request.path==='/api/v1/records'?new Promise(resolve=>{finish=resolve;}):base();
  inbox.onShow(); await tick();
  assert.equal(inbox.data.loading,true);
  assert.deepEqual(inboxIds(inbox),[summary.id]);
  finish(success({items:[{...summary,id:'104'}],nextCursor:null}));
  await tick();
  assert.deepEqual(inboxIds(inbox),['104']);
  await auth.signOut();
  assert.deepEqual(inboxIds(inbox),[]);
  inbox.onUnload();
});

test('收纳列表原样带游标，追加去重，游标失效后从第一页开始', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const inbox = await mount('pages/records/index');
  const other = { ...summary, id: '9223372036854775800' };
  const cursor = 'opaque+signed=cursor';
  let firstPageCount = 0;
  ui.handle = (request, base) => {
    if (request.path !== '/api/v1/records') return base();
    const next = request.url.searchParams.get('cursor');
    assert.equal(request.url.searchParams.get('limit'), '20');
    if (next === cursor) return success({ items: [summary, other], nextCursor: 'expired' });
    if (next === 'expired') return rejected(400, 40002);
    assert.equal(next, null);
    firstPageCount++;
    return success({ items: [summary], nextCursor: cursor });
  };
  inbox.onShow(); await tick();
  await inbox.onReachBottom();
  assert.equal(inbox.data.groups.length, 1);
  assert.deepEqual(inboxIds(inbox), [summary.id, other.id]);
  await inbox.onReachBottom();
  assert.match(inbox.data.error, /刷新/);
  assert.deepEqual(inboxIds(inbox), [summary.id, other.id]);
  await inbox.retry();
  assert.equal(firstPageCount, 2);
  assert.deepEqual(inboxIds(inbox), [summary.id]);
  await inbox.onPullDownRefresh();
  assert.equal(ui.pulls, 1);
  inbox.onUnload(); await auth.signOut();
});

test('从列表切到图片筛选时，旧分页回包不会混入新结果', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const inbox = await mount('pages/records/index');
  const photo = { ...summary, id: '889', contentType: 6 };
  let finish;
  ui.handle = (request, base) => {
    if (request.path !== '/api/v1/records') return base();
    if (request.url.searchParams.has('cursor')) return new Promise(resolve => { finish = resolve; });
    return request.url.searchParams.has('contentType') ? success({ items: [photo], nextCursor: null })
      : success({ items: [summary], nextCursor: 'old-next' });
  };
  inbox.onShow(); await tick();
  const paging = inbox.onReachBottom(); await tick();
  assert.equal(typeof finish, 'function');
  inbox.openFilter(); inbox.chooseFilter(dataset({ id: '6' }));
  await inbox.applyFilters();
  assert.equal(ui.calls.at(-1).url.searchParams.has('cursor'), false);
  finish(success({ items: [{ ...summary, id: '887' }], nextCursor: 'late-cursor' }));
  await paging;
  assert.deepEqual(inbox.data.photos.map(({ id }) => id), [photo.id]);
  assert.deepEqual(inbox.data.groups, []);
  assert.equal(inbox.onReachBottom(), undefined);
  inbox.onUnload(); await auth.signOut();
});

test('切换账号清除收纳筛选和搜索，晚到的旧回包不能写入', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const inbox = await mount('pages/records/index');
  const releases = [];
  ui.handle = (request, base) => {
    if (request.path !== '/api/v1/records') return base();
    return request.authorization.includes('a'.repeat(43))
      ? new Promise(resolve => releases.push(resolve))
      : success({ items: [], nextCursor: null });
  };
  inbox.onShow(); await tick();
  inbox.inputSearch(input('当前账号的关键词')); const searching = inbox.find();
  inbox.openFilter(); inbox.toggleDraftFavorite(); const filtering = inbox.applyFilters();
  await tick();
  assert.equal(releases.length, 3);
  assert.equal(inbox.data.applied.favorite, true);
  inbox.openFilter(); inbox.chooseFilter(dataset({ id: '6' }));
  await auth.signOut();
  ui.actor = 'b';
  await auth.signIn();
  for (const release of releases) release(success({ items: [summary], nextCursor: null }));
  await Promise.all([searching, filtering]); await tick();
  assert.deepEqual(inboxIds(inbox), []);
  assert.equal(inbox.data.error, '');
  assert.deepEqual(inbox.data.chips, []);
  assert.equal(inbox.data.keyword, '');
  assert.equal(inbox.data.searchText, '');
  assert.equal(inbox.data.panelOpen, false);
  assert.equal(inbox.data.applied.favorite, false);
  assert.equal(inbox.data.draft.type, 'all');
  inbox.onUnload(); await auth.signOut();
});

test('新建页发送标题和备注，旧编辑地址不会变成新建请求', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  ui.handle = (request, base) => request.key ? success(common, 201) : base();
  const form = await mount('pages/records/edit');
  form.onLoad({});
  form.onShow();
  form.changeTitle(input('  标题  '));
  form.changeContent(input('正文'));
  form.changeNote(input('备注'));
  assert.equal(ui.warnings, 1);
  await form.save();
  assert.equal(ui.warnings, 0);
  assert.equal(ui.back, 1);
  assert.deepEqual(ui.calls.find(({ key }) => key).body, { content: '正文', title: '标题', note: '备注', sourceType: 0 });
  form.onUnload();
  const legacy = await mount('pages/records/edit');
  legacy.onLoad({ id: common.id });
  legacy.onShow();
  legacy.changeContent(input('不要重复创建'));
  await legacy.save();
  assert.equal(legacy.data.editingExisting, true);
  assert.equal(ui.calls.filter(({ key }) => key).length, 1);
  legacy.onUnload();
  await auth.signOut();
});

test('共享导航栏预留胶囊边界，短工具栏也能对准胶囊中心', async () => {
  const header = await register('components/sb-header/index', 'Component');
  function measure(info, capsule, legacy = false) {
    const previous = global.wx;
    global.wx = {
      getWindowInfo: legacy ? undefined : () => info,
      getSystemInfoSync: () => info,
      getMenuButtonBoundingClientRect: () => capsule,
    };
    try {
      const view = { data: { ...header.data }, setData(patch) { Object.assign(this.data, patch); } };
      header.lifetimes.attached.call(view);
      return view.data;
    } finally { global.wx = previous; }
  }
  for (const [info, capsule] of [
    [{ windowWidth: 375, statusBarHeight: 24 }, { left: 283, right: 367, top: 28, bottom: 60 }],
    [{ windowWidth: 320, statusBarHeight: 44 }, { left: 232, right: 312, top: 54, bottom: 86 }],
  ]) {
    const { status, bar, tail, bottomPad } = measure(info, capsule);
    assert.ok(bar >= 44);
    assert.equal(info.windowWidth - tail, capsule.left - 8);
    assert.equal(status + (bar - bottomPad) / 2, (capsule.top + capsule.bottom) / 2);
  }
  const fallback = measure({ windowWidth: 360 }, { top: 0, bottom: 0, left: 0, right: 0 }, true);
  assert.deepEqual(fallback, { status: 0, bar: 44, tail: 96, bottomPad: 0 });
});

test('收纳记录行的更多操作带版本，不触发打开详情', async () => {
  const component = await register('components/record-row/index', 'Component');
  const events = [];
  component.methods.menu.call({ data: { item: { id: 'saved', version: 3 } }, triggerEvent(...args) { events.push(args); } });
  assert.deepEqual(events, [['menu', { id: 'saved', version: 3 }]]);
});

test('语音播放器显示时长，切页或播放结束后释放播放器', async () => {
  fixtureWx();
  const component = await register('components/voice-clip/index', 'Component');
  const players = [];
  global.wx.createInnerAudioContext = () => {
    const player = {
      onEnded(callback) { this.ended = callback; },
      onError(callback) { this.error = callback; },
      play() { this.playing = true; },
      destroy() { this.destroyed = true; },
    };
    players.push(player);
    return player;
  };
  const events = [];
  const clip = { ...component.methods, data: { ...component.data, path: recording.tempFilePath, removable: true, locked: false },
    setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name) { events.push(name); } };
  component.observers.durationMs.call(clip, recording.duration);
  assert.equal(clip.data.time, '0:05');
  clip.toggle();
  assert.equal(clip.data.playing, true);
  assert.equal(players[0].src, recording.tempFilePath);
  players[0].ended();
  assert.equal(clip.data.playing, false);
  assert.equal(players[0].destroyed, true);
  clip.toggle();
  component.pageLifetimes.hide.call(clip);
  assert.equal(clip.data.playing, false);
  assert.equal(players[1].destroyed, true);
  clip.toggle();
  clip.data.locked = true;
  clip.remove();
  assert.equal(clip.data.playing, true);
  assert.deepEqual(events, []);
  clip.data.locked = false;
  clip.remove();
  assert.equal(players[2].destroyed, true);
  assert.deepEqual(events, ['remove']);
});

test('详情主动触发 OCR 和转写，快速显示结果；隐藏后旧结果不落到页面', async (t) => {
  const ui=fixtureWx(), auth=await load('state/session.ts');
  const sheet=await mount('pages/records/detail');
  const path=`/api/v1/records/${common.id}`;
  const image='30041',voice='30042';
  let imageStatus='NONE',voiceStatus='FAILED', resolveLate;
  const row=(attachmentId,kind,status,text=null)=>({attachmentId,kind,status,text,available:true});
  const record={...summary,content:'原文',note:'',updatedAt:createdAt,zoneId:'Asia/Shanghai',recognizedData:{entities:{}},
    tagIds:[],attachments:[{id:image,kind:'image',path:`/api/v1/attachments/${image}/content`,thumbnailPath:`/api/v1/attachments/${image}/content?variant=thumb`,durationMs:0},
      {id:voice,kind:'voice',path:`/api/v1/attachments/${voice}/content`,durationMs:2200}],attachmentCount:2};
  ui.handle=(r,base)=>{
    if(r.path===path)return success(record);
    if(r.path===`${path}/recognitions`){
      const ocr=row(image,'image',imageStatus,imageStatus==='READY'?'图片识别文字':null), asr=row(voice,'voice',voiceStatus);
      return voiceStatus==='RUNNING'?new Promise(resolve=>{resolveLate=()=>resolve(success([ocr,row(voice,'voice','READY','旧请求的转写')]));}):success([ocr,asr]);
    }
    if(r.path===`${path}/recognitions/${image}`){imageStatus='PENDING';return success(row(image,'image',imageStatus));}
    if(r.path===`${path}/recognitions/${voice}`){voiceStatus='RUNNING';return success(row(voice,'voice',voiceStatus));}
    return base();
  };
  const tap=id=>({currentTarget:{dataset:{id}}});
  await auth.signIn();sheet.onLoad({id:common.id});sheet.onShow();await tick();
  t.mock.timers.enable({apis:['setTimeout']});
  try {
    assert.deepEqual(sheet.data.textRows.map(r=>r.action),['提取文字','重试']);
    assert.equal(ui.calls.filter(r=>r.path.includes('/recognitions')&&r.method==='POST').length,0);
    await sheet.requestText(tap(image));assert.equal(sheet.data.textRows[0].status,'PENDING');
    imageStatus='READY';t.mock.timers.tick(749);await tick();
    assert.equal(sheet.data.textRows[0].status,'PENDING');
    t.mock.timers.tick(1);await tick();
    assert.equal(sheet.data.textRows[0].status,'READY');
    sheet.toggleText(tap(image));assert.equal(sheet.data.textOpen,image);
    sheet.copyTextResult(tap(image));assert.equal(ui.copy,'图片识别文字');
    await sheet.requestText(tap(voice));
    assert.equal(sheet.data.textRows[1].stateLabel,'处理中');
    const late=sheet.reloadText();await tick();sheet.onHide();resolveLate();await late;
    assert.deepEqual(sheet.data.textRows,[]);
    assert.equal(sheet.data.textOpen,'');
  } finally { sheet.onUnload();await auth.signOut(); }
});


test('切换账号时区可保存；日期筛选按整天提交并和收藏、游标组合', async () => {
  const ui = fixtureWx(), auth = await load('state/session.ts');
  await auth.signOut(); await auth.signIn();
  const revision = auth.sessionView().revision;
  const settings = await mount('pages/settings/index');
  settings.onShow();
  assert.equal(settings.data.zoneLabel,'中国标准时间');
  ui.handle = (request, base) => request.path === '/api/v1/user/profile' && request.method === 'POST'
    ? success({...fixtures.a,zoneId:request.body.zoneId}) : base();
  const zoneIndex = settings.data.zones.findIndex(zone => zone.id === 'America/New_York');
  await settings.changeZone(input(String(zoneIndex)));
  assert.deepEqual(ui.calls.at(-1).body,{zoneId:'America/New_York'});
  assert.equal(auth.sessionView().revision,revision);
  assert.equal(settings.data.zoneLabel,'美国东部');
  settings.openDocument({currentTarget:{dataset:{kind:'privacy'}}});
  assert.equal(ui.urls.at(-1),'/pages/settings/document?kind=privacy');
  settings.onUnload();

  const inbox = await mount('pages/records/index');
  ui.handle = (request,base) => request.path === '/api/v1/records'
    ? success({items:[summary], nextCursor:request.url.searchParams.has('cursor') ? null : 'next-date-page'}) : base();
  inbox.onShow(); await tick();
  const date = () => { inbox.openFilter(); inbox.switchFilter(dataset({ kind: 'date' })); };
  const selectDate = (field, value) => inbox.setDraftDate({ ...dataset({ field }), ...input(value) });
  date(); inbox.toggleDraftFavorite();
  inbox.setDatePreset(dataset({ preset: 'week' }));
  assert.equal(inbox.data.draft.dateStart, inbox.data.weekStart);
  assert.equal(inbox.data.draft.dateEnd, inbox.data.dateToday);
  selectDate('dateStart', '2026-11-02'); selectDate('dateEnd', '2026-11-01');
  const before = ui.calls.length;
  await inbox.applyFilters();
  assert.equal(ui.calls.length, before);
  assert.equal(inbox.data.panelOpen, true);
  selectDate('dateStart', '2026-11-01');
  await inbox.applyFilters();
  const query = ui.calls.at(-1).url.searchParams;
  assert.equal(query.get('favorite'), 'true');
  assert.equal(query.get('startAt'), '2026-11-01T04:00:00.000Z');
  assert.equal(query.get('endAt'), '2026-11-02T05:00:00.000Z');
  assert.equal(inbox.data.chips.find(chip => chip.id === 'date').label, '2026-11-01');
  await inbox.onReachBottom();
  assert.equal(ui.calls.at(-1).url.searchParams.get('cursor'), 'next-date-page');
  assert.equal(ui.calls.at(-1).url.searchParams.get('endAt'), query.get('endAt'));
  date(); inbox.clearDraftDate(dataset({ field: 'dateStart' }));
  await inbox.applyFilters();
  assert.equal(ui.calls.at(-1).url.searchParams.has('startAt'), false);
  assert.equal(ui.calls.at(-1).url.searchParams.get('endAt'), query.get('endAt'));
  assert.equal(ui.calls.at(-1).url.searchParams.has('cursor'), false);
  assert.equal(inbox.data.chips.find(chip => chip.id === 'date').label, '截至 2026-11-01');
  await inbox.removeFilter(dataset({ kind: 'date' }));
  assert.equal(ui.calls.at(-1).url.searchParams.has('endAt'), false);
  assert.equal(ui.calls.at(-1).url.searchParams.get('favorite'), 'true');
  inbox.onUnload(); await auth.signOut();
});

test('注销先确认和重新验微信身份；失败保留内容，成功只清当前账号的队列', async () => {
  const ui=fixtureWx(), auth=await load('state/session.ts'), outbox=await load('state/outbox.ts');
  await auth.signOut(); ui.actor='b'; await auth.signIn();
  await outbox.queueOffline(auth.offlineScope(),{content:'乙的待同步',sourceType:0},[]);
  await auth.signOut(); ui.actor='a'; await auth.signIn();
  const local='wxfile://draft_photo.jpg';
  ui.files.set(local,'fixture image');
  await outbox.queueOffline(auth.offlineScope(),{content:'甲的待同步',sourceType:0},[{id:'local',kind:'image',local,durationMs:0}]);
  const settings=await mount('pages/settings/index'); settings.onShow();
  ui.confirm=false;
  const loginCount=ui.logins;
  await settings.deleteAccount();
  assert.equal(ui.logins,loginCount);
  assert.ok(!ui.calls.some(call => call.path === '/api/v1/user/deletion'));
  ui.confirm=true;
  ui.handle=(request,base) => request.path==='/api/v1/user/deletion' ? rejected(422,42200) : base();
  await settings.deleteAccount();
  assert.equal(auth.sessionView().profile.id,fixtures.a.id);
  assert.equal(outbox.pendingItems().length,1);
  assert.ok(ui.storage.has(SESSION_KEY));
  ui.handle=(request,base) => request.path==='/api/v1/user/deletion' ? success({deleted:true}) : base();
  await settings.deleteAccount();
  const deletion=ui.calls.at(-1);
  assert.equal(deletion.method,'POST');
  assert.equal(deletion.authorization,'Bearer '+'a'.repeat(43));
  assert.deepEqual(deletion.body,{code:'wechat-code-a'});
  assert.equal(auth.sessionView().profile,null);
  assert.equal(settings.data.signedIn,false);
  assert.ok(!ui.storage.has(SESSION_KEY));
  assert.ok(!Array.from(ui.files.keys()).some(path => path.includes('/'+fixtures.a.id+'/')));
  assert.ok(Array.from(ui.files.keys()).some(path => path.includes('/'+fixtures.b.id+'/')));
  settings.onUnload();
});

async function mountPhotoDetail(receiveOriginal = queueMicrotask) {
  const ui = fixtureWx(), auth = await load('state/session.ts');
  await auth.signOut(); await auth.signIn();
  const id = '321', original = '/api/v1/attachments/'+id+'/content', thumb = original+'?variant=thumb';
  const originalFile = 'wxfile://original.jpg';
  const row = {...summary, content:'图片', note:'', zoneId:fixtures.a.zoneId, updatedAt:createdAt, attachmentCount:1,
    attachments:[{id, kind:'image', path:original, thumbnailPath:thumb, durationMs:0}], tagIds:[]};
  ui.handle = (req, base) => req.path === '/api/v1/records/'+row.id ? success(row) : base();
  const fetched = [];
  wx.downloadFile = (options) => {
    const url = new URL(options.url);
    assert.equal(options.header.Authorization, 'Bearer '+ui.actor.repeat(43));
    fetched.push(url.pathname+url.search);
    const done = () => options.success({statusCode:200, tempFilePath:url.search?'wxfile://thumb.jpg':originalFile});
    if (url.search) queueMicrotask(done); else receiveOriginal(done);
    return {abort(){}};
  };
  const detail = await mount('pages/records/detail');
  detail.onLoad({id:row.id}); detail.onShow(); await tick();
  return {ui, auth, detail, id, original, thumb, originalFile, fetched,
    press: () => detail.openPhotoMenu({detail:{id}}),
    close: async () => { detail.onUnload(); await auth.signOut(); }};
}

test('详情长按只打开微信原生菜单，点按放大仍启用长按菜单', async () => {
  const { detail, id, original, thumb, originalFile, fetched, close } = await mountPhotoDetail();
  const menus = [];
  let writes = 0, shares = 0, sheets = 0, preview;
  wx.showShareImageMenu = (options) => menus.push(options);
  wx.showActionSheet = ({fail}) => { sheets++; fail({errMsg:'cancel'}); };
  wx.saveImageToPhotosAlbum = ({success:done}) => { writes++; done(); };
  wx.shareFileMessage = ({complete}) => { shares++; complete(); };
  wx.previewImage = (options) => { preview = options; };
  const { methods } = await register('components/attachment-strip/index', 'Component');
  let dispatched;
  const strip = { ...methods, data: { items: detail.data.files, imageMenu: false, preparing: '' },
    triggerEvent(name, media) {
      if (name === 'open') dispatched = detail.openMedia({ detail: media });
      if (name === 'photomenu') dispatched = detail.openPhotoMenu({ detail: media });
    },
  };
  const longPress = (target = id) => {
    dispatched = undefined;
    strip.openPhotoMenu(dataset({ id: target }));
    return dispatched;
  };
  assert.equal(longPress(), undefined, '首页和编辑页不启用图片菜单');
  strip.data.imageMenu = true;
  assert.equal(longPress('not-an-image'), undefined);
  const opening = longPress(); await tick();
  assert.deepEqual(fetched, [thumb, original]);
  assert.equal(menus.length, 1);
  assert.equal(menus[0].path, originalFile);
  await longPress();
  assert.equal(menus.length, 1, '菜单未结束时不重复打开');
  assert.equal(preview, undefined, '长按不同时打开大图');
  menus[0].fail({errMsg:'showShareImageMenu:fail cancel'}); await opening;
  const reopened = longPress(); await tick();
  assert.equal(menus.length, 2);
  menus[1].success(); await reopened;
  assert.deepEqual([sheets, writes, shares], [0, 0, 0], '原生取消不兜底，长按也不直接保存或分享');
  strip.open(dataset({id})); await dispatched;
  assert.deepEqual(preview.urls, [originalFile]);
  assert.equal(preview.current, originalFile);
  assert.equal(preview.showmenu, true);
  await close();
});

test('原生菜单不可用时，点选才保存原图或分享，取消不操作', async () => {
  const { ui, originalFile, press, close } = await mountPhotoDetail();
  let sheet, modal, opened = 0;
  const shares = [], writes = [];
  wx.showShareImageMenu = ({fail}) => fail({errMsg:'showShareImageMenu:fail not supported'});
  wx.showActionSheet = (options) => { sheet = options; };
  wx.getSetting = ({success}) => success({authSetting:{'scope.writePhotosAlbum':false}});
  wx.showModal = (options) => { modal = options; };
  wx.openSetting = ({success}) => { opened++; success({authSetting:{'scope.writePhotosAlbum':true}}); };
  wx.saveImageToPhotosAlbum = (options) => {
    writes.push(options.filePath);
    if (writes.length === 1) options.fail({errMsg:'saveImageToPhotosAlbum:fail auth deny'});
    else options.success();
  };
  wx.shareFileMessage = ({filePath, complete}) => { shares.push(filePath); complete(); };

  let menu = press(); await tick();
  assert.deepEqual(sheet.itemList, ['保存到相册', '分享给朋友']);
  assert.equal(writes.length, 0);
  sheet.fail({errMsg:'showActionSheet:fail cancel'}); await menu;
  assert.equal(writes.length, 0);
  assert.equal(shares.length, 0);

  menu = press(); await tick();
  sheet.success({tapIndex:1}); await menu;
  assert.deepEqual(shares, [originalFile]);
  assert.equal(writes.length, 0, '分享不写入相册');

  menu = press(); await tick();
  sheet.success({tapIndex:0}); await tick();
  assert.deepEqual(writes, [originalFile]);
  assert.match(modal.content, /长按图片，再选「保存到相册」/);
  modal.success({confirm:true, cancel:false}); await menu;
  assert.equal(opened, 1);
  assert.equal(writes.length, 1, '授权后不自动重试保存');

  menu = press(); await tick();
  sheet.success({tapIndex:0}); await menu;
  assert.deepEqual(writes, [originalFile, originalFile]);
  assert.equal(ui.toasts.at(-1), '已保存到相册');
  await close();
});

test('详情图片菜单丢弃离页后下载完成的原图和换号后的菜单选择', async () => {
  let delayed, pause = true, nativeMenus = 0, writes = 0, sheet;
  const { ui, auth, detail, press, close } = await mountPhotoDetail((done) => {
    if (pause) delayed = done; else queueMicrotask(done);
  });
  wx.showShareImageMenu = ({success}) => { nativeMenus++; success(); };
  wx.saveImageToPhotosAlbum = ({success}) => { writes++; success(); };
  wx.showActionSheet = (options) => { sheet = options; };

  const late = press(); await tick();
  assert.equal(typeof delayed, 'function');
  detail.onHide(); detail.onShow(); await tick();
  delayed(); await late;
  assert.equal(nativeMenus, 0, '再次进入也不弹出上次的图片菜单');
  assert.equal(detail.data.preparingPhoto, '');

  pause = false;
  delete wx.showShareImageMenu;
  const oldMenu = press(); await tick();
  assert.deepEqual(sheet.itemList, ['保存到相册']);
  await auth.signOut(); ui.actor = 'b'; await auth.signIn(); await tick();
  sheet.success({tapIndex:0}); await oldMenu;
  assert.equal(writes, 0, '不保存上一账号的图片');
  await close();
});

test('编辑可单独改识别字段、清空误识别、恢复自动且不改正文', async () => {
  const ui=fixtureWx(), auth=await load('state/session.ts');
  await auth.signOut(); await auth.signIn();
  const row={...summary,content:'13800000000 北京市某路 1 号',note:'原备注',zoneId:fixtures.a.zoneId,updatedAt:createdAt,
    attachments:[],tagIds:[],recognizedData:{phone:'13800000000',address:'北京市某路 1 号'},recognitionOverride:{url:'https://example.org',amount:'10元'}};
  const path='/api/v1/records/'+row.id;
  ui.handle=(request,base)=>request.path!==path ? base() : request.method==='PUT'
    ? success({...row,version:2,recognitionOverride:request.body.recognitionOverride}) : success(row);
  const edit=await mount('pages/records/edit');
  edit.onLoad({id:row.id}); edit.onShow(); await tick();
  edit.toggleFields();
  const field = (key, value) => ({ detail:{value},currentTarget:{dataset:{key}} });
  edit.changeField(field('phone','010-12345678'));
  edit.changeField(field('address',''));
  edit.resetField(field('url'));
  const values=Object.fromEntries(edit.data.recognitionRows.map(({key,value})=>[key,value]));
  assert.equal(values.phone,'010-12345678');
  assert.equal(values.address,'');
  assert.equal(values.url,'');
  await edit.save();
  const saved=ui.calls.find(call=>call.path===path&&call.method==='PUT');
  assert.equal(saved.body.content,row.content);
  assert.equal(saved.body.note,row.note);
  assert.deepEqual(saved.body.recognitionOverride,{phone:'010-12345678',address:'',amount:'10元'});
  edit.onUnload(); await auth.signOut();
});

test('日历跳过不存在的时间且按真实 23/25 小时日计算边界', async () => {
  const calendar = await load('model/calendar.ts');
  const zone='America/Los_Angeles';
  assert.deepEqual(calendar.dateBounds('2026-03-08','2026-03-08',zone),{
    startAt:'2026-03-08T08:00:00.000Z',endAt:'2026-03-09T07:00:00.000Z',
  });
  assert.equal(calendar.wallInstant('2026-03-08','02:30',zone),undefined);
  assert.equal(calendar.wallInstant('2026-11-01','01:30',zone)?.toISOString(),'2026-11-01T08:30:00.000Z');
  assert.deepEqual(calendar.dateBounds('','2026-12-09','Asia/Shanghai'),{
    startAt:undefined,endAt:'2026-12-09T16:00:00.000Z',
  });
  assert.equal(calendar.dateBounds('2026-02-30','','UTC'),undefined);
  assert.equal(calendar.dateBounds('','2026-02-30','UTC'),undefined);
});
