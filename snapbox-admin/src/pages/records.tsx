import { useState } from 'react';
import { Alert, Button, Form, Input, Select } from 'antd';
import type { Dayjs } from 'dayjs';
import { Icon } from '../icons';
import { mediaNames, recordStates, recordTones } from '../labels';
import type { Page, RecordRow } from '../model';
import { Result, useQuery } from '../query';
import {
  DateFilters, defaultPageSize, FilterActions, filterDateFormat, ListTable, Pager, SourceLabel, StatusPill, TableTime, type ListColumn,
} from '../ui';
import { RecordDetailDrawer, recordOwnerName, recordTitle } from './record-detail';

type Filters = { keyword?: string; source?: string; status?: string; from?: string; to?: string };
type Fields = Omit<Filters, 'from' | 'to'> & { from?: Dayjs | null; to?: Dayjs | null };
const options = (values: Record<string, string>) => Object.entries(values).map(([value, label]) => ({ value, label }));
const sourceOptions = options(mediaNames), stateOptions = options(recordStates);

const recordColumns: ListColumn<RecordRow>[] = [
  { key: 'title', title: '收纳标题', compactSpan: 4, compactLabel: false, render: row => {
    const title = recordTitle(row);
    return <b className="table-primary table-ellipsis" title={title}>{title}</b>;
  } },
  { key: 'owner', title: '所属用户', width: '21%', render: row => {
    const name = recordOwnerName(row);
    return <span className="table-ellipsis" title={name}>{name}</span>;
  } },
  { key: 'source', title: '来源', width: '12%', render: row => <SourceLabel kind={row.source} /> },
  { key: 'state', title: '状态', width: '13%', render: row => <StatusPill tone={recordTones[row.status]}>{recordStates[row.status]}</StatusPill> },
  { key: 'createdAt', title: '保存时间', width: '18%', render: row => <TableTime value={row.createdAt} /> },
];

export function RecordsPage() {
  const [form] = Form.useForm<Fields>();
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(defaultPageSize);
  const [invalid, setInvalid] = useState(false);
  const [selected, setSelected] = useState<RecordRow>();
  const query = useQuery<Page<RecordRow>>('/records/search', { ...filters, page, size });
  const columns: ListColumn<RecordRow>[] = [...recordColumns, {
    key: 'action', title: '操作', width: 84, align: 'right', compactSpan: 2, compactLabel: false, action: true,
    render: row => <Button className="record-open" type="link" size="small" onClick={() => setSelected(row)}
      aria-label={`查看 ${recordTitle(row)}`}>查看<Icon name="chevron-right" /></Button>,
  }];

  function apply(values: Fields) {
    // 后端按北京时间的自然日筛选，不转换成 UTC 时间戳。
    const from = values.from?.format(filterDateFormat), to = values.to?.format(filterDateFormat);
    if (from && to && from > to) { setInvalid(true); return; }
    setInvalid(false); setPage(1);
    setFilters({ keyword: values.keyword?.trim() || undefined, source: values.source, status: values.status, from, to });
  }

  return <>
    <section className="block table-block records-page" aria-label="收纳列表">
      <Form<Fields> name="record-filter" form={form} onFinish={apply} className="filterbar">
        <Form.Item name="keyword" className="filter-keyword">
          <Input aria-label="搜索标题、正文、备注或昵称" placeholder="搜索标题、正文、备注或昵称" prefix={<Icon name="search" />}
            allowClear maxLength={120} />
        </Form.Item>
        <Form.Item name="source" className="filter-select">
          <Select placeholder="收纳来源" aria-label="收纳来源" options={sourceOptions} allowClear />
        </Form.Item>
        <Form.Item name="status" className="filter-select">
          <Select placeholder="记录状态" aria-label="记录状态" options={stateOptions} allowClear />
        </Form.Item>
        <DateFilters by="保存" />
        <FilterActions refreshLabel="刷新收纳列表" onReload={query.reload} onReset={() => { form.resetFields(); apply({}); }} />
      </Form>
      {invalid && <Alert type="warning" showIcon message="截止日不能早于起始日" />}
      <Result query={query}>{data => <>
        <ListTable label="收纳明细" rows={data.items} columns={columns} rowKey="id" empty="暂无符合条件的收纳" />
        <Pager total={data.total} unit="条收纳" page={page} size={size} onPage={setPage} onSize={value => { setSize(value); setPage(1); }} />
      </>}</Result>
    </section>
    <RecordDetailDrawer selected={selected} onClose={() => setSelected(undefined)} />
  </>;
}
