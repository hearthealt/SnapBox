const test=require('node:test');
const assert=require('node:assert/strict');
const {load}=require('./load-miniapp.cjs');
const {fixtureWx,rejected,success,tick}=require('./wx-fixture.cjs');

async function register(route,type='Page') {
  let value;
  global[type]=definition=>{value=definition;};
  try {await load(route,true);} finally {delete global[type];}
  return value;
}
async function page(route) {
  const definition=await register(`pages/${route}.ts`);
  return {...definition,data:structuredClone(definition.data),setData(patch,next){Object.assign(this.data,patch);next?.();}};
}
const event=detail=>({detail});
const tap=dataset=>({currentTarget:{dataset}});
const at='2026-12-08T08:00:00Z';
const row=(id,version=1)=>({id,version,title:'整理 '+id,status:0,contentType:0,favorite:false,createdAt:at,excerpt:'收纳',attachmentCount:0});

test('收纳批量选择不打开详情，确认后发送精确版本，冲突提示并清选择',async()=>{
  const ui=fixtureWx(), auth=await load('state/session.ts'), inbox=await page('records/index');
  await auth.signIn();
  let rows=[row('110',4),row('120',7)], mode='ok';
  ui.handle=(r,base)=>{
    if(r.path==='/api/v1/records') return success({items:rows,nextCursor:null});
    if(r.path==='/api/v1/records/batch') {
      if(mode==='conflict') return rejected(409,40901);
      rows=rows.filter(item=>!r.body.records.some(x=>x.id===item.id));
      return success({updated:r.body.records.length});
    }
    return base();
  };
  try {
    inbox.onShow();await tick();
    inbox.toggleBatch();inbox.open(event({id:'110'}));
    assert.equal(inbox.data.selectedCount,1);assert.equal(ui.urls.length,0);
    inbox.selectLoaded();assert.equal(inbox.data.selectedCount,2);
    const calls=()=>ui.calls.filter(r=>r.path==='/api/v1/records/batch');
    wx.showModal=({success:done})=>done({confirm:false});
    await inbox.runBatch(tap({action:'archive'}));assert.equal(calls().length,0);
    wx.showModal=({success:done})=>done({confirm:true});
    mode='conflict';await inbox.runBatch(tap({action:'archive'}));
    assert.deepEqual(calls()[0].body,{action:'archive',records:[{id:'110',version:4},{id:'120',version:7}]});
    assert.equal(inbox.data.selecting,false);assert.equal(rows.length,2);assert.match(ui.toasts.at(-1),/未执行批量/);
    mode='ok';inbox.toggleBatch();inbox.selectLoaded();await inbox.runBatch(tap({action:'trash'}));
    assert.equal(calls()[1].body.action,'trash');assert.equal(rows.length,0);assert.equal(inbox.data.selectedCount,0);
    assert.equal(ui.toasts.at(-1),'已移入回收站 2 条');
  } finally {inbox.onUnload();await auth.signOut();}
});

test('重复收纳取消后原文仍在，允许确认继续写入独立记录',async()=>{
  const ui=fixtureWx(), auth=await load('state/session.ts'), home=await page('index/index');
  await auth.signIn();
  const payload='https://example.test/重复';
  const existing=row('101');let confirmed=false;
  ui.handle=(r,base)=>{
    if(r.path==='/api/v1/records/duplicates'){assert.equal(r.body.content,payload);return success([{id:'101',title:'原收纳',status:0}]);}
    if(r.path==='/api/v1/records'&&r.method==='POST') return success({...row('102'),contentType:1},201);
    return base();
  };
  wx.showModal=({title,content,success:done})=>{assert.equal(title,'已有相同收纳');assert.match(content,/原收纳/);done({confirm:confirmed});};
  const writes=()=>ui.calls.filter(r=>r.path==='/api/v1/records'&&r.method==='POST');
  try {
    home.onShow();home.onText(event({value:payload}));
    await home.save();assert.equal(writes().length,0);assert.equal(home.data.text,payload);
    confirmed=true;await home.save();assert.equal(writes().length,1);assert.equal(home.data.text,'');
    assert.ok(ui.calls.filter(r=>r.path==='/api/v1/records/duplicates').every(r=>r.header===undefined || r.authorization));
  } finally {home.onUnload();await auth.signOut();}
});

test('循环频率由选择器提交，提醒页独立显示最近到点和下一次',async()=>{
  const ui=fixtureWx(), auth=await load('state/session.ts');
  const formDef=await register('components/reminder-form/index.ts','Component'), events=[];
  const form={...formDef.methods,data:{...formDef.data,at:'',repeat:'once',zoneId:'Asia/Shanghai'},
    setData(patch){Object.assign(this.data,patch);},triggerEvent(name,detail){events.push({name,detail});}};
  formDef.lifetimes.attached.call(form);
  form.setRepeat(event({value:'3'}));form.save();
  assert.equal(events[0].name,'submit');assert.equal(events[0].detail.repeat,'monthly');
  const reminders=await page('reminders/index');await auth.signIn();
  const current=Date.now(), last=new Date(current-1000).toISOString(), next=new Date(current+86_400_000).toISOString();
  ui.handle=(r,base)=>r.path==='/api/v1/reminders'?success([{...row('104'),reminderRepeat:'monthly',remindAt:next,lastRemindedAt:last}]):base();
  try {
    reminders.onShow();await tick();
    assert.equal(reminders.data.due[0].id,'104');assert.equal(reminders.data.upcoming[0].id,'104');
    assert.match(reminders.data.due[0].meta,/每月/);assert.match(reminders.data.upcoming[0].meta,/每月/);
  } finally {reminders.onUnload();await auth.signOut();}
});
