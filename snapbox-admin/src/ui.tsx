import type { ReactNode } from 'react';
import { Badge, Button, Empty, Table, Tooltip, type TableProps } from 'antd';
import { Icon, type IconName } from './icons';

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

export function TableRegion<Row extends object>({ label, rows, empty, minWidth, columns, rowKey }: {
  label: string; rows: Row[]; empty: string; minWidth: number;
  columns: TableProps<Row>['columns']; rowKey: NonNullable<TableProps<Row>['rowKey']>;
}) {
  if (!rows.length) return <Empty className="table-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty} />;
  return <div className="table-region" role="region" aria-label={label} tabIndex={0}>
    <div style={{ minWidth }}><Table<Row> size="middle" tableLayout="fixed" pagination={false}
      columns={columns} rowKey={rowKey} dataSource={rows} /></div>
  </div>;
}
