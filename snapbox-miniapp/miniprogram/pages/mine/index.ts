import { ask, notify } from '../../platform/actions';
import { editAccount, goLogin, openPage } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import { clearOfflineLibrary } from '../../state/offline-cache';
import type { RecoveryState } from '../../state/session';
import { readMedia } from '../../state/media-read';
import { offlineScope, sessionView, signOut } from '../../state/session';

const view = new PageView();
const menuItems = [
  { id: 'tags', icon: 'tag', label: '标签管理' },
  { id: 'reminders', icon: 'bell', label: '提醒管理' },
  { id: 'trash', icon: 'trash', label: '回收站' },
  { id: 'export', icon: 'document', label: '备份与恢复' },
  { id: 'settings', icon: 'settings', label: '设置' },
  { id: 'about', icon: 'info', label: '关于 SnapBox' },
];

Page({
  data: { nickname: '', avatar: '', signedIn: false, recovery: 'idle' as RecoveryState, working: false, menuItems },
  onShow() {
    view.show(this, ({ profile, revision, recovery }, visible) => {
      this.setData({ signedIn: Boolean(profile), nickname: profile?.nickname || '', recovery, avatar: '' });
      if (!visible || !profile?.avatarPath) return;
      void readMedia(revision,profile.avatarPath).then((avatar) => {
        if (view.visible(this) && sessionView().profile===profile) this.setData({ avatar });
      }).catch(() => { /* 读取失败时保留默认头像。 */ });
    });
  },
  onHide() { view.hide(this); },
  onUnload() { view.unload(this); },
  account() {
    if (this.data.working) return;
    if (this.data.signedIn) editAccount();
    else return goLogin(this);
  },
  avatarError() { this.setData({ avatar: '' }); },
  async logout() {
    if ((!this.data.signedIn && this.data.recovery !== 'retry') || this.data.working) return;
    this.setData({ working: true });
    try {
      if (!await ask('退出登录', '退出会清除本机离线浏览副本，云端记录和待同步操作不受影响。', '退出')) return;
      const scope=offlineScope();
      const result=signOut();
      const cleared=clearOfflineLibrary(scope);
      const revoked = await result;
      if (view.visible(this)) notify(!cleared ? '已退出，部分本机副本未清除' : revoked ? '已退出登录' : '已退出，服务端未确认');
    } finally { this.setData({ working: false }); }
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
        if(!this.data.signedIn)return goLogin(this);
        openPage('/pages/'+item.id+'/index');
        break;
      case 'export':
        if(!this.data.signedIn)return goLogin(this);
        openPage('/pages/backup/index');
    }
  },
});
