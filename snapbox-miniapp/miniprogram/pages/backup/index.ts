import { objectOf, protocolError } from '../../api/http';
import { ask, canceled, notify, showError } from '../../platform/actions';
import { goLogin } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import { downloadForSession, restoreBackupForSession, sessionView } from '../../state/session';

const view = new PageView();
const MAX_ZIP_BYTES = 768 * 1024 * 1024;
const empty = { working: '', result: '' };
const tasks = new WeakMap<object,object>();

function chooseZip(): Promise<{path:string;name:string;size:number}|undefined> {
  return new Promise((resolve,reject)=>{
    if (!wx.chooseMessageFile) { reject(new Error('当前微信不支持从聊天选择文件')); return; }
    wx.chooseMessageFile({count:1,type:'file',extension:['zip'],success:result=>resolve(result.tempFiles[0]),
      fail:error=>canceled(error)?resolve(undefined):reject(new Error('无法选择备份文件'))});
  });
}
function restored(value: unknown) {
  const {records,attachments,tagsAdded,duplicate}=objectOf(value);
  if (typeof records!=='number' || !Number.isSafeInteger(records) || records<0 || typeof attachments!=='number'
    || !Number.isSafeInteger(attachments) || attachments<0 || typeof tagsAdded!=='number' || !Number.isSafeInteger(tagsAdded)
    || tagsAdded<0 || typeof duplicate!=='boolean') throw protocolError();
  return {records,attachments,tagsAdded,duplicate};
}
function remove(path: string): void { try { wx.getFileSystemManager().unlinkSync(path); } catch { /* 微信临时文件也会自动回收。 */ } }

function shareZip(filePath: string): Promise<void> {
  return new Promise((resolve,reject)=>{
    wx.shareFileMessage!({filePath,fileName:`snapbox-${new Date().toISOString().slice(0,10)}.zip`,
      success:()=>resolve(), fail:error=>canceled(error)?resolve():reject(new Error('未能发送备份文件'))});
  });
}

Page({
  data:{...empty,signedIn:false},
  onShow(){view.show(this,({profile})=>{this.setData({signedIn:Boolean(profile),...(!profile?empty:{})});});},
  onHide(){view.hide(this);},
  onUnload(){view.unload(this);tasks.delete(this);},
  login(){return goLogin(this);},
  async exportZip(){
    const {profile,revision}=sessionView();
    if (!profile || tasks.has(this)) return;
    if (!wx.shareFileMessage) { notify('当前微信不支持发送备份文件'); return; }
    const ticket={}; tasks.set(this,ticket);
    const current=()=>sessionView().revision===revision && tasks.get(this)===ticket;
    const live=()=>view.visible(this) && current();
    try {
      if (!await ask('导出 ZIP','备份含文字、图片和录音，未加密。建议发送给自己的文件传输助手。','导出') || !live()) return;
      this.setData({working:'正在生成备份',result:''});
      const filePath=await downloadForSession(revision,'/api/v1/backup');
      if (!live()) { remove(filePath); return; }
      this.setData({working:'发送备份'});
      // 微信发送面板可能暂时隐藏当前页，等回调后再清理文件和按钮状态。
      try { await shareZip(filePath); } finally { remove(filePath); }
    } catch(error){
      if(live()) showError(error);
      else if(current() && error instanceof Error) this.setData({result:error.message});
    }
    finally{if(tasks.get(this)===ticket){tasks.delete(this);this.setData({working:''});}}
  },
  async restoreZip(){
    const {profile,revision}=sessionView();
    if (!profile || tasks.has(this)) return;
    const ticket={}; tasks.set(this,ticket);
    const live=()=>view.visible(this) && sessionView().revision===revision && tasks.get(this)===ticket;
    try {
      const file=await chooseZip();
      if (!file || !live()) return;
      if (!file.path || !/\.zip$/i.test(file.name) || !(file.size>0 && file.size<=MAX_ZIP_BYTES)) throw new Error('请选择有效的 ZIP 备份');
      if (!await ask('恢复备份','将记录和附件新增到当前账号，不覆盖原有收纳。同一备份文件不会重复导入。','恢复') || !live()) return;
      this.setData({working:'正在恢复备份',result:''});
      const counts=await restoreBackupForSession(revision,file.path,restored);
      if (live()) this.setData({result:counts.duplicate?'这份备份已恢复过':`已恢复 ${counts.records} 条收纳、${counts.attachments} 个附件`});
    } catch(error){if(live())showError(error);}
    finally{if(tasks.get(this)===ticket){tasks.delete(this);this.setData({working:''});}}
  },
});
