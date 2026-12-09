export const repeatOptions = [
  {value:'once',label:'不重复'}, {value:'daily',label:'每天'},
  {value:'weekly',label:'每周'}, {value:'monthly',label:'每月'},
] as const;
export type ReminderRepeat = typeof repeatOptions[number]['value'];
export function reminderRepeatOf(raw: unknown): ReminderRepeat | undefined {
  return repeatOptions.find(option=>option.value===raw)?.value;
}
export function repeatLabel(value?: ReminderRepeat): string {
  return value && value!=='once' ? repeatOptions.find(option=>option.value===value)?.label ?? '' : '';
}
