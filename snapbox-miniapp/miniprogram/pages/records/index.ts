import { ApiError } from '../../api/http';
import { listRecords, listTags } from '../../api/records';
import type { RecordFilter } from '../../api/records';
import { STATUS, TYPES } from '../../model/record';
import type { Tag } from '../../model/record';
import { presentSummary } from '../../model/presentation';
import type { Summary } from '../../model/presentation';
import { ask, copyText, notify, showError } from '../../platform/actions';
import { detail, editor, goLogin } from '../../platform/routes';
import { openImage } from '../../state/media-draft';
import { discardPending, isKnownOffline, observeOutbox, outboxBusy, pendingItems, syncOutbox } from '../../state/outbox';
import type { PendingItem } from '../../state/outbox';
import { PageView } from '../../state/page-view';
import type { RecoveryState } from '../../state/session';
import { offlineScope, restoreSession, sessionView } from '../../state/session';

const SIZE = 20;
const view = new PageView();
const cursors = new WeakMap<object, string>();
const revisions = new WeakMap<object, number>();
const tagLoads = new WeakMap<object, object>();
const outboxWatches = new WeakMap<object, () => void>();
type FilterKind = 'type' | 'status' | 'tag';
type FilterOption = Tag & { icon?: string };
const allTypes: FilterOption = { id: 'all', name: '全部类型', icon: 'inbox' };
const openStatuses: FilterOption = { id: 'open', name: '未归档', icon: 'inbox' };
const allTags: FilterOption = { id: 'all', name: '全部标签' };
const defaultSelection = { type: allTypes, status: openStatuses, tag: allTags, favorite: false };
const statusIcons = ['clock', 'check', 'inbox'];
const typeOptions = [allTypes, ...TYPES.map(({ label, icon }, id) => ({ id: String(id), name: label, icon }))];
const statusOptions = [openStatuses, ...STATUS.map((name, id) => ({ id: String(id), name, icon: statusIcons[id] }))];
const initial = {
  ...defaultSelection, authenticated: false, recovery: 'idle' as RecoveryState, items: [] as Summary[],
  loading: false, error: '', keyword: '', current: {} as RecordFilter, hasFilters: false,
  typeOptions, statusOptions, tags: [] as Tag[], tagChoices: [allTags] as Tag[], tagQuery: '', tagsLoading: false, tagsError: false,
  panelKind: 'type' as FilterKind, panelOpen: false,
  pending: [] as Pick<PendingItem,'key'|'title'|'problem'>[], pendingOpen: null as PendingItem|null, syncing: false, offline: false, canSync: false, canCapture: false,
};

function matchingTags(tags: Tag[], input: string): Tag[] {
  const query = input.trim().toLowerCase();
  return [allTags, ...tags.filter(({ name }) => name.toLowerCase().includes(query))];
}

Page({
  data: initial,
  onShow() {
    view.show(this, ({ profile, revision, recovery }, visible) => {
      cursors.delete(this);
      tagLoads.delete(this);
      const changed = revisions.get(this) !== revision;
      revisions.set(this, revision);
      this.setData({ ...(changed ? initial : { items: [], loading: false, error: '', tagsLoading: false }), authenticated: Boolean(profile), recovery });
      if (visible) this.refreshPending();
      if (visible && profile) {
        void this.loadPage();
        void this.refreshTags();
      }
    });
    outboxWatches.get(this)?.();
    outboxWatches.set(this, observeOutbox((synced) => {
      if (!view.visible(this)) return;
      this.refreshPending();
      if (synced) void this.loadPage();
    }));
  },
  onHide() {
    view.hide(this);
    cursors.delete(this);
    tagLoads.delete(this);
    this.setData({ items: [], loading: false, error: '', panelOpen: false, tagsLoading: false, pending: [], pendingOpen: null });
  },
  onUnload() {
    view.unload(this); cursors.delete(this); revisions.delete(this); tagLoads.delete(this);
    outboxWatches.get(this)?.(); outboxWatches.delete(this);
  },
  refreshPending() {
    const rows = pendingItems();
    const pendingOpen = rows.find(item => item.key === this.data.pendingOpen?.key) ?? null;
    this.setData({ pending: rows.map(({key,title,problem}) => ({key,title,problem})), pendingOpen,
      syncing: outboxBusy(), offline: isKnownOffline(), canSync: rows.some(row => !row.problem), canCapture: Boolean(offlineScope()) });
  },
  togglePending(event: MiniEvent) {
    const key = event.currentTarget.dataset.key;
    this.setData({pendingOpen: key === this.data.pendingOpen?.key ? null : pendingItems().find(item => item.key === key) ?? null});
  },
  async syncPending() {
    if (outboxBusy() || !this.data.pending.some(item => !item.problem)) return;
    if (isKnownOffline()) { notify('联网后会自动同步'); return; }
    const owner = offlineScope()?.userId;
    const live = () => view.visible(this) && offlineScope()?.userId === owner;
    try {
      if (!await restoreSession()) { if (live()) notify('连接后重试同步'); return; }
      if (!live()) return;
      const synced = await syncOutbox();
      if (live()) notify(synced ? `已同步 ${synced} 条` : '未同步，请检查网络或记录状态', synced > 0);
    } catch (error) { if (live()) showError(error); }
  },
  async openPendingMedia(event: MiniEvent<{id:string}>) {
    const row = this.data.pendingOpen, revision = sessionView().revision;
    const file = row?.files.find(item => item.id === event.detail.id);
    if (!row || !file || file.kind !== 'image') return;
    const live = () => view.visible(this) && sessionView().revision === revision && this.data.pendingOpen?.key === row.key;
    try { await openImage(file, live); } catch (error) { if (live()) showError(error); }
  },
  copyPending() {
    const row = this.data.pendingOpen;
    const text = row && [row.content, row.note].filter(Boolean).join('\n\n');
    if (text) copyText(text);
  },
  async discardPendingItem() {
    const row = this.data.pendingOpen, revision = sessionView().revision;
    if (!row || outboxBusy() || !await ask('移除本机记录', '只移除本机副本，不会删除已同步的记录。', '移除')) return;
    if (!view.visible(this) || sessionView().revision !== revision || this.data.pendingOpen?.key !== row.key) return;
    try { discardPending(row.key); }
    catch (error) { showError(error); }
  },
  async onPullDownRefresh() {
    try { this.refreshPending(); await Promise.all([this.loadPage(), this.refreshTags()]); }
    finally { wx.stopPullDownRefresh(); }
  },
  onReachBottom() {
    const cursor = cursors.get(this);
    if (cursor && !this.data.loading && !this.data.error && !this.data.panelOpen) return this.loadPage(cursor);
  },
  retry() { return this.loadPage(cursors.get(this)); },
  async loadPage(cursor?: string) {
    const account = sessionView();
    if (!account.profile || !view.visible(this)) return;
    const isLatest = view.latest(this);
    if (!cursor) cursors.delete(this);
    this.setData({ loading: true, error: '' });
    try {
      const page = await listRecords(account.revision, SIZE, cursor, this.data.current);
      if (!isLatest()) return;
      if (page.nextCursor) cursors.set(this, page.nextCursor);
      else cursors.delete(this);
      const items = cursor ? this.data.items.slice() : [];
      const seen = new Set(items.map(({ id }) => id));
      // 下拉刷新、边界变更或重复返回时，不在列表中追加同一个 ID。
      for (const row of page.items) {
        if (!seen.has(row.id)) { seen.add(row.id); items.push(presentSummary(row)); }
      }
      this.setData({ items });
    } catch (error) {
      if (!isLatest()) return;
      if (error instanceof ApiError && error.code === 40002) cursors.delete(this);
      this.setData({ error: error instanceof Error ? error.message : '列表暂不可用' });
    } finally { if (isLatest()) this.setData({ loading: false }); }
  },
  async refreshTags() {
    const { profile, revision } = sessionView();
    if (!profile || !view.visible(this)) return;
    const ticket = {};
    tagLoads.set(this, ticket);
    const live = () => tagLoads.get(this) === ticket && view.visible(this) && sessionView().revision === revision;
    this.setData({ tagsLoading: true, tagsError: false });
    try {
      const tags = await listTags(revision);
      if (!live()) return;
      // 标签改名或调整顺序不改筛选对象，删除选中标签才退回「全部标签」。
      const previous = this.data.tag.id;
      const tag = tags.find(({ id }) => id === previous) || allTags;
      this.setData({ tags, tag, tagChoices: matchingTags(tags, this.data.tagQuery) });
      if (tag.id !== previous) this.applyFilters();
    } catch {
      if (live()) this.setData({ tagsError: true });
    } finally {
      if (live()) {
        tagLoads.delete(this);
        this.setData({ tagsLoading: false });
      }
    }
  },
  openFilter(event: MiniEvent) {
    const kind = event.currentTarget.dataset.kind;
    if (kind !== 'type' && kind !== 'status' && kind !== 'tag' || !this.data.authenticated) return;
    this.setData({ panelKind: kind, panelOpen: true, tagQuery: '', tagChoices: matchingTags(this.data.tags, '') });
    if (kind === 'tag' && this.data.tagsError && !this.data.tagsLoading) void this.refreshTags();
  },
  closeFilter() { if (this.data.panelOpen) this.setData({ panelOpen: false }); },
  searchTags(event: MiniInput) {
    const tagQuery = event.detail.value;
    this.setData({ tagQuery, tagChoices: matchingTags(this.data.tags, tagQuery) });
  },
  chooseFilter(event: MiniEvent) {
    if (!this.data.panelOpen || !this.data.authenticated) return;
    const id = String(event.currentTarget.dataset.id ?? '');
    const kind = this.data.panelKind;
    const options = kind === 'type' ? typeOptions : kind === 'status' ? statusOptions : this.data.tagChoices;
    const choice = options.find((option) => option.id === id);
    if (!choice) return;
    const changed = this.data[kind].id !== id;
    this.setData({ [kind]: choice, panelOpen: false });
    if (changed) this.applyFilters();
  },
  inputSearch(event: MiniInput) { this.setData({ keyword: event.detail.value }); },
  find() { this.applyFilters(); },
  toggleFavorite() { this.setData({ favorite: !this.data.favorite }); this.applyFilters(); },
  clearSearch() { this.setData({ keyword: '' }); this.applyFilters(); },
  resetFilters() { this.setData({ ...defaultSelection, keyword: '' }); this.applyFilters(); },
  applyFilters() {
    const { type, status, tag, favorite, keyword } = this.data;
    const current: RecordFilter = {
      keyword: keyword.trim() || undefined, contentType: type.id === allTypes.id ? undefined : Number(type.id),
      status: status.id === openStatuses.id ? undefined : Number(status.id), tagId: tag.id === allTags.id ? undefined : tag.id,
      favorite: favorite || undefined,
    };
    this.setData({ current, hasFilters: Object.values(current).some(value => value !== undefined), items: [] });
    void this.loadPage();
  },
  open(event: MiniEvent<{ id: string }>) { if (sessionView().profile) detail(event.detail.id); },
  create() { if (offlineScope()) editor(); },
  capture() { wx.switchTab({ url: '/pages/index/index' }); },
  login() { goLogin(); },
});
