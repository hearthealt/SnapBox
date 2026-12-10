import test from 'node:test';
import assert from 'node:assert/strict';
import { bytes, changes, labelValue, time } from '../src/model.ts';

const config = {
  loginEnabled: true, registrationEnabled: true, remindersEnabled: false, reminderTemplateId: '',
  ocrEnabled: true, voiceEnabled: true, uploadsEnabled: true, imageMiB: 10, voiceMiB: 2, slowMs: 300,
  miniappSessionDays: 7, adminSessionHours: 8,
};
test('配置预览只包含实际变化的公开字段', () => {
  const next = { ...config, loginEnabled: false, imageMiB: 4, appSecret: 'synthetic' };
  assert.deepEqual(changes(config, next).map(row => [row.key, row.before, row.after]), [['loginEnabled', true, false], ['imageMiB', 10, 4]]);
  assert.deepEqual(changes(config, config), []);
  assert.equal(labelValue(false), '关闭');
});
test('两端的登录有效期单独预览', () => {
  const next = { ...config, miniappSessionDays: 3, adminSessionHours: 12 };
  assert.deepEqual(changes(config, next).map(row => [row.key, row.before, row.after]), [
    ['miniappSessionDays', 7, 3], ['adminSessionHours', 8, 12],
  ]);
});
test('附件体积与时间按约定展示', () => {
  assert.equal(bytes(1536), '1.5 KiB');
  assert.equal(bytes(0), '0 B');
  assert.match(time('2026-12-10T04:30:00Z'), /12:30/);
});
