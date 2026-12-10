import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { Badge, Button, DatePicker, Empty, Form, Pagination, Select, Table, Tag, Tooltip, type TableColumnType, type TableProps } from 'antd';
import dayjs from 'dayjs';
import { Icon, type IconName } from './icons';
import { mediaNames, number, type StatusTone } from './labels';
import { time } from './model';

export function RefreshButton({ onClick, label = '刷新', iconOnly = false, disabled = false }: {
  onClick: () => void; label?: string; iconOnly?: boolean; disabled?: boolean;
}) {
  const button = <Button htmlType="button" icon={<Icon name="refresh" />} aria-label={label}
    disabled={disabled} onClick={onClick}>{!iconOnly && label}</Button>;
  return iconOnly ? <Tooltip title={label} trigger={['hover', 'focus']}>{button}</Tooltip> : button;
}

export function PanelHeader({ title, id, icon, children }: { title: string; id?: string; icon?: IconName; children?: ReactNode }) {
  return <header className="panel-header">
    <h2 id={id}>{icon && <Icon name={icon} />}{title}</h2>
    {children && <div className="panel-meta">{children}</div>}
  </header>;
}

const badgeStatuses = { positive: 'success', warning: 'warning', negative: 'error', neutral: 'default' } as const;

export function StatusMark({ children, tone = 'neutral' }: { children: ReactNode; tone?: keyof typeof badgeStatuses }) {
  return <Badge status={badgeStatuses[tone]} text={children} className={`status-mark status-mark--${tone}`} />;
}

export function StatusPill({ children, tone = 'neutral' }: { children: ReactNode; tone?: StatusTone }) {
  return <Tag bordered={false} className={`status-pill status-pill--${tone}`}><span>{children}</span></Tag>;
}

export function SourceLabel({ kind, label }: { kind: string; label?: string }) {
  const icon = kind === 'text' ? 'records' : kind === 'image' ? 'image' : kind === 'voice' ? 'voice' : 'storage';
  return <span className={`source-label source--${kind}`}>
    <span className="source-glyph"><Icon name={icon} /></span><span>{label ?? mediaNames[kind] ?? kind}</span>
  </span>;
}

const pageSizes = [10, 20, 50, 100];
export const defaultPageSize = pageSizes[0];

type TableData<Row> = { label: string; rows: Row[]; empty: string; rowKey: NonNullable<TableProps<Row>['rowKey']> };

// 窄屏改用网格排布单元格，仍保留表格、行与表头的无障碍语义。
const listComponents = {
  table: (props: ComponentPropsWithoutRef<'table'>) => <table {...props} role="table" />,
  body: { wrapper: (props: ComponentPropsWithoutRef<'tbody'>) => <tbody {...props} role="rowgroup" /> },
};

export function TableRegion<Row extends object>({ label, rows, empty, columns, rowKey, list = false }: TableData<Row> & {
  columns: TableProps<Row>['columns']; list?: boolean;
}) {
  if (!rows.length) return <Empty className="table-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty} />;
  // 明细由接口分页；小型汇总只有超过一页时才显示本地分页。
  const pagination = !list && rows.length > defaultPageSize && {
    pageSize: defaultPageSize, size: 'small' as const, showSizeChanger: false, showLessItems: true,
  };
  return <div className={`table-region${list ? ' table-region--list' : ''}`} role="region" aria-label={label}>
    <Table<Row> size="small" tableLayout="fixed" pagination={pagination} columns={columns} rowKey={rowKey} dataSource={rows}
      components={list ? listComponents : undefined} onRow={list ? () => ({ role: 'row' }) : undefined} />
  </div>;
}

export type ListColumn<Row> = Pick<TableColumnType<Row>, 'align' | 'width'> & {
  key: string; title: string; render: (row: Row) => ReactNode;
  compactSpan?: 1 | 2 | 3 | 4; compactLabel?: boolean; action?: boolean;
};

export function ListTable<Row extends object>({ columns, ...data }: TableData<Row> & { columns: ListColumn<Row>[] }) {
  const tableColumns = columns.map(({ render, title, compactSpan = 3, compactLabel = true, action, ...column }): TableColumnType<Row> => ({
    ...column, title, className: `table-cell--span-${compactSpan}${action ? ' table-cell--action' : ''}`,
    onCell: () => ({ role: 'cell' }),
    render: (_, row) => <>
      {compactLabel && <span className="table-cell-label" aria-hidden="true">{title}</span>}
      <div className="table-cell-value">{render(row)}</div>
    </>,
  }));
  return <TableRegion {...data} columns={tableColumns} list />;
}

export function TableTime({ value }: { value: string | null }) {
  return value ? <time className="table-time" dateTime={value}>{time(value)}</time> : '—';
}

export const filterDateFormat = 'YYYY-MM-DD';
const minFilterDate = dayjs('1970-01-01');
const maxFilterDate = dayjs('2099-12-31');

export function DateFilters({ by }: { by: '注册' | '保存' }) {
  return <div className="filter-dates" role="group" aria-label={`${by}日期范围`}>
    <Form.Item name="from"><DatePicker aria-label={`${by}起始日`} placeholder={`${by}起始日`}
      format={filterDateFormat} minDate={minFilterDate} maxDate={maxFilterDate} /></Form.Item>
    <span className="filter-date-separator" aria-hidden="true">至</span>
    <Form.Item name="to"><DatePicker aria-label={`${by}截止日`} placeholder={`${by}截止日`}
      format={filterDateFormat} minDate={minFilterDate} maxDate={maxFilterDate} /></Form.Item>
  </div>;
}

export function FilterActions({ onReset, onReload, refreshLabel }: { onReset: () => void; onReload: () => void; refreshLabel: string }) {
  return <div className="filter-actions">
    <Button htmlType="submit" type="primary">筛选</Button>
    <Button onClick={onReset}>重置</Button>
    <RefreshButton label={refreshLabel} iconOnly onClick={onReload} />
  </div>;
}

export function Pager({ total, unit, page, size, onPage, onSize }: {
  total: number; unit: string; page: number; size: number; onPage: (page: number) => void; onSize: (size: number) => void;
}) {
  return <div className="table-footer table-footer--list">
    <span className="table-total">共 {number(total)} {unit}</span>
    {total > 0 && <>
      <Pagination className="table-pages" size="small" current={page} pageSize={size} total={Math.min(total, size * 10_000)}
        onChange={onPage} showLessItems showSizeChanger={false} hideOnSinglePage />
      <Select className="table-size" size="small" aria-label="每页数量" value={size} onChange={onSize}
        options={pageSizes.map(value => ({ value, label: `${value} 条/页` }))} />
    </>}
  </div>;
}
