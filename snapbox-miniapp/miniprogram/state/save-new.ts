import { ApiError } from '../api/http';
import type { TextDraft } from '../api/records';
import { isKnownOffline, queueOffline } from './outbox';
import { offlineScope, sessionView } from './session';
import type { DraftFile } from './media-draft';
import type { TextSave } from './text-save';

/** 仅新建启用离线；已存在的服务端记录仍走版本校验，避免自动覆盖。 */
export async function saveNew(attempt: TextSave, draft: TextDraft, files: DraftFile[],
    upload: () => Promise<string[]>, current: () => boolean): Promise<'online'|'offline'> {
  const scope = offlineScope(), { profile, revision } = sessionView();
  const assertCurrent = () => { if (!current() || sessionView().revision !== revision) throw new Error('登录状态已变化'); };
  if (!profile || isKnownOffline()) {
    if (!scope) throw new Error('请先联网登录一次');
    assertCurrent();
    await queueOffline(scope,draft,files,attempt.frozen(revision));
    return 'offline';
  }
  try {
    const attachmentIds = await upload();
    assertCurrent();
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
