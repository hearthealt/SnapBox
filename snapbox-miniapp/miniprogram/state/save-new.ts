import { ApiError } from '../api/http';
import { findDuplicates } from '../api/records';
import type { TextDraft } from '../api/records';
import { ask } from '../platform/actions';
import { isKnownOffline, queueOffline } from './outbox';
import { offlineScope, sessionView } from './session';
import type { DraftFile, PreparedMedia } from './media-draft';
import type { TextSave } from './text-save';

/** 检查重复只作提示，不能阻止正常或离线保存，也不改变同键重试。 */
export async function saveNew(attempt: TextSave, draft: TextDraft, files: DraftFile[],
    upload: (checkDuplicate:boolean) => Promise<PreparedMedia>, current: () => boolean): Promise<'online'|'offline'|'cancelled'> {
  const scope = offlineScope(), { profile, revision } = sessionView();
  const assertCurrent = () => { if (!current() || sessionView().revision !== revision) throw new Error('登录状态已变化'); };
  if (!profile || isKnownOffline()) {
    if (!scope) throw new Error('请先联网登录一次');
    assertCurrent();
    await queueOffline(scope,draft,files,attempt.frozen(revision));
    return 'offline';
  }
  try {
    const check = !attempt.frozen(revision);
    const hasText = Boolean(draft.content.trim());
    // 正文查重不依赖附件；单附件纯媒体让新版服务随上传回执一并返回提示。
    const textMatches = check && hasText ? findDuplicates(revision,draft.content,[]).catch(()=>[]) : undefined;
    const {ids:attachmentIds,duplicateMatches} = await upload(check && !hasText && files.length===1);
    assertCurrent();
    if (check) {
      const matches=await (textMatches ?? duplicateMatches ?? findDuplicates(revision,draft.content,attachmentIds).catch(()=>[]));
      assertCurrent();
      if (matches.length) {
        const title=Array.from(matches[0].title).slice(0,24).join('');
        const confirmed=await ask('已有相同收纳',`发现「${title || '未命名收纳'}」。仍要保存为一条新记录吗？`,'继续保存');
        assertCurrent();
        if (!confirmed) return 'cancelled';
      }
    }
    await attempt.submit(revision,{...draft,attachmentIds});
    return 'online';
  } catch (error) {
    // 网络中断或服务端临时不可用时，POST 可能已经提交，转入队列必须保留原写入编号。
    if (!(error instanceof ApiError) || (error.kind !== 'network' && error.status < 500) || !scope) throw error;
    assertCurrent();
    await queueOffline(scope,draft,files,attempt.frozen(revision));
    return 'offline';
  }
}
