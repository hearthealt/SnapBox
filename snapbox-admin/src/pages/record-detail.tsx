import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Collapse, Drawer, Modal, Tag } from 'antd';
import { Icon } from '../icons';
import { jobStates, mediaNames, recordStates, recordTones, reminderStates, type StatusTone } from '../labels';
import { bytes, time, type RecordAttachment, type RecordDetail, type RecordRow } from '../model';
import { Result, useQuery } from '../query';
import { SourceLabel, StatusPill } from '../ui';
import './record-detail.css';

const contentTypes = ['文本', '链接', '电话', '地址', '日期事项', '金额', '图片', '其他'];
const recognitionLabels = { url: '链接', phone: '电话', address: '地址', date: '日期', amount: '金额' };
const repeats: Record<string, string> = { once: '仅一次', daily: '每天', weekly: '每周', monthly: '每月' };
const jobTones: Partial<Record<string, StatusTone>> = { RUNNING: 'info', READY: 'positive', FAILED: 'negative' };
const deliveryTones: Partial<Record<string, StatusTone>> = { SENDING: 'info', SENT: 'positive', FAILED: 'negative', UNKNOWN: 'warning' };

export const recordTitle = (row: RecordRow) => row.title.trim() || '未命名收纳';
export const recordOwnerName = (row: RecordRow) => row.nickname?.trim() || '收纳用户';
const timestamp = (value: string) => <time dateTime={value} title="北京时间">{time(value)}</time>;

export function RecordDetailDrawer({ selected, onClose }: { selected?: RecordRow; onClose: () => void }) {
  const [loaded, setLoaded] = useState<RecordRow>();
  // 加载前沿用列表摘要；详情返回后以最新的标题与状态为准。
  const record = loaded && loaded.id === selected?.id ? loaded : selected;
  return <Drawer open={!!selected} width="min(884px, 100%)" className="record-drawer"
    onClose={() => { setLoaded(undefined); onClose(); }}
    closable={{ placement: 'end', 'aria-label': '关闭详情' }} destroyOnHidden title={record && <>
      <h2 className="record-drawer-title">{recordTitle(record)}</h2>
      <div className="record-drawer-summary">
        <SourceLabel kind={record.source} />
        <StatusPill tone={recordTones[record.status]}>{recordStates[record.status]}</StatusPill>
        {record.favorite && <span className="record-favorite"><Icon name="star" />已收藏</span>}
      </div>
    </>}>
    {selected && <DetailBody key={selected.id} id={selected.id} onRecord={setLoaded} />}
  </Drawer>;
}

function DetailBody({ id, onRecord }: { id: string; onRecord: (value: RecordRow) => void }) {
  const query = useQuery<RecordDetail>(`/records/${encodeURIComponent(id)}`);
  const record = query.value?.record;
  useEffect(() => { if (record) onRecord(record); }, [record, onRecord]);
  return <Result query={query}>{item => <div className="record-detail">
    <div className="record-reading">
      {item.content && <TextSection label="原文" text={item.content} primary />}
      {!!item.attachments.length && <Attachments id={id} values={item.attachments} />}
      {item.note && <TextSection label="备注" text={item.note} />}
      {!item.content && !item.note && !item.attachments.length && <p className="record-empty">无原文或附件</p>}
      <Recognition label="识别字段" fields={item.recognizedData} />
      <Recognition label="人工修正" fields={item.recognitionOverride} />
    </div>
    <RecordInfo item={item} />
  </div>}</Result>;
}

function RecordInfo({ item }: { item: RecordDetail }) {
  return <aside className="record-info" aria-label="资料与提醒">
    <section className="record-section">
      <h3>记录信息</h3>
      <dl className="record-fields">
        <Fact label="所属用户">{recordOwnerName(item.record)}</Fact>
        <Fact label="内容类型">{contentTypes[item.record.contentType] ?? '其他'}</Fact>
        <Fact label="保存时间">{timestamp(item.record.createdAt)}</Fact>
        <Fact label="更新时间">{timestamp(item.updatedAt)}</Fact>
        <Fact label="记录时区">{item.zoneId}</Fact>
        {!!item.tags.length && <Fact label="标签"><span className="record-tags">
          {item.tags.map(tag => <Tag key={tag}>{tag}</Tag>)}
        </span></Fact>}
      </dl>
    </section>
    {item.remindAt && <section className="record-section">
      <h3>提醒</h3>
      <dl className="record-fields">
        <Fact label="提醒时间">{timestamp(item.remindAt)}</Fact>
        <Fact label="重复频率">{repeats[item.reminderRepeat] ?? item.reminderRepeat}</Fact>
        {item.reminderZone && <Fact label="提醒时区">{item.reminderZone}</Fact>}
        {item.deliveryStatus && <Fact label="通知状态">
          <StatusPill tone={deliveryTones[item.deliveryStatus]}>{reminderStates[item.deliveryStatus] ?? item.deliveryStatus}</StatusPill>
        </Fact>}
      </dl>
    </section>}
    {(item.deletedAt || item.purgeAfter) && <section className="record-section">
      <h3>回收站</h3>
      <dl className="record-fields">
        {item.deletedAt && <Fact label="移入时间">{timestamp(item.deletedAt)}</Fact>}
        {item.purgeAfter && <Fact label="计划清理">{timestamp(item.purgeAfter)}</Fact>}
      </dl>
    </section>}
  </aside>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function TextSection({ label, text, primary = false }: { label: string; text: string; primary?: boolean }) {
  return <section className="record-section"><h3>{label}</h3>
    <p className={primary ? 'record-text record-document' : 'record-text'}>{text}</p>
  </section>;
}

function Recognition({ label, fields }: { label: string; fields: Record<string, unknown> | null }) {
  const values = Object.entries(recognitionLabels).flatMap(([key, name]) => {
    const value = fields?.[key];
    return typeof value === 'string' ? [{ key, name, value }] : [];
  });
  if (!values.length) return null;
  return <section className="record-section"><h3>{label}</h3><dl className="record-fields">
    {values.map(({ key, name, value }) => <Fact key={key} label={name}>{value || '已清除'}</Fact>)}
  </dl></section>;
}

type Preview = { url: string; label: string };

function Attachments({ id, values }: { id: string; values: RecordAttachment[] }) {
  const [preview, setPreview] = useState<Preview>();
  const images = values.filter(value => value.kind === 'image').length;
  const totals = { image: images, voice: values.length - images };
  const sequence = { image: 0, voice: 0 };

  return <section className="record-section">
    <h3>附件 <span className="record-count">{values.length}</span></h3>
    <ul className={`record-attachments${images > 1 && images === values.length ? ' record-attachments--gallery' : ''}`}>
      {values.map(value => {
        const index = ++sequence[value.kind];
        const label = `${mediaNames[value.kind]}${totals[value.kind] > 1 ? ` ${index}` : ''}`;
        return <Attachment key={value.id} recordId={id} value={value} label={label} onPreview={setPreview} />;
      })}
    </ul>
    <Modal className="record-preview" title={preview && `${preview.label}原图`} width="min(960px, calc(100% - 24px))" open={!!preview}
      footer={null} centered onCancel={() => setPreview(undefined)} destroyOnHidden>
      {preview && <OriginalImage key={preview.url} value={preview} />}
    </Modal>
  </section>;
}

function Attachment({ recordId, value, label, onPreview }: {
  recordId: string; value: RecordAttachment; label: string; onPreview: (preview: Preview) => void;
}) {
  const [failed, setFailed] = useState(false);
  const url = `/admin-api/v1/records/${encodeURIComponent(recordId)}/attachments/${encodeURIComponent(value.id)}/content`;
  const image = value.kind === 'image';
  const thumb = image && value.hasThumbnail && !failed;
  const measurement = image && value.width > 0 && value.height > 0 ? `${value.width} × ${value.height}`
    : !image && value.durationMs > 0 ? `${Math.round(value.durationMs / 100) / 10} 秒` : '';
  const state = value.textStatus === 'NONE' ? '未识别' : (jobStates[value.textStatus] ?? value.textStatus);
  const extractedText = value.extractedText;

  return <li className="record-media">
    {image && <Button className={`record-image-trigger${thumb ? '' : ' record-image-trigger--placeholder'}`}
      onClick={() => onPreview({ url, label })} aria-label={`查看${label}原图`}>
      {/* 只预取缩略图，点击后才向同一个受保护接口请求原件。 */}
      {thumb ? <img className="record-thumb" src={`${url}?variant=thumb`} alt="" loading="lazy" decoding="async"
        onError={() => setFailed(true)} /> : <Icon name="image" />}
      <span className="record-image-action"><Icon name="expand" />查看原图</span>
    </Button>}
    <div className="record-media-info">
      <SourceLabel kind={value.kind} label={label} />
      <span className="record-media-meta"><span>{bytes(value.bytes)}</span>{measurement && <span>{measurement}</span>}</span>
      {state && <StatusPill tone={jobTones[value.textStatus]}>{state}</StatusPill>}
    </div>
    {!image && <audio src={url} controls preload="none" onError={() => setFailed(true)} aria-label={label} />}
    {!image && failed && <p className="record-media-error" role="status">录音加载失败，请重新打开详情后再试。</p>}
    {extractedText && <Collapse className="record-transcript" size="small" ghost expandIconPosition="end"
      defaultActiveKey={extractedText.length <= 160 ? 'text' : undefined} items={[{
        key: 'text', label: image ? '图片提取文字' : '语音转写', children: <p className="record-text">{extractedText}</p>,
      }]} />}
  </li>;
}

function OriginalImage({ value }: { value: Preview }) {
  const [failed, setFailed] = useState(false);
  return failed ? <Alert type="warning" showIcon message="原图加载失败"
    action={<Button size="small" onClick={() => setFailed(false)}>重试</Button>} />
    : <img className="record-original" src={value.url} alt={`${value.label}原图`} decoding="async" onError={() => setFailed(true)} />;
}
