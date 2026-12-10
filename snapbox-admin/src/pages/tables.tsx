import { useState } from 'react';
import { Alert, Avatar, Form, Input, Select } from 'antd';
import type { Dayjs } from 'dayjs';
import { Icon } from '../icons';
import { actions, number, userStates, type StatusTone } from '../labels';
import { bytes, type AuditRow, type Page, type UserRow } from '../model';
import { Result, search, useQuery } from '../query';
import {
  DateFilters, defaultPageSize, FilterActions, filterDateFormat, ListTable, Pager, RefreshButton, StatusPill, TableTime, type ListColumn,
} from '../ui';

const userTones: Partial<Record<string, StatusTone>> = { ACTIVE: 'positive', LOCKED: 'negative', PENDING_DELETION: 'warning' };
const userColumns: ListColumn<UserRow>[] = [
  { key: 'avatar', title: '头像', width: 64, align: 'center', compactSpan: 1, compactLabel: false, render: row => <UserAvatar row={row} /> },
  { key: 'nickname', title: '昵称', compactLabel: false, render: row => {
    const name = row.nickname?.trim() || '收纳用户';
    return <b className="table-primary table-ellipsis" title={name}>{name}</b>;
  } },
  { key: 'status', title: '账号状态', width: '12%', compactSpan: 2, compactLabel: false,
    render: row => <StatusPill tone={userTones[row.status]}>{userStates[row.status] ?? row.status}</StatusPill> },
  { key: 'createdAt', title: '注册时间', width: '18%', render: row => <TableTime value={row.createdAt} /> },
  { key: 'lastLoginAt', title: '最近登录', width: '18%', render: row => <TableTime value={row.lastLoginAt} /> },
  { key: 'records', title: '在库收纳', width: '11%', align: 'right', render: row => number(row.records) },
  { key: 'bytes', title: '附件体积', width: '12%', align: 'right', render: row => bytes(row.bytes) },
];

function UserAvatar({ row }: { row: UserRow }) {
  const [imageFailed, setImageFailed] = useState(false);
  return <Avatar className="user-avatar" size={28} icon={<Icon name="user" />} aria-hidden="true"
    src={row.hasAvatar && !imageFailed
      ? <img src={`/admin-api/v1/users/${encodeURIComponent(row.id)}/avatar`} alt="" loading="lazy" decoding="async"
        width={28} height={28} onError={() => setImageFailed(true)} />
      : undefined} />;
}

type UserFilter = { nickname?: string; status?: string; from?: string; to?: string };
type UserFilterFields = Omit<UserFilter, 'from' | 'to'> & { from?: Dayjs | null; to?: Dayjs | null };
const userStatusOptions = Object.entries(userStates).map(([value, label]) => ({ value, label }));

export function UsersPage({ owner }: { owner: boolean }) {
  const [form] = Form.useForm<UserFilterFields>();
  const [filter, setFilter] = useState<UserFilter>({});
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(defaultPageSize);
  const [invalid, setInvalid] = useState(false);
  const query = useQuery<Page<UserRow>>(search('/users', { ...filter, nickname: owner ? filter.nickname : undefined, page, size }));
  function apply(values: UserFilterFields) {
    // 后端按北京时间的自然日筛选，不转换成 UTC 时间戳。
    const from = values.from?.format(filterDateFormat), to = values.to?.format(filterDateFormat);
    if (from && to && from > to) { setInvalid(true); return; }
    setInvalid(false); setPage(1); setFilter({ nickname: values.nickname?.trim(), status: values.status, from, to });
  }
  return <section className="block table-block users-page" aria-label="用户列表">
    <Form<UserFilterFields> name="users-filter" form={form} onFinish={apply} className="filterbar">
      {owner && <Form.Item name="nickname" className="filter-keyword">
        <Input aria-label="搜索用户昵称" placeholder="搜索用户昵称" prefix={<Icon name="search" />} allowClear maxLength={100} />
      </Form.Item>}
      <Form.Item name="status" className="filter-select">
        <Select aria-label="账号状态" placeholder="账号状态" allowClear options={userStatusOptions} />
      </Form.Item>
      <DateFilters by="注册" />
      <FilterActions refreshLabel="刷新用户列表" onReload={query.reload} onReset={() => { form.resetFields(); apply({}); }} />
    </Form>
    {invalid && <Alert type="warning" showIcon message="截止日不能早于起始日" />}
    <Result query={query}>{data => <>
      <ListTable label="用户明细" rows={data.items} columns={userColumns} rowKey="id" empty="没有符合条件的用户" />
      <Pager total={data.total} unit="位用户" page={page} size={size} onPage={setPage} onSize={value => { setSize(value); setPage(1); }} />
    </>}</Result>
  </section>;
}

const auditActionOptions = Object.entries(actions).map(([value, label]) => ({ value, label }));
const auditColumns: ListColumn<AuditRow>[] = [
  { key: 'createdAt', title: '时间', width: '18%', render: row => <TableTime value={row.createdAt} /> },
  { key: 'operator', title: '操作者', width: '15%', render: row => <span className="table-ellipsis" title={row.operator ?? undefined}>{row.operator ?? '—'}</span> },
  { key: 'action', title: '操作', width: '16%', render: row => <b className="table-primary">{actions[row.action] ?? row.action}</b> },
  { key: 'outcome', title: '结果', width: '11%', render: row => {
    const succeeded = row.outcome === 'SUCCESS';
    return <StatusPill tone={succeeded ? 'positive' : 'negative'}>{succeeded ? '成功' : '失败'}</StatusPill>;
  } },
  { key: 'summary', title: '摘要', compactSpan: 4, render: row => row.summary || '—' },
  { key: 'version', title: '版本', width: '10%', align: 'right', compactSpan: 2, render: row => row.version ? `v${row.version}` : '—' },
];

export function AuditPage() {
  const [action, setAction] = useState<string>();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(defaultPageSize);
  const query = useQuery<Page<AuditRow>>(search('/audit', { action, page, size }));
  return <section className="block table-block audit-page" aria-label="审计记录">
    <div className="filterbar">
      <Select aria-label="操作类型" allowClear placeholder="全部操作" value={action}
        onChange={value => { setAction(value); setPage(1); }} options={auditActionOptions} className="filter-select filter-audit" />
      <div className="filter-refresh"><RefreshButton label="刷新审计" iconOnly onClick={query.reload} /></div>
    </div>
    <Result query={query}>{data => <>
      <ListTable label="审计明细" columns={auditColumns} rowKey="id" rows={data.items} empty="暂无符合条件的审计" />
      <Pager total={data.total} unit="条审计" page={page} size={size} onPage={setPage} onSize={value => { setSize(value); setPage(1); }} />
    </>}</Result>
  </section>;
}
