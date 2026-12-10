import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Alert, Empty, Progress, Segmented, type TableColumnsType } from 'antd';
import { Link } from 'react-router-dom';
import { Icon, type IconName } from '../icons';
import { jobStates, mediaNames, number, recordStates, recordTones, reminderStates, type StatusTone } from '../labels';
import { bytes, collectionShares, recognitionCounts, time, type CollectionActivity, type Count, type Operations, type Overview, type Storage } from '../model';
import { Result, search, useQuery } from '../query';
import { PanelHeader, RefreshButton, SourceLabel, StatusPill, TableRegion } from '../ui';

export function OverviewPage() {
  const [days, setDays] = useState(14);
  const query = useQuery<Overview>(search('/overview', { days }));
  return <>
    <div className="range-toolbar">
      <Segmented<number> aria-label="统计范围" value={days} onChange={setDays}
        options={[7, 14, 30, 90].map(value => ({ label: `${value} 天`, value }))} />
      <RefreshButton label="刷新总览" iconOnly onClick={query.reload} />
    </div>
    <Result query={query}>{data => <>
      <dl className="scoreboard block">
        <Metric icon="storage" label="在库收纳" value={data.records} />
        <Metric icon="users" label="累计用户" value={data.users} detail={`近 ${days} 天新增 ${number(data.newUsers)}`} />
        <Metric icon="trend" label="新增收纳" value={data.newRecords} />
        <Metric icon="image" label="图片和录音" value={data.images + data.voices} detail={`图片 ${number(data.images)} / 录音 ${number(data.voices)}`} />
      </dl>
      <div className="workbench-grid overview-grid">
        <section className="block trend-block" aria-labelledby="trend-title">
          <PanelHeader id="trend-title" title="新增趋势">
            {!!data.days.length && <span className="numeric">{data.days[0].date} 至 {data.days.at(-1)?.date}</span>}
          </PanelHeader>
          <Trend days={data.days} />
        </section>
        <div className="overview-rail">
          {data.activity && <CollectionSources activity={data.activity} />}
          <aside className="block attention-block" aria-label="队列与通知">
            <dl className="attention-list">
              <Attention icon="operations" label="识别队列" value={data.queued} />
              <Attention icon="bell" label="通知异常" value={data.failedReminders} warn />
            </dl>
            <Link className="panel-link" to="/operations">查看运行状态<Icon name="chevron-right" /></Link>
          </aside>
        </div>
      </div>
    </>}</Result>
  </>;
}

const shareFormat = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

function CollectionSources({ activity }: { activity: CollectionActivity }) {
  const sources = collectionShares(activity.sources);
  return <section className="block activity-block" aria-labelledby="activity-title">
    <PanelHeader id="activity-title" title="新增收纳来源">
      <Link className="activity-link" to="/storage">查看占用<Icon name="chevron-right" /></Link>
    </PanelHeader>
    <div className="activity-body">
      <dl className="saving-users">
        <dt>有新增收纳的用户</dt>
        <dd><b className="numeric">{number(activity.savingUsers)}</b><span>人</span></dd>
      </dl>
      <div className="source-track" aria-hidden="true">
        {sources.map(({ label, share }) =>
          <span className={`source--${label}`} key={label} style={{ width: `${share * 100}%` }} />)}
      </div>
      <ul className="source-legend">
        {sources.map(({ label, count, share }) => <li key={label} className={`source--${label}`}>
          <span>{mediaNames[label]}</span><b className="numeric">{number(count)}</b>
          <span className="source-share numeric">{shareFormat.format(share)}</span>
        </li>)}
      </ul>
    </div>
  </section>;
}

function Metric({ icon, label, value, detail }: { icon: IconName; label: string; value: number; detail?: string }) {
  return <div className="metric">
    <dt><span className="metric-icon"><Icon name={icon} /></span>{label}</dt>
    <dd>{number(value)}</dd>{detail && <dd className="metric-detail">{detail}</dd>}
  </div>;
}

function Attention({ icon, label, value, warn = false }: {
  icon: IconName; label: string; value: number; warn?: boolean;
}) {
  const warning = warn && value > 0;
  return <div className={`attention-row${warning ? ' attention-row--warning' : ''}`}>
    <dt><span className="attention-icon"><Icon name={icon} /></span>{label}</dt>
    <dd>{number(value)}</dd>
  </div>;
}

function Trend({ days }: { days: Overview['days'] }) {
  const plot = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [selected, setSelected] = useState<number>();
  const activeIndex = Math.min(selected ?? days.length - 1, days.length - 1);
  const active = days[activeIndex];
  const hasData = days.length > 0;
  useEffect(() => {
    const node = plot.current;
    if (!node) return;
    // 坐标跟随容器尺寸，手机端不会把刻度文字随 SVG 一起缩小。
    const measure = () => {
      const width = node.clientWidth, height = node.clientHeight;
      setBounds(old => old.width === width && old.height === height ? old : { width, height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasData]);
  if (!active) return <Empty className="table-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无趋势数据" />;

  const { width, height } = bounds;
  const step = Math.max(1, Math.ceil(Math.max(...days.flatMap(day => [day.records, day.users])) / 3));
  const left = Math.max(30, String(step * 3).length * 7 + 11), right = Math.max(left + 1, width - 12);
  const top = 12, bottom = Math.max(top + 1, height - 24);
  const x = (i: number) => days.length === 1 ? (left + right) / 2 : left + (right - left) * i / (days.length - 1);
  const y = (n: number) => bottom - (bottom - top) * n / (step * 3);
  const line = (key: 'users' | 'records') => days.map((day, i) => `${x(i)},${y(day[key])}`).join(' ');
  const tickCount = width < 410 ? 3 : 5;
  const ticks = [...new Set(Array.from({ length: tickCount }, (_, i) => Math.round((days.length - 1) * i / (tickCount - 1))))];

  function selectPoint(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left - left) / (right - left);
    setSelected(Math.round(Math.min(1, Math.max(0, ratio)) * (days.length - 1)));
  }

  return <div className="trend">
    <div className="trend-readout">
      <time dateTime={active.date}>{active.date}</time>
      <div className="trend-legend">
        <span><i className="swatch swatch--records" aria-hidden="true" />新增收纳 <b>{number(active.records)}</b></span>
        <span><i className="swatch swatch--users" aria-hidden="true" />新增用户 <b>{number(active.users)}</b></span>
      </div>
    </div>
    <div ref={plot} className="trend-plot">
      {width > 0 && height > 0 && <svg viewBox={`0 0 ${width} ${height}`} className="trend-svg" role="img" aria-label="按日新增收纳和用户趋势"
        onPointerMove={event => { if (event.pointerType === 'mouse') selectPoint(event); }} onPointerDown={selectPoint}>
        {[0, 1, 2, 3].map(i => <g key={i} className="trend-gridline">
          <line x1={left} x2={right} y1={y(i * step)} y2={y(i * step)} />
          <text x={left - 8} y={y(i * step) + 4} textAnchor="end">{i * step}</text>
        </g>)}
        <polygon points={`${x(0)},${bottom} ${line('records')} ${x(days.length - 1)},${bottom}`} className="trend-area" />
        <line x1={x(activeIndex)} x2={x(activeIndex)} y1={top} y2={bottom} className="trend-marker" />
        <polyline points={line('records')} className="trend-line trend-records" />
        <polyline points={line('users')} className="trend-line trend-users" />
        <circle cx={x(activeIndex)} cy={y(active.records)} r="4.5" className="point-records" />
        <circle cx={x(activeIndex)} cy={y(active.users)} r="3" className="point-users" />
        {ticks.map((i, index) => <text key={i} x={x(i)} y={height - 4}
          textAnchor={ticks.length === 1 ? 'middle' : index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'}>{days[i].date.slice(5)}</text>)}
      </svg>}
    </div>
    <label className="trend-picker"><span>查看日期</span><input type="range" min={0} max={days.length - 1}
      aria-valuetext={`${active.date}，新增收纳 ${active.records}，新增用户 ${active.users}`}
      value={activeIndex} disabled={days.length === 1} onChange={event => setSelected(Number(event.target.value))} /></label>
  </div>;
}

type CountPanelProps = {
  id: string; title: string; icon: IconName; column: string; values: Count[]; labels?: Record<string, string>;
  tones?: Partial<Record<string, StatusTone>>; source?: boolean; period?: string;
};

function CountPanel({ id, title, icon, column, values, labels, tones, source, period }: CountPanelProps) {
  const total = values.reduce((sum, item) => sum + item.count, 0);
  const order = Object.keys(labels ?? {});
  const rank = (label: string) => order.includes(label) ? order.indexOf(label) : order.length;
  const rows = order.length ? [...values].sort((a, b) => rank(a.label) - rank(b.label)) : values;
  const columns: TableColumnsType<Count> = [
    { title: column, dataIndex: 'label', width: '38%', render: (value: string) => source ? <SourceLabel kind={value} />
      : tones ? <StatusPill tone={tones[value]}>{labels?.[value] ?? value}</StatusPill>
        : value === 'NO_CODE' ? '无微信错误码' : `微信 ${value}` },
    { title: '占比', key: 'share', width: '37%', render: (_, { label, count }) => {
      const share = total ? count / total : 0;
      return <div className={`share-cell ${source ? `source--${label}` : `share-cell--${tones?.[label] ?? 'neutral'}`}`}>
        <span className="share-track" aria-hidden="true"><span style={{ width: `${share * 100}%` }} /></span>
        <span className="numeric">{shareFormat.format(share)}</span>
      </div>;
    } },
    { title: '数量', dataIndex: 'count', width: '25%', align: 'right', render: countValue },
  ];
  return <section className="block data-panel" aria-labelledby={id}>
    <PanelHeader id={id} title={title} icon={icon}>
      {period ?? (rows.length ? <span className="numeric">共 {number(total)} 条</span> : null)}
    </PanelHeader>
    <TableRegion label={title} rows={rows} columns={columns} rowKey="label" empty="暂无统计" />
  </section>;
}

const countValue = (value: number) => <b className="data-table-value numeric">{number(value)}</b>;

function DiskBlock({ disk }: { disk: Storage['disk'] }) {
  const used = disk ? Math.max(0, disk.total - disk.usable) : 0;
  const percent = disk && disk.total > 0 ? Math.min(100, Math.round(used / disk.total * 100)) : 0;
  return <section className="block data-panel" aria-labelledby="disk-title">
    <PanelHeader id="disk-title" title="媒体目录磁盘" icon="disk" />
    {disk && disk.total > 0 ? <div className="disk-body">
      <div className="disk-heading"><span>可用空间</span><strong className="numeric">{bytes(disk.usable)}</strong></div>
      <div className="disk-meter">
        <div><span>使用率</span><b className="numeric">{percent}%</b></div>
        <Progress percent={percent} aria-label="媒体目录所在卷使用率" showInfo={false} size={{ height: 7 }}
          status={disk.usable < disk.total * 0.1 ? 'exception' : 'normal'} />
      </div>
      <dl className="disk-facts">
        <div><dt>已用空间</dt><dd>{bytes(used)}</dd></div>
        <div><dt>总容量</dt><dd>{bytes(disk.total)}</dd></div>
      </dl>
    </div> : <Empty className="table-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description="无法读取磁盘容量" />}
  </section>;
}

const mediaColumns: TableColumnsType<Storage['media'][number]> = [
  { title: '附件类型', dataIndex: 'kind', width: '38%', render: (value: string) => <SourceLabel kind={value} /> },
  { title: '数量', dataIndex: 'count', width: '25%', align: 'right', render: countValue },
  { title: '原件体积', dataIndex: 'bytes', width: '37%', align: 'right', render: (value: number) => <span className="numeric">{bytes(value)}</span> },
];
export function StoragePage() {
  const [days, setDays] = useState(0);
  const query = useQuery<Storage>(search('/storage', { days }));
  return <div className="data-page">
    <div className="range-toolbar">
      <Segmented<number> aria-label="创建时间范围" value={days} onChange={setDays}
        options={[0, 7, 30, 90, 365].map(value => ({ value, label: value ? `${value} 天` : '全部' }))} />
      <RefreshButton label="刷新占用" iconOnly onClick={query.reload} />
    </div>
    <Result query={query}>{data => <div className="monitor-grid">
      <CountPanel id="storage-states" title="收纳状态" icon="storage" column="状态" values={data.records} labels={recordStates} tones={recordTones} />
      <CountPanel id="storage-sources" title="收纳来源" icon="records" column="来源" values={data.sources} labels={mediaNames} source />
      <section className="block data-panel" aria-labelledby="media-title">
        <PanelHeader id="media-title" title="附件计量" icon="image" />
        <TableRegion label="附件计量" rows={data.media} columns={mediaColumns} rowKey="kind" empty="暂无附件统计" />
      </section>
      <DiskBlock disk={data.disk} />
    </div>}</Result>
  </div>;
}

const jobTones: Partial<Record<string, StatusTone>> = { RUNNING: 'info', READY: 'positive', FAILED: 'negative' };
const reminderTones: Partial<Record<string, StatusTone>> = { SENDING: 'info', SENT: 'positive', FAILED: 'negative', UNKNOWN: 'warning' };
const jobColumns: TableColumnsType<ReturnType<typeof recognitionCounts>[number]> = [
  { title: '识别状态', dataIndex: 'status', width: '44%', render: (value: string) => <StatusPill tone={jobTones[value]}>{jobStates[value] ?? value}</StatusPill> },
  { title: '图片 OCR', dataIndex: 'image', width: '28%', align: 'right', render: countValue },
  { title: '录音转写', dataIndex: 'voice', width: '28%', align: 'right', render: countValue },
];

export function OperationsPage() {
  const query = useQuery<Operations>('/operations');
  return <div className="data-page"><Result query={query}>{data => <div className="data-stack">
      {!data.dbUp && <Alert type="error" showIcon message="业务表未就绪，任务统计暂不可用。" />}
      <section className="block data-panel" aria-labelledby="health-title">
        <PanelHeader id="health-title" title="服务检查" icon="operations">
          <time dateTime={data.sampledAt} title="最近检查时间">{time(data.sampledAt)}</time>
          <RefreshButton label="刷新运行状态" iconOnly onClick={query.reload} />
        </PanelHeader>
        <dl className="readiness-grid">
          <Readiness label="数据库" icon="database" ready={data.dbUp} />
          <Readiness label="OCR 引擎" icon="scan" ready={data.ocr} />
          <Readiness label="转写引擎" icon="voice" ready={data.voice} />
        </dl>
      </section>
      <div className="monitor-grid">
        <section className="block data-panel" aria-labelledby="jobs-title">
          <PanelHeader id="jobs-title" title="识别任务" icon="scan" />
          <TableRegion label="识别任务" rows={recognitionCounts(data.jobs)} columns={jobColumns} rowKey="status" empty="暂无识别任务" />
        </section>
        <CountPanel id="delivery-title" title="通知状态" icon="bell" column="状态" values={data.reminders} labels={reminderStates} tones={reminderTones} />
        <CountPanel id="exceptions-title" title="通知失败与未确认" icon="audit" column="微信错误码" values={data.failures} period="近 7 天" />
        <DiskBlock disk={data.disk} />
      </div>
    </div>}</Result></div>;
}

function Readiness({ label, icon, ready }: { label: string; icon: IconName; ready: boolean }) {
  return <div><dt><span className="readiness-icon"><Icon name={icon} /></span>{label}</dt>
    <dd><StatusPill tone={ready ? 'positive' : 'warning'}>{ready ? '就绪' : '未就绪'}</StatusPill></dd></div>;
}
