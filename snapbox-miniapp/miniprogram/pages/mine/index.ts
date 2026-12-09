import { ask, notify, showError } from '../../platform/actions';
import { goLogin, openPage } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import type { RecoveryState } from '../../state/session';
import { downloadForSession, sessionView, signOut } from '../../state/session';

const view = new PageView();
const menuItems = [
  { id: 'tags', icon: 'tag', label: '标签管理' },
  { id: 'reminders', icon: 'bell', label: '提醒管理' },
  { id: 'trash', icon: 'trash', label: '回收站' },
  { id: 'export', icon: 'document', label: '数据导出' },
  { id: 'settings', icon: 'settings', label: '设置' },
  { id: 'about', icon: 'info', label: '关于 SnapBox' },
];

Page({
  data: { nickname: '', avatar: '', signedIn: false, recovery: 'idle' as RecoveryState, working: false, menuItems },
  onShow() {
    view.show(this, ({ profile, revision, recovery }, visible) => {
      this.setData({ signedIn: Boolean(profile), nickname: profile?.nickname || '', recovery, avatar: '' });
      if (!visible || !profile?.avatarPath) return;
      void downloadForSession(revision,profile.avatarPath).then((avatar) => {
        if (view.visible(this) && sessionView().profile===profile) this.setData({ avatar });
      }).catch(() => { /* 读取失败时保留默认头像。 */ });
    });
  },
  onHide() { view.hide(this); },
  onUnload() { view.unload(this); },
  account() { if (!this.data.working) goLogin(); },
  avatarError() { this.setData({ avatar: '' }); },
  async logout() {
    if ((!this.data.signedIn && this.data.recovery !== 'retry') || this.data.working) return;
    this.setData({ working: true });
    try {
      if (!await ask('退出登录', '退出后会清除未保存的草稿，已收纳的记录不受影响。', '退出')) return;
      const revoked = await signOut();
      if (view.visible(this)) notify(revoked ? '已退出登录' : '已退出，服务端未确认');
    } finally { this.setData({ working: false }); }
  },
  async exportData(){
    if(this.data.working)return;
    const {profile,revision}=sessionView();if(!profile)return;
    if(!wx.shareFileMessage){notify('当前微信不支持发送导出文件');return;}
    if(!await ask('导出数据','导出文字、标签及附件清单为 JSON 文件，不包含图片原件。','导出')||revision!==sessionView().revision||!view.visible(this))return;
    this.setData({working:true});
    try {
      const filePath=await downloadForSession(revision,'/api/v1/export');
      if(view.visible(this)&&revision===sessionView().revision)wx.shareFileMessage({filePath,fileName:'snapbox-export.json',fail:()=>notify('未发送导出文件')});
    }catch(error){if(view.visible(this))showError(error);}
    finally{this.setData({working:false});}
  },
  openMenu(event: MiniEvent) {
    const item = menuItems.find(({ id }) => id === event.currentTarget.dataset.id);
    if (!item) return;
    switch (item.id) {
      case 'settings':
        openPage('/pages/settings/index');
        break;
      case 'about':
        wx.showModal({ title: item.label, content: '随手收纳文字、链接、图片和语音。', showCancel: false });
        break;
      case 'tags':
      case 'reminders':
      case 'trash':
        if(!this.data.signedIn){goLogin();return;}
        openPage('/pages/'+item.id+'/index');
        break;
      case 'export':
        if(!this.data.signedIn){goLogin();return;}
        void this.exportData();
    }
  },
});
