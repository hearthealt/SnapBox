import test from 'node:test';
import assert from 'node:assert/strict';
import { bytes, changes, collectionShares, labelValue, recognitionCounts, time } from '../src/model.ts';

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
test('新增收纳占比使用本期三种来源的总数，缺失或为空时仍显示固定分类', () => {
  assert.deepEqual(collectionShares([{ label: 'voice', count: 1 }, { label: 'text', count: 3 }]), [
    { label: 'text', count: 3, share: .75 }, { label: 'image', count: 0, share: 0 }, { label: 'voice', count: 1, share: .25 },
  ]);
  assert.deepEqual(collectionShares([]).map(({ count, share }) => [count, share]), [[0, 0], [0, 0], [0, 0]]);
});
test('附件体积与时间按约定展示', () => {
  assert.equal(bytes(1536), '1.5 KiB');
  assert.equal(bytes(0), '0 B');
  assert.match(time('2026-12-10T04:30:00Z'), /12:30/);
});

test('识别任务按状态并排汇总图片和录音，空数据不生成虚假行', () => {
  assert.deepEqual(recognitionCounts([
    { kind: 'image', status: 'FAILED', count: 267 }, { kind: 'voice', status: 'FAILED', count: 79 },
    { kind: 'voice', status: 'READY', count: 440 }, { kind: 'image', status: 'PENDING', count: 2 },
  ]), [
    { status: 'PENDING', image: 2, voice: 0 }, { status: 'READY', image: 0, voice: 440 },
    { status: 'FAILED', image: 267, voice: 79 },
  ]);
  assert.deepEqual(recognitionCounts([]), []);
});
