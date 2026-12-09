import { isServerId } from './fields';
import { objectOf, protocolError } from './http';
import { requestForSession } from '../state/session';

const states = ['NONE','PENDING','RUNNING','READY','EMPTY','FAILED'] as const;
export type TextStatus = typeof states[number];
export interface Recognition {
  attachmentId: string;
  kind: 'image'|'voice';
  status: TextStatus;
  text: string | null;
  available: boolean;
}
function of(raw: unknown): Recognition {
  const {attachmentId,kind,status,text,available} = objectOf(raw);
  if (!isServerId(attachmentId) || (kind!=='image' && kind!=='voice') || !states.includes(status as TextStatus)
      || !(status==='READY' ? typeof text==='string' && !!text.trim() && Array.from(text).length<=4_000 : text===null)
      || typeof available!=='boolean') throw protocolError();
  return {attachmentId,kind,status:status as TextStatus,text:text as string|null,available};
}
function path(id: string): string {
  if (!isServerId(id)) throw protocolError();
  return `/api/v1/records/${id}/recognitions`;
}
export function listRecognitions(revision: number, id: string): Promise<Recognition[]> {
  return requestForSession(revision,path(id),{timeoutMs:8_000},value=>{
    if (!Array.isArray(value) || value.length>10) throw protocolError();
    const entries=value.map(of);
    if (new Set(entries.map(entry=>entry.attachmentId)).size!==entries.length) throw protocolError();
    return entries;
  });
}
export function startRecognition(revision: number, id: string, attachmentId: string): Promise<Recognition> {
  if (!isServerId(attachmentId)) throw protocolError();
  return requestForSession(revision,`${path(id)}/${attachmentId}`,{method:'POST',timeoutMs:8_000},value=>{
    const entry=of(value);
    if (entry.attachmentId!==attachmentId) throw protocolError();
    return entry;
  });
}
