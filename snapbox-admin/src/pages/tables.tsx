import { useState, type ReactNode } from 'react';
import { Alert, Avatar, Button, DatePicker, Empty, Form, Input, Pagination, Select, type TableColumnsType } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { Icon } from '../icons';
import { actions, number, userStates } from '../labels';
import { bytes, time, type AuditRow, type Page, type UserRow } from '../model';
import { Result, search, useQuery } from '../query';
import { RefreshButton, StatusMark, TableRegion } from '../ui';

const userColumns: { key: keyof UserRow; label: string; render: (row: UserRow) => ReactNode }[] = [
  { key: 'nickname', label: '用户', render: row => <UserIdentity row={row} /> },
  { key: 'status', label: '状态', render: row =>
    <StatusMark tone={row.status === 'ACTIVE' ? 'positive' : 'warning'}>{userStates[row.status] || row.status}</StatusMark> },
  { key: 'createdAt', label: '注册时间', render: row => timestamp(row.createdAt) },
  { key: 'lastLoginAt', label: '最近登录', render: row => timestamp(row.lastLoginAt) },
  { key: 'records', label: '在库收纳', render: row => number(row.records) },
  { key: 'bytes', label: '附件计量', render: row => bytes(row.bytes) },
];

function UserIdentity({ row }: { row: UserRow }) {
  const [imageFailed, setImageFailed] = useState(false);
  return <div className="user-identity">
    <Avatar className="user-avatar" size={34} icon={<Icon name="user" />} aria-hidden="true"
      src={row.hasAvatar && !imageFailed
        ? <img src={`/admin-api/v1/users/${encodeURIComponent(row.id)}/avatar`} alt="" loading="lazy" decoding="async"
          width={34} height={34} onError={() => setImageFailed(true)} />
        : undefined} />
    <b className="user-name">{row.nickname?.trim() || '收纳用户'}</b>
  </div>;
}

function UserDirectory({ rows }: { rows: UserRow[] }) {
  if (!rows.length) return <Empty className="table-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合条件的用户" />;
  return <div className="user-directory" aria-label="用户明细" role="table">
    <div className="user-directory-head user-directory-row" role="row">
      {userColumns.map(({ key, label }) => <div key={key} role="columnheader" className={`user-cell--${key}`}>{label}</div>)}
    </div>
    <div role="rowgroup">
      {rows.map(row => <div key={row.id} role="row" className="user-directory-row">{userColumns.map(column => <div key={column.key} role="cell"
        className={`user-cell--${column.key}`}>
        {column.key !== 'nickname' && column.key !== 'status' && <span className="user-cell-label">{column.label}</span>}
        {column.render(row)}
      </div>)}</div>)}
    </div>
  </div>;
}

type UserFilter = { nickname?: string; status?: string; from?: string; to?: string };
type UserFilterFields = Omit<UserFilter, 'from' | 'to'> & { from?: Dayjs | null; to?: Dayjs | null };
const dateFormat = 'YYYY-MM-DD';
const minDate = dayjs('1970-01-01');
const maxDate = dayjs('2099-12-31');

function RegistrationDateFilter({ name, label }: { name: 'from' | 'to'; label: string }) {
  return <Form.Item name={name}>
    <DatePicker className="user-date-picker" aria-label={label} placeholder={label}
      format={dateFormat} minDate={minDate} maxDate={maxDate} />
  </Form.Item>;
}

export function UsersPage({ owner }: { owner: boolean }) {
  const [form] = Form.useForm<UserFilterFields>();
  const [filter, setFilter] = useState<UserFilter>({});
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [invalid, setInvalid] = useState(false);
  const query = useQuery<Page<UserRow>>(search('/users', { ...filter, nickname: owner ? filter.nickname : undefined, page, size }));
  function apply(values: UserFilterFields) {
    // 后端按注册日期筛选，传年月日，不转换成 UTC 时间戳。
    const from = values.from?.format(dateFormat);
    const to = values.to?.format(dateFormat);
    if (from && to && from > to) { setInvalid(true); return; }
    setInvalid(false); setPage(1); setFilter({ nickname: values.nickname?.trim(), status: values.status, from, to });
  }
  return <>
    <section className="block table-block users-page" aria-label="用户列表">
      <Form<UserFilterFields> name="users-filter" form={form} onFinish={apply} className="filterbar user-filter">
        {owner && <Form.Item name="nickname" className="user-nickname-filter">
          <Input aria-label="搜索用户昵称" placeholder="搜索用户昵称" prefix={<Icon name="search" />} allowClear maxLength={100} />
        </Form.Item>}
        <Form.Item name="status" className="user-status-filter">
          <Select aria-label="账号状态" placeholder="账号状态" allowClear
            options={Object.entries(userStates).map(([value, label]) => ({ value, label }))} />
        </Form.Item>
        <div className="date-filters" role="group" aria-label="注册日期范围">
          <RegistrationDateFilter name="from" label="注册起始日" />
          <RegistrationDateFilter name="to" label="注册截止日" />
        </div>
        <div className="filter-actions">
          <Button htmlType="submit" type="primary">筛选</Button>
          <Button onClick={() => { form.resetFields(); apply({}); }}>重置</Button>
          <RefreshButton label="刷新用户列表" iconOnly onClick={query.reload} />
        </div>
      </Form>
      {invalid && <Alert type="warning" showIcon message="截止日不能早于起始日" className="filter-error" />}
      <Result query={query}>{data => <>
        <UserDirectory rows={data.items} />
        <Pager total={data.total} unit="位用户" page={page} size={size} onPage={setPage} onSize={value => { setSize(value); setPage(1); }} />
      </>}</Result>
    </section>
  </>;
}

const auditColumns: TableColumnsType<AuditRow> = [
  { title: '时间', dataIndex: 'createdAt', width: 153, render: timestamp },
  { title: '操作者', dataIndex: 'operator', width: 126, ellipsis: true, render: (value: string | null) => value ?? '—' },
  { title: '操作', dataIndex: 'action', width: 105, render: (value: string) => actions[value] || value },
  { title: '结果', dataIndex: 'outcome', width: 78, render: (value: string) => <StatusMark tone={value === 'SUCCESS' ? 'positive' : 'negative'}>{value === 'SUCCESS' ? '成功' : '失败'}</StatusMark> },
  { title: '摘要', dataIndex: 'summary' },
  { title: '版本', dataIndex: 'version', align: 'right', width: 74, render: (value: string | null) => value ? `v${value}` : '—' },
];
export function AuditPage() {
  const [action, setAction] = useState<string>();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const query = useQuery<Page<AuditRow>>(search('/audit', { action, page, size }));
  return <>
    <section className="block table-block" aria-label="审计记录">
      <div className="filterbar audit-filterbar">
        <label id="audit-action-label">操作类型</label>
        <Select aria-labelledby="audit-action-label" allowClear placeholder="全部操作" value={action}
          onChange={value => { setAction(value); setPage(1); }}
          options={Object.entries(actions).map(([value, label]) => ({ value, label }))} className="audit-filter" />
        <div className="filter-refresh"><RefreshButton label="刷新审计" iconOnly onClick={query.reload} /></div>
      </div>
      <Result query={query}>{data => <>
        <TableRegion<AuditRow> label="审计明细" columns={auditColumns} rowKey="id" rows={data.items} minWidth={860} empty="暂无符合条件的审计" />
        <Pager total={data.total} unit="条" page={page} size={size} onPage={setPage} onSize={value => { setSize(value); setPage(1); }} />
      </>}</Result>
    </section>
  </>;
}

function timestamp(value: string | null) {
  return value ? <time dateTime={value} className="table-time">{time(value)}</time> : '—';
}

function Pager({ total, unit, page, size, onPage, onSize }: {
  total: number; unit: string; page: number; size: number; onPage: (page: number) => void; onSize: (size: number) => void;
}) {
  return <div className="table-footer">
    <span className="table-total">共 {number(total)} {unit}</span>
    {total > 0 && <div className="table-page-actions">
      <Pagination size="small" current={page} pageSize={size} total={Math.min(total, size * 10_000)}
        onChange={onPage} showLessItems showSizeChanger={false} hideOnSinglePage />
      <Select size="small" aria-label="每页数量" value={size} onChange={onSize}
        options={[20, 50, 100].map(value => ({ value, label: `${value} 条/页` }))} />
    </div>}
  </div>;
}
