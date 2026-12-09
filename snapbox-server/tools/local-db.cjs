// 只对本机开发库执行；密码通过子进程环境传入，不放进参数或日志。
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const moduleDir = path.resolve(__dirname,'..');
const config = parseEnv(fs.readFileSync(path.join(moduleDir,'.env'),'utf8'));
const match = /^jdbc:mysql:\/\/(127\.0\.0\.1|localhost):(\d{1,5})\/snapbox(?:\?[^\r\n]*)?$/.exec(config.SNAPBOX_DB_URL || '');
if (!match || +match[2]<1 || +match[2]>65535) throw new Error('此工具只允许操作 .env 中配置的本地 snapbox 库');
const root = path.resolve(moduleDir,process.env.SNAPBOX_MEDIA_DIR || config.SNAPBOX_MEDIA_DIR || 'media-data');
function mysql(sql,schema='snapbox') {
  if (schema !== 'snapbox' && !/^snapbox_it_[a-f0-9]+$/.test(schema)) throw new Error('不允许操作该数据库');
  const result=spawnSync('mysql',['--no-defaults','--protocol=TCP','--host=127.0.0.1','--port='+match[2],
    '--user='+config.SNAPBOX_DB_USER,'--default-character-set=utf8mb4','--batch','--raw','--skip-column-names','--database='+schema],
    {input:sql+'\n',encoding:'utf8',windowsHide:true,env:{...process.env,MYSQL_PWD:config.SNAPBOX_DB_PASSWORD||''},maxBuffer:32*1024*1024});
  if(result.error) throw new Error('不能启动本地 mysql 命令：'+result.error.code);
  if(result.status!==0) throw new Error('本地 MySQL 操作失败（'+(result.stderr.match(/ERROR \d+(?: \([A-Z0-9]+\))?/)?.[0]||result.status)+'）');
  return result.stdout.replace(/\r\n/g,'\n').trim();
}
function column(table,name) {
  if(!/^[a-z_]+$/.test(table)||!/^[a-z_]+$/.test(name)) throw new Error('无效表或列');
  return mysql("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='"+table+"' AND COLUMN_NAME='"+name+"';")==='1';
}
function writeMedia(category,extension,bytes,date=new Date()) {
  if (!['avatars','images','thumbs','audio'].includes(category) || !['jpg','png','mp3'].includes(extension)) throw new Error('非法媒体分类');
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'})
    .formatToParts(date).map(p=>[p.type,p.value]));
  const directories=[category,parts.year,parts.month,parts.day];
  fs.mkdirSync(root,{recursive:true});
  let folder=root;
  if (!fs.lstatSync(folder).isDirectory()) throw new Error('媒体根目录不是普通目录');
  for (const segment of directories) {
    folder=path.join(folder,segment);
    try { fs.mkdirSync(folder); } catch(e) { if(e.code!=='EEXIST') throw e; }
    if(!fs.lstatSync(folder).isDirectory()) throw new Error('媒体目录不能是链接');
  }
  const name=randomUUID()+'.'+extension, target=path.join(folder,name), staged=target+'.tmp';
  fs.writeFileSync(staged,bytes,{flag:'wx',flush:true});
  fs.renameSync(staged,target);
  return {key:directories.concat(name).join('/'),target};
}
module.exports={mysql,column,writeMedia,config};
