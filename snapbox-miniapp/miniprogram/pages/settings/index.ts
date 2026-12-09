import { ApiError } from '../../api/http';
import { availableZones } from '../../model/calendar';
import { ask, notify, showError } from '../../platform/actions';
import { openPage } from '../../platform/routes';
import { clearAccountOutbox, isKnownOffline } from '../../state/outbox';
import { clearOfflineLibrary, downloadOfflineLibrary, offlineLibrary } from '../../state/offline-cache';
import { PageView } from '../../state/page-view';
import { deleteOwnAccount, offlineScope, saveOwnProfile, sessionView } from '../../state/session';

const view = new PageView();
const zones = availableZones();

Page({
  data: { signedIn: false, zones, zoneIndex: 0, zoneLabel: '', working: false, offlineReady:false, offlineAction:'', offlineResult:'' },
  onShow() {
    view.show(this, ({ profile }) => {
      const zoneIndex = zones.findIndex(({ id }) => id === profile?.zoneId);
      this.setData({ signedIn: Boolean(profile), offlineReady:Boolean(offlineLibrary()), offlineResult:'', zoneIndex: Math.max(0, zoneIndex),
        zoneLabel: zones[zoneIndex]?.label ?? profile?.zoneId ?? '' });
    });
  },
  onHide() { view.hide(this); },
  onUnload() { view.unload(this); },
  openDocument(event: MiniEvent) {
    const kind = event.currentTarget.dataset.kind;
    if (kind === 'terms' || kind === 'privacy') openPage('/pages/settings/document?kind=' + kind);
  },
  feedbackError() { notify('暂时无法打开微信反馈'); },
  async changeZone(event: MiniInput) {
    const { profile, revision } = sessionView();
    const choice = zones[Number(event.detail.value)];
    if (!profile || !choice || choice.id === profile.zoneId || this.data.working) return;
    this.setData({ working: true });
    try {
      await saveOwnProfile(revision, { zoneId: choice.id });
      if (view.visible(this)) notify('时区已更新');
    } catch (error) { if (view.visible(this)) showError(error); }
    finally { this.setData({ working: false }); }
  },
  async downloadOffline() {
    const { profile, revision } = sessionView();
    if (!profile || this.data.working) return;
    if (isKnownOffline()) { notify('联网后再下载离线副本'); return; }
    const live=()=>view.visible(this) && sessionView().revision===revision;
    this.setData({working:true});
    try {
      if (!await ask('下载离线副本','在此设备保存收纳、图片和录音，供断网时查看和编辑。','下载') || !live()) return;
      this.setData({offlineAction:'正在下载…',offlineResult:''});
      const result=await downloadOfflineLibrary(revision,live,({records})=>this.setData({offlineAction:`已下载 ${records} 条`}));
      if (live()) this.setData({offlineReady:true,offlineResult:result.missingFiles
        ? `${result.records} 条可离线查看，${result.missingFiles} 个附件未下载` : `${result.records} 条可离线查看`});
    } catch(error) { if (live()) showError(error); }
    finally { this.setData({offlineReady:Boolean(offlineLibrary()),offlineAction:'',working:false}); }
  },
  async clearOffline() {
    const scope=offlineScope(), revision=sessionView().revision;
    if (!scope || this.data.working || !await ask('清除离线副本','只清除此设备下载的浏览副本，云端记录和待同步修改不受影响。','清除')
        || !view.visible(this) || sessionView().revision!==revision || this.data.working) return;
    const cleared=clearOfflineLibrary(scope);
    this.setData({offlineReady:Boolean(offlineLibrary()),offlineResult:''});
    notify(cleared?'已清除离线副本':'部分副本未清除，请重试');
  },
  async deleteAccount() {
    const { profile, revision } = sessionView(), scope = offlineScope();
    if (!profile || !scope || this.data.working) return;
    this.setData({ working: true });
    try {
      const confirm = await ask('注销账号', '全部收纳、标签、附件及本机离线副本和待同步记录将被删除，未发送提醒会取消，所有设备将退出。注销不可撤销。', '确认注销');
      if (!confirm || !view.visible(this) || sessionView().revision !== revision) return;
      await deleteOwnAccount(revision);
      const outboxCleared = clearAccountOutbox(scope);
      const copiesCleared = clearOfflineLibrary(scope);
      const cleared = outboxCleared && copiesCleared;
      if (view.visible(this)) notify(cleared ? '账号已注销' : '已注销，本机文件未清完');
    } catch (error) {
      if (!view.visible(this)) return;
      if (error instanceof ApiError && (error.kind === 'network' || error.kind === 'protocol')) notify('未能确认注销结果，请联网核对');
      else showError(error);
    } finally { this.setData({ working: false }); }
  },
});
