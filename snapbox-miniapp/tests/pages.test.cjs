const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { load } = require('./load-miniapp.cjs');
const { fixtureWx, fixtures, success, rejected, tick } = require('./wx-fixture.cjs');

const root = resolve(__dirname, '../miniprogram');
const recording = { tempFilePath: 'wxfile://tmp_voice.mp3', duration: 4200 };
const input = (value) => ({ detail: { value } });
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
  assert.deepEqual(menus.map(t=>t.label),['标签管理','提醒管理','回收站','数据导出','设置','关于 SnapBox']);
  for(const {icon} of menus)assert.ok(existsSync(resolve(root,'assets/icons',icon+'.png')));
  const tap=(id)=>mine.openMenu({currentTarget:{dataset:{id}}});
  tap('tags');assert.equal(ui.urls.at(-1),'/pages/account/index');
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

test('各入口打开已注册的账号资料页；跳转失败有提示，不直接登录', async () => {
  const ui = fixtureWx();
  const home = await mount('pages/index/index');
  const inbox = await mount('pages/records/index');
  const mine = await mount('pages/mine/index');
  const app = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8'));
  const accountUrl = '/pages/account/index';
  assert.ok(app.pages.includes(accountUrl.slice(1)));
  assert.ok(!app.tabBar.list.some(({ pagePath }) => pagePath === accountUrl.slice(1)));

  const dialogs = [];
  wx.showModal = ({ title, content, showCancel }) => dialogs.push({ title, content, showCancel });
  ui.navigateError = 'navigateTo:fail can not navigateTo an unregistered page (pages/account/index)';
  home.login();
  await tick();
  assert.deepEqual(dialogs, [{ title: '登录页未加载', content: '请清除编译缓存，再点击「编译」。', showCancel: false }]);
  assert.deepEqual(ui.toasts, []);

  ui.navigateError = 'navigateTo:fail webview count limit exceed';
  inbox.login();
  await tick();
  assert.deepEqual(ui.toasts, ['打不开资料页，请重试']);

  ui.navigateError = undefined;
  mine.account();
  home.login();
  inbox.login();
  await tick();
  assert.deepEqual(ui.urls, Array(5).fill(accountUrl));
  assert.equal(dialogs.length, 1);
  assert.equal(ui.toasts.length, 1);
  assert.equal(ui.logins, 0);
  assert.equal(ui.calls.length, 0);
});

test('登录先确认资料，选头像不申请登录；上传失败可重试，重新登录读取本人资料', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  const mine = await mount('pages/mine/index');
  const account = await mount('pages/account/index');
  let saved = fixtures.a;
  const avatarPath='/api/v1/user/profile/avatar', downloaded='wxfile://tmp_downloaded_avatar.jpg';
  wx.downloadFile=({url,header,success:done})=>{
    assert.equal(url,'http://127.0.0.1:8080'+avatarPath);
    assert.equal(header.Authorization,'Bearer '+'a'.repeat(43));
    queueMicrotask(()=>done({statusCode:200,tempFilePath:downloaded}));
    return {abort(){}};
  };
  const uploads = [];
  ui.handle = (request, base) => {
    if (request.path !== '/api/v1/user/profile' || request.authorization !== `Bearer ${'a'.repeat(43)}`) return base();
    if (request.method === 'POST') saved = { ...saved, nickname: request.body.nickname };
    return success(saved);
  };
  wx.uploadFile = ({ url, name, filePath, header, formData, success: done }) => {
    uploads.push({ url, name, filePath, header, formData });
    const reply = uploads.length === 1 ? rejected(413, 41300) : success(saved = { ...saved, ...formData, avatarPath });
    queueMicrotask(() => done({ statusCode: reply.status, data: JSON.stringify(reply.envelope) }));
    return { abort() {} };
  };

  mine.onShow();
  mine.account();
  assert.equal(ui.urls.at(-1), '/pages/account/index');
  account.onLoad();
  account.onShow();
  account.chooseAvatar({ detail: { avatarUrl: 'https://example.invalid/remote.jpg' } });
  assert.equal(account.data.selectedAvatar, '');
  const filePath = 'wxfile://tmp_avatar.png';
  account.chooseAvatar({ detail: { avatarUrl: filePath } });
  assert.equal(account.data.selectedAvatar, filePath);
  assert.equal(ui.logins, 0);
  assert.equal(ui.calls.length, 0);
  assert.equal(uploads.length, 0);

  const form = { detail: { value: { nickname: '  收纳员 📎  ' } } };
  await account.confirm(form);
  assert.match(account.data.error, /已登录，资料未保存.*2 MB/);
  assert.equal(ui.back, 0);
  const revision = auth.sessionView().revision;
  await account.confirm(form);
  assert.equal(ui.logins, 1);
  assert.equal(ui.back, 1);
  assert.equal(auth.sessionView().revision, revision);
  assert.deepEqual(uploads[1], { url: 'http://127.0.0.1:8080/api/v1/user/profile', name: 'avatar', filePath,
    header: { Accept: 'application/json', Authorization: `Bearer ${'a'.repeat(43)}` }, formData: { nickname: '收纳员 📎' } });
  assert.equal(mine.data.nickname, '收纳员 📎');
  await tick();
  assert.equal(mine.data.avatar, downloaded);
  account.onUnload();

  const edit = await mount('pages/account/index');
  edit.onLoad();
  edit.onShow();
  assert.equal(edit.data.nickname, '收纳员 📎');
  await edit.confirm({ detail: { value: { nickname: '整理员' } } });
  assert.equal(mine.data.nickname, '整理员');
  await tick();
  assert.equal(mine.data.avatar, downloaded);
  assert.equal(ui.logins, 1);
  assert.equal(uploads.length, 2);
  edit.onUnload();
  await auth.signOut();
  assert.equal(mine.data.avatar, '');
  const next = await mount('pages/account/index');
  next.onLoad();
  next.onShow();
  await next.confirm({ detail: { value: { nickname: '' } } });
  assert.equal(mine.data.nickname, '整理员');
  await tick();
  assert.equal(mine.data.avatar, downloaded);
  assert.equal(uploads.length, 2);
  assert.equal(ui.storage.size, 1);
  await auth.signOut();
  next.onUnload();
  mine.onUnload();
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
  assert.deepEqual(inbox.data.items, []);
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
  home.login();
  assert.equal(ui.urls.at(-1), '/pages/account/index');
  home.onHide();
  const account = await mount('pages/account/index');
  account.onLoad();
  account.onShow();
  const form = { detail: { value: { nickname: '' } } };
  await Promise.all([account.confirm(form), account.confirm(form)]);
  assert.equal(ui.logins, 1);
  assert.equal(ui.back, 1);
  account.onUnload();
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
  assert.deepEqual(inbox.data.items.map(({ id }) => id), [common.id]);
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
  assert.deepEqual(inbox.data.items, []);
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
  const { dateAt, dateKey, timeKey } = await load('model/record.ts');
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
  assert.equal(dateKey(selected), dateKey(dateAt(new Date(), 1)));
  assert.equal(timeKey(selected), '09:00');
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

test('收纳完整展示类型与标签；组合筛选用服务端参数，标签更新按 ID 关联', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const inbox = await mount('pages/records/index');
  const lateTag = { id: '9900', name: '项目文档归档标签九月' };
  let tags = [...Array.from({ length: 9 }, (_, i) => ({ id: String(9000 + i), name: `标签${i + 1}` })), lateTag];
  ui.handle = (request, base) => request.path === '/api/v1/tags' ? success(tags) : base();
  inbox.onShow();
  await tick();
  const dataset = (value) => ({ currentTarget: { dataset: value } });
  const choose = (kind, id) => { inbox.openFilter(dataset({ kind })); inbox.chooseFilter(dataset({ id })); };
  const lastFilter = () => Object.fromEntries(ui.calls.filter(({ path }) => path === '/api/v1/records').at(-1).url.searchParams);
  assert.equal(inbox.data.typeOptions.length, 9);
  choose('type', '7');
  assert.equal(lastFilter().contentType, '7');
  inbox.openFilter(dataset({ kind: 'tag' }));
  assert.equal(inbox.data.tagChoices.length, 11, '长标签列表显示完整，不截断选项');
  inbox.searchTags(input('项目文档'));
  assert.deepEqual(inbox.data.tagChoices.map(({ id }) => id), ['all', lateTag.id]);
  inbox.chooseFilter(dataset({ id: lateTag.id }));
  choose('type', '6');
  choose('status', '0');
  inbox.toggleFavorite();
  inbox.inputSearch(input(' 旅行 '));
  inbox.find();
  await tick();
  assert.equal(inbox.data.panelOpen, false);
  assert.deepEqual(lastFilter(), { limit: '20', keyword: '旅行', contentType: '6', status: '0', tagId: lateTag.id, favorite: 'true' });
  inbox.onHide();
  tags = [{ ...lateTag, name: '已改名的项目' }, ...tags.slice(0, -1).reverse()];
  inbox.onShow();
  await tick();
  assert.equal(inbox.data.tag.name, '已改名的项目');
  assert.equal(lastFilter().tagId, lateTag.id);
  tags = tags.slice(1);
  await inbox.refreshTags();
  await tick();
  assert.equal(inbox.data.tag.name, '全部标签');
  assert.equal(lastFilter().tagId, undefined);
  assert.equal(lastFilter().contentType, '6');
  inbox.resetFilters();
  await tick();
  assert.equal(inbox.data.hasFilters, false);
  assert.deepEqual(lastFilter(), { limit: '20' });
  inbox.onHide();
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
  inbox.onShow();
  await tick();
  await inbox.onReachBottom();
  assert.deepEqual(inbox.data.items.map(({ id }) => id), [summary.id, other.id]);
  await inbox.onReachBottom();
  assert.match(inbox.data.error, /刷新/);
  await inbox.retry();
  assert.equal(firstPageCount, 2);
  assert.deepEqual(inbox.data.items.map(({ id }) => id), [summary.id]);
  await inbox.onPullDownRefresh();
  assert.equal(ui.pulls, 1);
  inbox.onUnload();
  await auth.signOut();
});

test('已退出账号的慢列表回包不能让新账号看到旧记录', async () => {
  const ui = fixtureWx();
  const auth = await load('state/session.ts');
  await auth.signIn();
  const inbox = await mount('pages/records/index');
  let finish;
  ui.handle = (request, base) => {
    if (request.path !== '/api/v1/records') return base();
    return request.authorization.includes('a'.repeat(43))
      ? new Promise((resolve) => { finish = resolve; })
      : success({ items: [], nextCursor: null });
  };
  inbox.onShow();
  await tick();
  assert.ok(finish);
  await auth.signOut();
  ui.actor = 'b';
  await auth.signIn();
  finish(success({ items: [summary], nextCursor: null }));
  await tick();
  assert.deepEqual(inbox.data.items, []);
  assert.equal(inbox.data.error, '');
  inbox.onUnload();
  await auth.signOut();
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
  const clip = { ...component.methods, data: { ...component.data, path: recording.tempFilePath },
    setData(patch) { Object.assign(this.data, patch); } };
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
});

test('详情主动触发 OCR 和转写，展示结果；隐藏后旧结果不落到页面', async () => {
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
  try {
    assert.deepEqual(sheet.data.textRows.map(r=>r.action),['提取文字','重试']);
    assert.equal(ui.calls.filter(r=>r.path.includes('/recognitions')&&r.method==='POST').length,0);
    await sheet.requestText(tap(image));assert.equal(sheet.data.textRows[0].status,'PENDING');
    imageStatus='READY';await sheet.reloadText();
    sheet.toggleText(tap(image));assert.equal(sheet.data.textOpen,image);
    sheet.copyTextResult(tap(image));assert.equal(ui.copy,'图片识别文字');
    await sheet.requestText(tap(voice));
    assert.equal(sheet.data.textRows[1].stateLabel,'处理中');
    const late=sheet.reloadText();await tick();sheet.onHide();resolveLate();await late;
    assert.deepEqual(sheet.data.textRows,[]);
    assert.equal(sheet.data.textOpen,'');
  } finally { sheet.onUnload();await auth.signOut(); }
});
