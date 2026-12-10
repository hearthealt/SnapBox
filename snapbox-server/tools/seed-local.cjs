// 本地预览样本。只给当前 AppID 唯一的已登录账号追加，不创建微信身份，也不覆盖记录。
const { randomUUID, createHash }=require('node:crypto');
const { crc32,deflateSync }=require('node:zlib');
const { mysql,column,writeMedia,config }=require('./local-db.cjs');
const app=config.SNAPBOX_WECHAT_APP_ID;
if(!/^wx[a-f0-9]{16}$/.test(app||'')||!column('sb_user','avatar_path')||column('sb_user','avatar_jpeg')) throw new Error('请先完成本地迁移并使用真实小程序登录');
const owners=mysql("SELECT id FROM sb_user WHERE app_id='"+app+"' AND status='ACTIVE' ORDER BY id;").split('\n').filter(Boolean);
if(owners.length!==1||!/^[1-9][0-9]*$/.test(owners[0])) throw new Error('本地不是唯一的已登录账号，未写入任何样本');
const owner=owners[0],mark='[SNAPBOX_LOCAL_SEED_V1]';
const hasSeed="user_id="+owner+" AND LOCATE('"+mark+"',note)>0";
const existing=Number(mysql('SELECT COUNT(*) FROM sb_record WHERE '+hasSeed+';'));
if(existing){console.log('该账号已有 '+existing+' 条联调样本，未重复写入。');process.exit(0);}
const tags=['联调｜生活','联调｜工作','联调｜整理','联调｜图片'];
const rows=[
 ['旅行截图','登车计划（合成素材），详情里可查看两张图。',6,0,1,3,2],
 ['采购提醒','明天下午三点核对清单：滤纸、挂钩、收纳袋。',4,0,0,0,0,1],
 ['设计参考链接','项目参考 https://example.org/design — 先记录，等下次评审一起看。',1,0,1,1],
 ['纯图片样本','',6,0,0,3,1],
 ['项目交接笔记','确认接口字段，安排回归测试。',0,1,0,1],
 ['收据留档','本次合计 ￥128.50，保留照片备用。',5,0,0,0,1],
 ['已归档的路线','示例市海棠区春风路18号（虚构）。',3,2,0,2],
 ['电话号码样本','占位号码 010-00000000，仅用于验证识别。',2,0,0,2],
 ['周五会议','周五10点整理待讨论项。',4,0,0,1,0,-1],
 ['厨房整理','调味品按常用与备用分类。',0,0,1,0],
 ['短链剪藏','参考入口 https://example.net/guide',1,0,0,1],
 ['完成：报销登记','金额 58 元，已做备注。',5,1,1,1],
 ['灵感截图','合成预览素材，无实际个人信息。',6,0,0,3,1],
 ['快递自提位置','示例市环湖区银杏街20号（虚构）。',3,0,0,0],
 ['书签','https://example.org/reading 周末阅读。',1,0,0,2],
 ['明晚备忘','明晚8点核对预约。',4,0,0,0,0,2],
 ['整理相册','只保留能说明事情的照片。',0,1,0,3],
 ['账单回顾','本月 ￥96.00，已归档。',5,2,0,2],
 ['可恢复样本','这条预置在回收站，可恢复后查看。',0,0,0,2,1,0,true],
 ['待核对清单','桌面文件：草稿、图标、接口笔记。',0,0,0,1],
 ['周末购物','牛奶、茶叶、面包。',0,0,0,0],
 ['收藏：测试站点','https://example.com/ 联调站点。',1,0,1,1],
 ['已完成的时间安排','12月8日10点，样本事项。',4,1,0,1],
 ['附图备忘','用于验证列表封面、编辑移除与回收站。',6,0,1,3,1],
 ['观察记录','试一下搜索关键词「海棠」或切换标签。',0,0,0,2],
];
function text(s){return "CONVERT(UNHEX('"+Buffer.from(s,'utf8').toString('hex')+"') USING utf8mb4)";}
function png(w,h,index) {
  const bytes=Buffer.alloc((w*3+1)*h),palette=[[53,82,92],[57,81,134],[152,91,63],[99,71,112]];
  const color=palette[index%palette.length];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const pos=y*(w*3+1)+1+x*3;
    const strip=y<h*.18,card=x>w*.1&&x<w*.9&&y>h*.28&&y<h*.87;
    const textLine=card&&y>h*.39&&y<h*.68&&Math.trunc(y/(h*.06))%2===0&&x>w*.18&&x<w*(.62+(index%3)*.08);
    const c=strip?color:textLine?[166,174,188]:card?[250,250,251]:[229,234,240];
    bytes[pos]=c[0];bytes[pos+1]=c[1];bytes[pos+2]=c[2];
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(w,0);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
  const chunk=(kind,value)=>{
    const type=Buffer.from(kind),len=Buffer.alloc(4),checksum=Buffer.alloc(4);
    len.writeUInt32BE(value.length);checksum.writeUInt32BE(crc32(Buffer.concat([type,value])));
    return Buffer.concat([len,type,value,checksum]);
  };
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(bytes)),chunk('IEND',Buffer.alloc(0))]);
}
const queries=['START TRANSACTION;',"SELECT id INTO @owner FROM sb_user WHERE id="+owner+" AND app_id='"+app+"' AND status='ACTIVE' FOR UPDATE;",
  'SET @seed=IF(EXISTS(SELECT 1 FROM sb_record WHERE '+hasSeed+'),NULL,@owner);'];
// 并发重复运行时，第二个事务会因 @seed 为空回滚；不插入重复记录。
for(const tag of tags)queries.push('INSERT IGNORE INTO sb_tag(user_id,name) VALUES(@owner,'+text(tag)+');');
let count=0;
rows.forEach(([title,body,type,status,star,tag,images=0,remind=0,trash=false],i)=>{
  const SQLDate='TIMESTAMPADD(HOUR,-'+(i*5+1)+',UTC_TIMESTAMP(3))';
  const at=remind?'TIMESTAMPADD(DAY,'+remind+',UTC_TIMESTAMP(3))':'NULL';
  queries.push('INSERT INTO sb_record(user_id,title,content,note,content_type,source_type,status,is_favorite,zone_id,created_at,updated_at,remind_at,deleted_at,purge_after) VALUES(@seed,'
    +text('测试｜'+title)+','+text(body)+','+text(mark+' 可在联调结束后删除。')+','+type+','+(images?1:0)+','+status+','+star+",'Asia/Shanghai',"+SQLDate+','+SQLDate+','+at+','+(trash?'UTC_TIMESTAMP(3),TIMESTAMPADD(DAY,30,UTC_TIMESTAMP(3))':'NULL,NULL')+');',
    'SET @record=LAST_INSERT_ID();', 'INSERT INTO sb_record_tag(user_id,record_id,tag_id) SELECT @seed,@record,id FROM sb_tag WHERE user_id=@seed AND name='+text(tags[tag])+';');
  for(let j=0;j<images;j++) {
    const creationDate=new Date(Date.now()-(i*5+1)*3600_000), full=png(720,480,i+j),thumb=png(360,240,i+j);
    const source=writeMedia('images','png',full,creationDate),cover=writeMedia('thumbs','png',thumb,creationDate);
    const digest=createHash('sha256').update(full).digest('hex');
    queries.push("INSERT INTO sb_attachment(user_id,record_id,upload_key,digest,kind,stored_path,thumb_path,mime_type,size_bytes,width_px,height_px,status,sort_order,created_at) VALUES(@seed,@record,'"
      +randomUUID()+"',UNHEX('"+digest+"'),'image','"+source.key+"','"+cover.key+"','image/png',"+(full.length+thumb.length)+",720,480,'BOUND',"+j+','+SQLDate+');');
    count++;
  }
});
queries.push('COMMIT;');
mysql(queries.join('\n'));
const inserted=Number(mysql('SELECT COUNT(*) FROM sb_record WHERE '+hasSeed+';'));
if(inserted!==rows.length)throw new Error('样本数量与预期不同，请检查本地数据');
console.log('当前微信账号：已添加 '+inserted+' 条联调样本、'+count+' 张合成图片、'+tags.length+' 个测试标签（包含提醒、归档、收藏和回收站）。');
