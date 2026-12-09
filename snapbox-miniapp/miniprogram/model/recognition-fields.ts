export const RECOGNITION_FIELDS = [
  { key: 'url', label: '链接' }, { key: 'phone', label: '电话' }, { key: 'address', label: '地址' },
  { key: 'date', label: '日期' }, { key: 'amount', label: '金额' },
] as const;
export type RecognitionKey = typeof RECOGNITION_FIELDS[number]['key'];
export type RecognitionFields = Partial<Record<RecognitionKey, string>>;

export function recognitionKey(value: unknown): RecognitionKey | undefined {
  return RECOGNITION_FIELDS.find(({key}) => key === value)?.key;
}
export function recognitionFields(value: unknown): RecognitionFields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: RecognitionFields = {};
  for (const {key} of RECOGNITION_FIELDS) {
    const field = (value as Record<string,unknown>)[key];
    if (typeof field === 'string') result[key] = field;
  }
  return result;
}
