import { ApiError } from '../../api/http';
import { batchRecords, listRecords, listTags } from '../../api/records';
import type { BatchAction, RecordFilter, RecordSummary } from '../../api/records';
import { dateBounds, shiftDay, wallClock } from '../../model/calendar';
import { defaultFilters, emptyResults, extendResults, filterChips, filterTabs, inboxQuery, matchingTags, sameFilters, statusOptions, typeOptions } from '../../model/inbox';
import type { FilterChip, FilterTab, InboxFilters } from '../../model/inbox';
import type { Tag } from '../../model/record';
import { ask, copyText, notify, showError } from '../../platform/actions';
import { detail, editor, goLogin } from '../../platform/routes';
import { openImage } from '../../state/media-draft';
import { cachedDetail, forgetDetail, isReadingUnavailable, offlineLibrary, rememberDetail, searchOfflineLibrary } from '../../state/offline-cache';
import { discardPending, isKnownOffline, observeOutbox, outboxBusy, pendingItems, syncOutbox } from '../../state/outbox';
import type { PendingItem } from '../../state/outbox';
import { PageView } from '../../state/page-view';
import type { RecoveryState } from '../../state/session';
import { offlineScope, restoreSession, sessionView } from '../../state/session';

const SIZE = 20, MAX_BATCH = 50;
const idleBatch = { selecting: false, selected: {} as Record<string,number>, selectedCount: 0, batching: false };
const view = new PageView();
const cursors = new WeakMap<object, string>();
const localPages = new WeakMap<object, { rows: RecordSummary[]; offset: number; zone: string; gallery: boolean }>();
const revisions = new WeakMap<object, number>();
const tagLoads = new WeakMap<object, object>();
const outboxWatches = new WeakMap<object, () => void>();
const initial = {
  ...emptyResults, ...idleBatch, authenticated: false, recovery: 'idle' as RecoveryState, loading: false, error: '', offlineCopy: false,
  applied: defaultFilters, draft: defaultFilters, chips: [] as FilterChip[], searchText: '', keyword: '',
  filterTabs, typeOptions, statusOptions, tags: [] as Tag[], tagChoices: matchingTags([]), tagQuery: '', tagsLoading: false, tagsError: false,
  panelKind: 'type' as FilterTab, panelOpen: false, dateToday: '', weekStart: '',
  pending: [] as Pick<PendingItem,'key'|'title'|'problem'|'action'>[], pendingOpen: null as PendingItem|null, syncing: false, offline: false, canSync: false, canCapture: false,
};

Page({
  data: initial,
  onShow() {
    view.show(this, ({ profile, revision, recovery }, visible) => {
      cursors.delete(this);
      localPages.delete(this);
      tagLoads.delete(this);
      const changed = revisions.get(this) !== revision;
      revisions.set(this, revision);
      const library = offlineLibrary();
      this.setData({ ...(changed ? initial : { ...emptyResults, loading: false, error: '', tagsLoading: false, offlineCopy: false }),
        authenticated: Boolean(profile || library), recovery });
      if (visible) this.refreshPending();
      if (visible && (profile || library)) {
        void this.loadPage();
        void this.refreshTags();
      }
    });
    outboxWatches.get(this)?.();
    outboxWatches.set(this, observeOutbox((synced) => {
      if (!view.visible(this)) return;
      const wasOffline = this.data.offline;
      this.refreshPending();
      if (synced || wasOffline !== this.data.offline) {
        void this.loadPage();
        if (!this.data.offline) void this.refreshTags();
      }
    }));
  },
  onHide() {
    view.hide(this);
    cursors.delete(this);
    tagLoads.delete(this);
    localPages.delete(this);
    this.closeFilter();
    this.setData({ ...emptyResults, ...idleBatch, loading: false, error: '', tagsLoading: false, pending: [], pendingOpen: null });
  },
  onUnload() {
    view.unload(this); cursors.delete(this); localPages.delete(this); revisions.delete(this); tagLoads.delete(this);
    outboxWatches.get(this)?.(); outboxWatches.delete(this);
  },
  refreshPending() {
    const rows = pendingItems();
    const pendingOpen = rows.find(item => item.key === this.data.pendingOpen?.key) ?? null;
    this.setData({ pending: rows.map(({key,title,problem,action}) => ({key,title,problem,action})), pendingOpen,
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
    try { discardPending(row.key); if (row.recordId) void this.loadPage(); }
    catch (error) { showError(error); }
  },
  openPendingRecord() {
    const id = this.data.pendingOpen?.recordId;
    if (id) detail(id);
  },
  async onPullDownRefresh() {
    try { this.refreshPending(); await Promise.all([this.loadPage(), this.refreshTags()]); }
    finally { wx.stopPullDownRefresh(); }
  },
  onReachBottom() {
    if (this.data.loading || this.data.error || this.data.panelOpen || this.data.batching) return;
    if (this.data.offlineCopy) { this.appendOffline(); return; }
    const cursor = cursors.get(this);
    if (cursor) return this.loadPage(cursor);
  },
  retry() { return this.loadPage(cursors.get(this)); },
  async loadPage(cursor?: string) {
    const { profile, revision } = sessionView();
    const scope = offlineScope(), library = offlineLibrary(scope);
    if ((!profile && !library) || !view.visible(this) || this.data.batching) return;
    const zone = profile?.zoneId ?? library!.zone;
    const isLatest = view.latest(this);
    if (!cursor) { cursors.delete(this); localPages.delete(this); this.setData(idleBatch); }
    const query = inboxQuery(this.data.applied, this.data.keyword, zone);
    if (!query) {
      this.setData({ loading: false, error: '当前时区无法筛选该日期，请调整日期或时区' });
      return;
    }
    if (!profile || isKnownOffline()) { this.showOffline(query,zone); return; }
    this.setData({ loading: true, error: '' });
    try {
      const page = await listRecords(revision, SIZE, cursor, query);
      if (!isLatest()) return;
      if (page.nextCursor) cursors.set(this, page.nextCursor);
      else cursors.delete(this);
      const rows=this.visibleRows(page.items);
      this.setData({ ...extendResults(cursor ? this.data : emptyResults, rows, zone, query.contentType === 6), offlineCopy:false });
    } catch (error) {
      if (!isLatest()) return;
      if (isReadingUnavailable(error) && library) { this.showOffline(query,zone); return; }
      if (error instanceof ApiError && error.code === 40002) cursors.delete(this);
      this.setData({ error: error instanceof Error ? error.message : '列表暂不可用' });
    } finally { if (isLatest()) this.setData({ loading: false }); }
  },
  visibleRows(rows: RecordSummary[]): RecordSummary[] {
    const hidden=new Set(pendingItems().filter(row=>row.action==='trash' && !row.problem).map(row=>row.recordId));
    return rows.filter(row=>!hidden.has(row.id));
  },
  showOffline(query: RecordFilter, zone: string) {
    cursors.delete(this);
    const library=offlineLibrary();
    this.setData(idleBatch);
    if (!library) {
      this.setData({...emptyResults,loading:false,offlineCopy:false,error:'没有离线副本，请联网后到设置下载'});
      return;
    }
    const rows=this.visibleRows(searchOfflineLibrary(query));
    localPages.set(this,{rows,offset:0,zone,gallery:query.contentType===6});
    this.setData({...emptyResults,loading:false,error:'',offlineCopy:true});
    this.appendOffline();
  },
  appendOffline() {
    const page=localPages.get(this);
    if (!page || page.offset>=page.rows.length) return;
    const rows=page.rows.slice(page.offset,page.offset+SIZE);
    page.offset+=rows.length;
    this.setData(extendResults(this.data,rows,page.zone,page.gallery));
  },
  async refreshTags() {
    const { profile, revision } = sessionView();
    if (!view.visible(this)) return;
    const cached = offlineLibrary();
    if (!profile || isKnownOffline()) {
      if (cached) this.setData({tags:cached.tags, tagChoices:matchingTags(cached.tags,this.data.tagQuery), chips:filterChips(this.data.applied,cached.tags), tagsError:false});
      return;
    }
    const ticket = {};
    tagLoads.set(this, ticket);
    const live = () => tagLoads.get(this) === ticket && view.visible(this) && sessionView().revision === revision;
    this.setData({ tagsLoading: true, tagsError: false });
    let reload = false;
    try {
      const tags = await listTags(revision);
      if (!live()) return;
      // 改名只更新显示；确认删除后才清掉对应的标签条件，其他条件不动。
      const keepTag = (filters: InboxFilters): InboxFilters => filters.tag === 'all' || tags.some(({ id }) => id === filters.tag)
        ? filters : { ...filters, tag: 'all' };
      const applied = keepTag(this.data.applied), draft = keepTag(this.data.draft);
      reload = applied !== this.data.applied;
      this.setData({ tags, applied, draft, chips: filterChips(applied, tags), tagChoices: matchingTags(tags, this.data.tagQuery), ...(reload ? emptyResults : {}) });
    } catch (error) {
      if (live() && cached && isReadingUnavailable(error)) {
        this.setData({tags:cached.tags,tagChoices:matchingTags(cached.tags,this.data.tagQuery),chips:filterChips(this.data.applied,cached.tags)});
      } else if (live()) this.setData({ tagsError: true });
    } finally {
      if (live()) {
        tagLoads.delete(this);
        this.setData({ tagsLoading: false });
      }
    }
    if (reload) await this.loadPage();
  },
  openFilter() {
    const zone=sessionView().profile?.zoneId ?? offlineLibrary()?.zone;
    if (!zone || this.data.panelOpen || !view.visible(this)) return;
    const dateToday = wallClock(new Date(), zone)?.day ?? '';
    this.setData({ panelOpen: true, panelKind: 'type', draft: { ...this.data.applied }, dateToday, weekStart: shiftDay(dateToday, -6),
      tagQuery: '', tagChoices: matchingTags(this.data.tags) });
  },
  switchFilter(event: MiniEvent) {
    const kind = filterTabs.find(tab => tab.id === event.currentTarget.dataset.kind)?.id;
    if (!this.data.panelOpen || !kind) return;
    this.setData({ panelKind: kind });
    if (kind === 'tag' && this.data.tagsError && !this.data.tagsLoading) void this.refreshTags();
  },
  closeFilter() {
    if (this.data.panelOpen) this.setData({ panelOpen: false, draft: { ...this.data.applied } });
  },
  patchDraft(patch: Partial<InboxFilters>) {
    if (this.data.panelOpen) this.setData({ draft: { ...this.data.draft, ...patch } });
  },
  searchTags(event: MiniInput) {
    if (!this.data.panelOpen || this.data.panelKind !== 'tag') return;
    const tagQuery = event.detail.value;
    this.setData({ tagQuery, tagChoices: matchingTags(this.data.tags, tagQuery) });
  },
  chooseFilter(event: MiniEvent) {
    const kind = this.data.panelKind;
    if (kind === 'date' || !this.data.panelOpen) return;
    const id = String(event.currentTarget.dataset.id ?? '');
    const options = kind === 'type' ? typeOptions : kind === 'status' ? statusOptions : this.data.tagChoices;
    if (options.some(option => option.id === id)) this.patchDraft({ [kind]: id });
  },
  toggleDraftFavorite() { this.patchDraft({ favorite: !this.data.draft.favorite }); },
  setDraftDate(event: MiniInput) {
    const field = event.currentTarget.dataset.field;
    if (this.data.panelKind === 'date' && this.data.dateToday && (field === 'dateStart' || field === 'dateEnd')) {
      this.patchDraft({ [field]: event.detail.value });
    }
  },
  clearDraftDate(event: MiniEvent) {
    const field = event.currentTarget.dataset.field;
    if (this.data.panelKind === 'date' && (field === 'dateStart' || field === 'dateEnd')) this.patchDraft({ [field]: '' });
  },
  setDatePreset(event: MiniEvent) {
    if (this.data.panelKind !== 'date') return;
    const { preset } = event.currentTarget.dataset;
    const { dateToday, weekStart } = this.data;
    if (preset === 'any') this.patchDraft({ dateStart: '', dateEnd: '' });
    else if (dateToday && (preset === 'today' || preset === 'week')) {
      this.patchDraft({ dateStart: preset === 'today' ? dateToday : weekStart, dateEnd: dateToday });
    }
  },
  resetDraft() {
    if (this.data.panelOpen) this.setData({ draft: { ...defaultFilters }, tagQuery: '', tagChoices: matchingTags(this.data.tags) });
  },
  applyFilters() {
    const zone=sessionView().profile?.zoneId ?? offlineLibrary()?.zone;
    if (!zone || !this.data.panelOpen) return;
    const draft = this.data.draft;
    const { dateStart: start, dateEnd: end } = draft;
    if (start && end && start > end) { notify('结束日期不能早于开始日期'); return; }
    if (!dateBounds(start, end, zone)) { notify('请选择有效日期'); return; }
    this.setData({ panelOpen: false });
    return this.commitSelection(draft);
  },
  removeFilter(event: MiniEvent) {
    const kind = event.currentTarget.dataset.kind;
    const { applied } = this.data;
    if (kind === 'date') return this.commitSelection({ ...applied, dateStart: '', dateEnd: '' });
    if (kind === 'type' || kind === 'status' || kind === 'tag' || kind === 'favorite') {
      return this.commitSelection({ ...applied, [kind]: defaultFilters[kind] });
    }
  },
  inputSearch(event: MiniInput) { this.setData({ searchText: event.detail.value }); },
  find() { return this.commitSelection(this.data.applied, this.data.searchText.trim()); },
  clearSearch() { this.setData({ searchText: '' }); return this.commitSelection(this.data.applied, ''); },
  resetFilters() { return this.commitSelection({ ...defaultFilters }); },
  commitSelection(applied: InboxFilters, search?: string) {
    if (this.data.batching) return;
    const keyword = search ?? this.data.keyword;
    if (keyword === this.data.keyword && sameFilters(applied, this.data.applied)) return;
    // 只用已提交的搜索词；筛选提交与分页边界一起更新。
    this.setData({ ...emptyResults, applied, keyword, chips: filterChips(applied, this.data.tags) });
    return this.loadPage();
  },
  batchRows() { return [...this.data.photos,...this.data.groups.flatMap(group=>group.items)]; },
  toggleBatch() {
    if (this.data.batching) return;
    if (this.data.selecting) { this.setData(idleBatch); return; }
    if (!sessionView().profile || this.data.offlineCopy || isKnownOffline() || this.data.loading || !this.batchRows().length) return;
    this.closeFilter();
    this.setData({...idleBatch,selecting:true});
  },
  selectLoaded() {
    if (!this.data.selecting || this.data.batching || this.data.loading) return;
    const pending=new Set(pendingItems().map(item=>item.recordId));
    const rows=this.batchRows().filter(row=>!pending.has(row.id));
    const limit=rows.slice(0,MAX_BATCH);
    if (limit.length && limit.every(row=>this.data.selected[row.id])) {
      this.setData({selected:{},selectedCount:0}); return;
    }
    if (rows.length>MAX_BATCH) notify('每次最多选 50 条，已选前 50 条');
    this.setData({selected:Object.fromEntries(limit.map(({id,version})=>[id,version])),selectedCount:limit.length});
  },
  open(event: MiniEvent<{ id: string }>) {
    const {id}=event.detail;
    if (!this.data.selecting) { if (sessionView().profile || offlineLibrary()) detail(id); return; }
    if (this.data.batching) return;
    const row=this.batchRows().find(item=>item.id===id);
    if (!row || pendingItems().some(item=>item.recordId===id)) { notify('请先处理这条记录的待同步修改'); return; }
    const selected={...this.data.selected};
    if (selected[id]) delete selected[id];
    else {
      if (this.data.selectedCount>=MAX_BATCH) { notify('每次最多选 50 条'); return; }
      selected[id]=row.version;
    }
    this.setData({selected,selectedCount:Object.keys(selected).length});
  },
  async runBatch(event: MiniEvent) {
    const action=event.currentTarget.dataset.action;
    if ((action!=='trash' && action!=='archive') || !this.data.selecting || !this.data.selectedCount || this.data.batching) return;
    const {profile,revision}=sessionView(), scope=offlineScope();
    if (!profile || this.data.offlineCopy || isKnownOffline()) { notify('批量操作需要联网'); return; }
    const records=Object.entries(this.data.selected).map(([id,version])=>({id,version}));
    const live=()=>view.visible(this) && sessionView().revision===revision;
    const archive=action==='archive', name=archive?'归档':'移入回收站';
    this.setData({batching:true});
    let refresh=false;
    try {
      if (!await ask('批量'+name,`将所选 ${records.length} 条记录${name}？`,name) || !live() || !this.data.selecting) return;
      if (pendingItems().some(item=>records.some(row=>row.id===item.recordId))) throw new Error('选中的记录有待同步修改，请先处理');
      const updated=await batchRecords(revision,action as BatchAction,records);
      refresh=true;
      if (sessionView().revision===revision && scope) for (const {id,version} of records) {
        if (!archive) { forgetDetail(scope,id); continue; }
        const copy=cachedDetail(id,scope);
        if (copy && copy.version===version && copy.status!==2) rememberDetail(revision,{...copy,status:2,version:version+1,
          remindAt:undefined,reminderRepeat:undefined,reminderZone:undefined,reminderFirstAt:undefined,lastRemindedAt:undefined});
        else if (copy && copy.version<version) forgetDetail(scope,id);
      }
      if (live()) notify(updated?`已${name} ${updated} 条`:'所选记录已归档',true);
    } catch (error) {
      if (live()) {
        if (error instanceof ApiError && (error.status===404 || error.code===40901)) {
          refresh=true;notify('记录已变化，未执行批量操作，请重新选择');
        } else if (error instanceof ApiError && (error.kind==='network' || error.kind==='protocol' || error.status>=500)) {
          refresh=true;notify('未能确认结果，刷新后请核对记录');
        } else showError(error);
      }
    } finally {
      if (live()) {
        this.setData(refresh?idleBatch:{batching:false});
        if (refresh) await this.loadPage();
      }
    }
  },
  create() { if (offlineScope()) editor(); },
  capture() { wx.switchTab({ url: '/pages/index/index' }); },
  login() { return goLogin(this); },
});
