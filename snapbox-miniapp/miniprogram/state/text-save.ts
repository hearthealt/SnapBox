import { ApiError } from '../api/http';
import { createText } from '../api/records';
import type { CreatedRecord, TextDraft } from '../api/records';
import { newWriteKey } from '../platform/write-key';

export const MAX_TEXT = 10_000;
// 服务端回执 24 小时，留出余量防止迟到请求在回执清理后再次创建。
export const SAFE_REPLAY_MS = 23 * 60 * 60_000;
const REJECTED_WITHOUT_WRITE = [400, 401, 403, 413, 415, 422, 429];

function checkText(value: string, label: string, max: number): void {
  const chars = Array.from(value);
  if (chars.length > max) throw new Error(`${label}最多 ${max} 字`);
  if (chars.some((c) => c.length === 1 && /[\ud800-\udfff]/.test(c))) throw new Error(`${label}含有无效字符`);
}

export function normalizeDraft(draft: TextDraft, hasLocalFiles = false): TextDraft {
  const { content, title = '', note = '', sourceType } = draft;
  if (!content.trim() && !draft.attachmentIds?.length && !hasLocalFiles) throw new Error('请输入内容或添加文件');
  checkText(content, '正文', MAX_TEXT);
  checkText(title, '标题', 100);
  checkText(note, '备注', 2_000);
  return { content, ...(title.trim() ? { title: title.trim() } : {}), ...(note ? { note } : {}), sourceType,
    ...(draft.attachmentIds?.length ? {attachmentIds:[...draft.attachmentIds]} : {}),
    ...(draft.tagIds?.length ? {tagIds:[...draft.tagIds]} : {}),
    ...(draft.contentType!==undefined ? {contentType:draft.contentType} : {}) };
}

export interface FrozenCreate { body: TextDraft; key: string; startedAt: number }
interface Intent extends FrozenCreate { revision: number }

/** 只保存在当前页面会话内，超时后重试沿用原参数与 UUID，不自动重复提交。 */
export class TextSave {
  private intent?: Intent;
  private saving = false;

  canRetry(): boolean { return this.intent !== undefined; }
  frozen(revision: number): FrozenCreate | undefined {
    if (!this.intent || this.intent.revision !== revision) return undefined;
    const { body, key, startedAt } = this.intent;
    return { body, key, startedAt };
  }
  abandon(): void { if (!this.saving) this.intent = undefined; }

  async submit(revision: number, draft: TextDraft): Promise<CreatedRecord> {
    if (this.saving) throw new Error('正在保存');
    const body = normalizeDraft(draft);
    const previous = this.intent;
    if (previous && (previous.revision !== revision || JSON.stringify(previous.body) !== JSON.stringify(body)
        || Date.now() < previous.startedAt || Date.now() - previous.startedAt >= SAFE_REPLAY_MS)) throw new Error('请先核对上次保存结果');
    this.saving = true;
    try {
      const intent = previous || { revision, body, key: await newWriteKey(), startedAt: Date.now() };
      // 生成随机数是异步的；真正发起请求时会再次确认会话代次。
      this.intent = intent;
      const created = await createText(revision, intent.body, intent.key);
      this.intent = undefined;
      return created;
    } catch (error) {
      if (!previous && error instanceof ApiError && (error.kind === 'session' || REJECTED_WITHOUT_WRITE.includes(error.status))) {
        this.intent = undefined;
      }
      throw error;
    } finally { this.saving = false; }
  }
}

const byPage = new WeakMap<object, TextSave>();
export function textSaveFor(page: object): TextSave {
  let save = byPage.get(page);
  if (!save) { save = new TextSave(); byPage.set(page, save); }
  return save;
}
export function resetTextSave(page: object): void { byPage.delete(page); }
export function sameTextSave(page: object, save: TextSave): boolean { return byPage.get(page) === save; }
