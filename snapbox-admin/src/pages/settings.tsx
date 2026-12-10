import { useEffect, useId, useState, type ReactNode } from 'react';
import { Alert, App, Button, ConfigProvider, Form, Input, InputNumber, Modal, Switch, Tabs } from 'antd';
import { ApiError, request, statusText } from '../api';
import { Icon, type IconName } from '../icons';
import { changes, labelValue, settingsLabels, time, type Revision, type Settings, type SettingsView, type Verification } from '../model';
import { Result, useQuery } from '../query';
import { defaultPageSize, ListTable, Pager, RefreshButton, StatusPill, TableTime, type ListColumn } from '../ui';
import './settings.css';

type Draft = Settings & { appId: string; appSecret: string };
type Command =
  | { kind: 'publish'; draft: Draft }
  | { kind: 'verify'; draft: Draft }
  | { kind: 'rollback'; revision: Revision };
const settingKeys = Object.keys(settingsLabels) as (keyof Settings)[];
const title: Record<Command['kind'], string> = { publish: '发布运行配置', verify: '检查微信配置', rollback: '回退运行配置' };
const credentialLabel = { MISSING: '未配置', CONFIGURED: '已配置', ERROR: '无法解密' };
const fieldTabs = {
  loginEnabled: 'access', registrationEnabled: 'access', miniappSessionDays: 'access', adminSessionHours: 'access',
  appId: 'wechat', appSecret: 'wechat', remindersEnabled: 'wechat', reminderTemplateId: 'wechat',
  uploadsEnabled: 'media', imageMiB: 'media', voiceMiB: 'media', ocrEnabled: 'media', voiceEnabled: 'media',
  slowMs: 'diagnostics',
} as const satisfies Record<keyof Draft, string>;
type SettingsTab = (typeof fieldTabs)[keyof Draft] | 'history';
const targets: Record<string, string> = { formal: '正式版', trial: '体验版', developer: '开发版' };

function onlySettings(draft: Draft): Settings {
  return Object.fromEntries(settingKeys.map(key => [key, draft[key]])) as Settings;
}

export function SettingsPage({ owner }: { owner: boolean }) {
  const { message } = App.useApp();
  const query = useQuery<SettingsView>('/settings');
  const history = useQuery<Revision[]>('/settings/history');
  const [applied, setApplied] = useState<SettingsView>();
  const [activeTab, setActiveTab] = useState<SettingsTab>('access');
  function reload() {
    setApplied(undefined); query.reload(); history.reload();
  }
  return <Result query={query}>{original => {
    const current = applied ?? original;
    return <Editor key={`${current.version}:${query.epoch}`} view={current} owner={owner} history={history} onReload={reload}
      activeTab={activeTab} onTabChange={setActiveTab}
      onApplied={(result, kind) => {
        setApplied(result); history.reload();
        void message.success({ key: 'runtime-config', content: kind === 'rollback'
          ? `回退成功，v${result.version} 已生效` : `配置 v${result.version} 已生效` });
      }} />;
  }}</Result>;
}

function Editor({ view, owner, history, activeTab, onTabChange, onReload, onApplied }: {
  view: SettingsView; owner: boolean; history: ReturnType<typeof useQuery<Revision[]>>;
  activeTab: SettingsTab; onTabChange: (tab: SettingsTab) => void;
  onReload: () => void; onApplied: (view: SettingsView, kind: 'publish' | 'rollback') => void;
}) {
  const [form] = Form.useForm<Draft>();
  const initial: Draft = { ...view.settings, appId: view.appId, appSecret: '' };
  const [draft, setDraft] = useState<Draft>(initial);
  const [command, setCommand] = useState<Command>();
  const [password, setPassword] = useState('');
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState('');
  const [stale, setStale] = useState(false);
  const [verified, setVerified] = useState<Verification>();
  const [confirmReload, setConfirmReload] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<{ field: keyof Draft }>();
  const diff = changes(view.settings, draft);
  const dirtyCount = diff.length + Number(!!draft.appSecret) + Number(draft.appId !== view.appId);
  const dirty = dirtyCount > 0;
  const showFooter = owner && (activeTab !== 'history' || dirty);
  const writable = owner && view.storeReady && !stale;
  const canPublish = writable && (dirty || view.version === '0') && !sending;
  const canVerify = writable && !sending;
  const displayDiff = command ? changes(view.settings, command.kind === 'rollback' ? command.revision.settings : command.draft) : [];

  useEffect(() => {
    if (!pendingFocus || fieldTabs[pendingFocus.field] !== activeTab) return;
    const frame = window.requestAnimationFrame(() => {
      form.scrollToField(pendingFocus.field, { focus: true, block: 'center' });
      setPendingFocus(undefined);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, form, pendingFocus]);

  function resetDraft() {
    form.resetFields(); setDraft(initial); setVerified(undefined);
  }
  function open(next: Command) {
    setPassword(''); setFailure(''); setCommand(next);
  }
  function close() {
    if (sending) return;
    setCommand(undefined); setPassword(''); setFailure('');
  }
  async function inspect() {
    try {
      const values = await form.validateFields(['appId', 'appSecret', 'reminderTemplateId']);
      open({ kind: 'verify', draft: { ...draft, ...values } });
    } catch { /* 表单字段下方显示错误。 */ }
  }
  async function execute() {
    if (!command || !password || sending || stale) return;
    const proof = password;
    setPassword(''); setSending(true); setFailure('');
    try {
      if (command.kind === 'verify') {
        const value = await request<Verification>('/settings/wechat/verify', { body: {
          appId: command.draft.appId || undefined, appSecret: command.draft.appSecret || undefined,
          templateId: command.draft.reminderTemplateId || undefined, password: proof,
        } });
        setVerified(value); setCommand(undefined);
      } else {
        const result = command.kind === 'rollback'
          ? await request<SettingsView>('/settings/rollback', { body: { expectedVersion: view.version, version: command.revision.version, password: proof } })
          : await request<SettingsView>('/settings/publish', { body: { expectedVersion: view.version, settings: onlySettings(command.draft),
            appId: command.draft.appId || undefined, appSecret: command.draft.appSecret || undefined, password: proof } });
        resetDraft(); setCommand(undefined); onApplied(result, command.kind);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 40920) setStale(true);
      setFailure(statusText(e));
    } finally { setSending(false); }
  }

  return <>
    <section className="block settings-sheet" aria-label="运行配置">
      <header className="config-state">
        <div className="config-state-text">
          <span className="config-state-icon"><Icon name={view.source === 'DATABASE' ? 'database' : 'settings'} /></span>
          <strong>生效配置</strong>
          <StatusPill tone={view.readable ? 'positive' : 'warning'}>
            {view.readable ? (view.version === '0' ? '部署默认值' : `v${view.version}`) : '读取异常'}
          </StatusPill>
          {view.version !== '0' && <span className="settings-meta">{view.source === 'DATABASE' ? '数据库' : '部署配置'}</span>}
          {!owner && <StatusPill>只读</StatusPill>}
        </div>
        <RefreshButton label="重新加载配置" iconOnly disabled={sending} onClick={() => dirty ? setConfirmReload(true) : onReload()} />
      </header>
      <div className="settings-notices">
        {!view.storeReady && <Alert type="warning" showIcon message="运行配置库不可写，请核对运行配置表和数据库连接。" />}
        {!view.readable && <Alert type="error" showIcon message="无法读取当前配置。请先修复数据库或配置后重新加载。" />}
        {view.credential === 'ERROR' && <Alert type="error" showIcon message="已发布的微信凭据无法解密。请先核对部署主密钥，或重新录入同一 AppID 的有效密钥。" />}
        {stale && <Alert type="warning" showIcon message="配置有新版本。重新加载后再编辑，以免覆盖别人的修改。" />}
      </div>
      <Form<Draft> name="runtime" form={form} initialValues={initial} layout="vertical" requiredMark={false} disabled={!writable || sending}
        onValuesChange={(_, values) => { setDraft(values); setVerified(undefined); }}
        onFinish={values => { if (canPublish) open({ kind: 'publish', draft: values }); }}
        onFinishFailed={({ errorFields, outOfDate }) => {
          const name = errorFields[0]?.name[0];
          if (outOfDate || typeof name !== 'string' || !Object.hasOwn(fieldTabs, name)) return;
          const field = name as keyof Draft;
          onTabChange(fieldTabs[field]); setPendingFocus({ field });
        }}>
        {/* 提前挂载配置字段，让切换分区不丢草稿，提交时也能校验未打开的分区。 */}
        <Tabs className="settings-tabs" activeKey={activeTab} tabBarGutter={4}
          onChange={value => { setPendingFocus(undefined); onTabChange(value as SettingsTab); }} items={[
            { key: 'access', label: <TabLabel icon="users" compact="登录">登录与会话</TabLabel>, forceRender: true, children: <div className="settings-pane">
              <div className="settings-groups">
                <SettingsGroup title="小程序访问">
                  <Toggle name="loginEnabled" />
                  <Toggle name="registrationEnabled" />
                </SettingsGroup>
                <SettingsGroup title="登录有效期" meta={<span className="settings-meta">仅对新登录生效</span>}>
                  <NumberField name="miniappSessionDays" label="小程序" unit="天" min={1} max={30} />
                  <NumberField name="adminSessionHours" label="管理台" unit="小时" min={1} max={24} />
                </SettingsGroup>
              </div>
            </div> },
            { key: 'wechat', label: <TabLabel icon="bell" compact="微信">微信与通知</TabLabel>, forceRender: true, children: <div className="settings-pane">
              <div className="settings-groups">
                <SettingsGroup title="应用凭据" meta={<StatusPill tone={view.credential === 'CONFIGURED' ? 'positive' : 'warning'}>
                  密钥{credentialLabel[view.credential]}
                </StatusPill>}>
                  <div className="settings-controls">
                    <Form.Item name="appId" label="AppID" className="setting-field" rules={[{ pattern: /^wx[0-9a-fA-F]{16}$/, message: '请输入有效的微信小程序 AppID' }]}>
                      <Input readOnly={!!view.appId} disabled={!view.appId && (!writable || sending)} autoComplete="off" maxLength={18}
                        className={view.appId ? 'settings-bound-id' : undefined} suffix={view.appId ? <span className="settings-meta">已绑定</span> : undefined} />
                    </Form.Item>
                    {owner && <Form.Item name="appSecret" label="AppSecret" className="setting-field" rules={[{ pattern: /^[A-Za-z0-9]{32}$/, message: '密钥应为 32 位字母或数字' }]}>
                      <Input.Password autoComplete="new-password" maxLength={32} placeholder={view.credential === 'CONFIGURED' ? '留空不更换' : undefined} />
                    </Form.Item>}
                    {owner && !view.masterKeyReady && <p className="settings-warning">保存密钥前，请在服务器配置运行配置主密钥。</p>}
                  </div>
                </SettingsGroup>
                <SettingsGroup title="订阅消息" meta={<span className="settings-meta">投递：{targets[view.targetState] || view.targetState}</span>}>
                  <Toggle name="remindersEnabled" />
                  <div className="settings-controls">
                    <Form.Item name="reminderTemplateId" className="setting-field" label={settingsLabels.reminderTemplateId} dependencies={['remindersEnabled']}
                      rules={[{ pattern: /^[A-Za-z0-9_-]{0,128}$/, message: '模板 ID 格式不正确' }, ({ getFieldValue }) => ({
                        validator: (_, value?: string) => getFieldValue('remindersEnabled') && !value
                          ? Promise.reject(new Error('开启通知需填写模板 ID')) : Promise.resolve(),
                      })]}><Input maxLength={128} autoComplete="off" /></Form.Item>
                  </div>
                </SettingsGroup>
              </div>
              {(owner || verified || view.lastCheck) && <div className="settings-verification">
                {verified ? <Alert type={verified.passed ? 'success' : 'warning'} showIcon
                  message={verified.wxCode == null ? verified.message : `${verified.message}（微信 ${verified.wxCode}）`} />
                  : view.lastCheck && <div className="settings-check-info">
                    <span>上次检查（可能使用草稿）</span><time dateTime={view.lastCheck.checkedAt}>{time(view.lastCheck.checkedAt)}</time>
                    <span>{view.lastCheck.summary}</span>
                  </div>}
                {owner && <Button htmlType="button" disabled={!canVerify} icon={<Icon name="key" />} onClick={inspect}>检查微信</Button>}
              </div>}
            </div> },
            { key: 'media', label: <TabLabel icon="image" compact="附件">附件与识别</TabLabel>, forceRender: true, children: <div className="settings-pane">
              <div className="settings-groups">
                <SettingsGroup title="附件上传">
                  <Toggle name="uploadsEnabled" />
                  <NumberField name="imageMiB" label="图片上限" unit="MiB" min={1} max={10} />
                  <NumberField name="voiceMiB" label="录音上限" unit="MiB" min={1} max={2} />
                </SettingsGroup>
                <SettingsGroup title="文字识别">
                  <Toggle name="ocrEnabled" context={<EngineStatus ready={view.ocrReady} />} />
                  <Toggle name="voiceEnabled" context={<EngineStatus ready={view.voiceReady} />} />
                </SettingsGroup>
              </div>
            </div> },
            { key: 'diagnostics', label: <TabLabel icon="operations" compact="诊断">接口诊断</TabLabel>, forceRender: true, children: <div className="settings-pane">
              <div className="settings-groups settings-groups--single">
                <SettingsGroup title="慢请求日志" meta={<span className="settings-meta">0 表示记录全部耗时</span>}>
                  <NumberField name="slowMs" label="记录阈值" unit="ms" min={0} max={60000} />
                </SettingsGroup>
              </div>
            </div> },
            { key: 'history', label: <TabLabel icon="audit">版本历史</TabLabel>, children: <ConfigProvider componentDisabled={false}>
              <div className={`settings-history table-block${owner && dirty ? ' settings-history--draft' : ''}`}>
                <Result query={history}>{rows => <VersionHistory rows={rows} currentVersion={view.version}
                  rollbackDisabled={!writable || sending} onRollback={owner ? revision => open({ kind: 'rollback', revision }) : undefined} />}</Result>
              </div>
            </ConfigProvider> },
          ]} />
        {showFooter && <div className={`settings-footer${activeTab === 'history' ? ' settings-footer--history' : ''}`}>
          <div role="status"><StatusPill tone={dirty ? 'warning' : 'neutral'}>{dirty ? `${dirtyCount} 项未发布` : '无未发布修改'}</StatusPill></div>
          <div className="save-actions">
            <Button disabled={!dirty || sending || !writable} htmlType="button" onClick={resetDraft}>撤销草稿</Button>
            <Button type="primary" htmlType="submit" disabled={!canPublish}>{view.version === '0' && !dirty ? '初始化配置' : '预览并发布'}</Button>
          </div>
        </div>}
      </Form>
    </section>
    <Modal className="settings-dialog" width="min(540px, calc(100% - 24px))" centered title={command ? title[command.kind] : ''}
      open={!!command} onCancel={close} onOk={execute} confirmLoading={sending}
      okText={command?.kind === 'verify' ? '验证' : command?.kind === 'rollback' ? '确认回退' : '确认发布'} cancelText="取消"
      maskClosable={false} keyboard={!sending} closable={!sending} okButtonProps={{ disabled: !password || stale }}>
      {failure && <Alert type="error" showIcon message={failure} />}
      {command?.kind === 'verify' ? <p>不发送通知，不发布草稿。</p> : <>
        {command?.kind === 'rollback' && <p>按 v{command.revision.version} 的设置发布新版本；不会回退当前 AppSecret。{dirty && ' 发布后会丢弃当前草稿。'}</p>}
        <dl className="settings-diff">{displayDiff.map(item => <div key={item.key}
          className={item.key === 'reminderTemplateId' ? 'settings-diff-template' : undefined}>
          <dt>{item.label}</dt><dd className="settings-diff-value">
            <span>{labelValue(item.before)}</span><Icon name="chevron-right" /><b>{labelValue(item.after)}</b>
          </dd>
        </div>)}
          {command?.kind === 'publish' && command.draft.appSecret && <div><dt>AppSecret</dt><dd>写入新的密钥（不显示内容）</dd></div>}
          {command?.kind === 'publish' && command.draft.appId !== view.appId && <div><dt>AppID</dt><dd>首次绑定 {command.draft.appId}</dd></div>}
        </dl>
        {command?.kind === 'publish' && !dirty && <p>将当前部署值写入首个配置版本。</p>}
      </>}
      <label className="password-check">确认管理员密码<Input.Password value={password} onChange={event => setPassword(event.target.value)}
        onPressEnter={execute} disabled={sending} autoComplete="current-password" maxLength={72} /></label>
    </Modal>
    <Modal className="settings-dialog" width="min(480px, calc(100% - 24px))" centered title="重新加载配置？" open={confirmReload} okText="放弃草稿并加载" cancelText="保留草稿"
      onCancel={() => setConfirmReload(false)} onOk={() => { setConfirmReload(false); onReload(); }}>
      <p>当前修改尚未发布，重新加载会丢弃本页草稿。</p>
    </Modal>
  </>;
}

function TabLabel({ icon, children, compact }: { icon: IconName; children: string; compact?: string }) {
  return <span className="settings-tab-label"><Icon name={icon} />
    {compact ? <><span className="settings-tab-full">{children}</span><span className="settings-tab-short" aria-hidden="true">{compact}</span></> : children}
  </span>;
}

function SettingsGroup({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  const id = useId();
  return <section className="settings-group" aria-labelledby={id}>
    <header className="settings-group-head"><h2 id={id}>{title}</h2>{meta}</header>
    <div className="settings-group-body">{children}</div>
  </section>;
}

function EngineStatus({ ready }: { ready: boolean }) {
  return <StatusPill tone={ready ? 'positive' : 'warning'}>{ready ? '引擎就绪' : '引擎未就绪'}</StatusPill>;
}

function Toggle({ name, context }: { name: keyof Settings; context?: ReactNode }) {
  const hintId = `hint-${name}`;
  return <div className="setting-row">
    <div className="setting-label"><b>{settingsLabels[name]}</b>{context && <span id={hintId}>{context}</span>}</div>
    <Form.Item name={name} valuePropName="checked" noStyle>
      <Switch aria-label={settingsLabels[name]} aria-describedby={context ? hintId : undefined} />
    </Form.Item>
  </div>;
}

type NumberSetting = { [Key in keyof Settings]: Settings[Key] extends number ? Key : never }[keyof Settings];

function NumberField({ name, label, unit, min, max }: { name: NumberSetting; label: string; unit: string; min: number; max: number }) {
  return <Form.Item name={name} label={label} layout="horizontal" className="setting-field setting-number"
    rules={[{ required: true, type: 'integer', min, max, message: `请输入 ${min}–${max} 的整数` }]}>
    <InputNumber aria-label={settingsLabels[name]} min={min} max={max} precision={0} suffix={unit} />
  </Form.Item>;
}

function VersionHistory({ rows, currentVersion, rollbackDisabled, onRollback }: {
  rows: Revision[]; currentVersion: string; rollbackDisabled: boolean; onRollback?: (row: Revision) => void;
}) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(defaultPageSize);
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  const columns: ListColumn<Revision>[] = [
    { key: 'version', title: '版本', width: '16%', compactLabel: false, compactSpan: onRollback ? 2 : 3,
      render: row => <b className="table-primary numeric">v{row.version}</b> },
    { key: 'state', title: '状态', width: '18%', compactLabel: false, compactSpan: onRollback ? 2 : 3,
      render: row => row.version === currentVersion ? <StatusPill tone="positive">生效中</StatusPill> : <StatusPill>历史版本</StatusPill> },
    { key: 'operator', title: '发布人', render: row => <span className="table-ellipsis" title={row.operator}>{row.operator}</span> },
    { key: 'changedAt', title: '发布时间', width: '24%', render: row => <TableTime value={row.changedAt} /> },
  ];
  if (onRollback) columns.push({ key: 'action', title: '操作', width: 112, align: 'right', action: true, compactLabel: false, compactSpan: 2,
    render: row => row.version === currentVersion ? '—' : <Button size="small" type="link" htmlType="button" className="history-action"
      disabled={rollbackDisabled} onClick={() => onRollback(row)}>预览回退</Button> });
  return <>
    <ListTable label="配置版本" rows={rows.slice((current - 1) * size, current * size)} columns={columns} rowKey="version" empty="尚未发布配置" />
    {!!rows.length && <Pager total={rows.length} unit="个版本" page={current} size={size} onPage={setPage}
      onSize={value => { setSize(value); setPage(1); }} />}
  </>;
}
