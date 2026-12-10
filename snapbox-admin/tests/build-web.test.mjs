import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, stage } from '../../snapbox-server/tools/build-web.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(fileURLToPath(new URL('../.build-test-', import.meta.url)));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (name, body = 'fixture') => {
    const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body);
  };
  return { root, put };
}
test('重复构建只移除前端产物，并在 static 根目录暂存这次构建', (t) => {
  const { root, put } = fixture(t);
  const resources = 'snapbox-server/src/main/resources/static/';
  const classes = 'snapbox-server/target/bundled-linux-x64/classes/static/';
  put(resources + 'index.html'); put(resources + 'assets/old.js'); put(resources + 'robots.txt');
  put(classes + 'index.html'); put(classes + 'assets/old.js'); put(classes + 'other.txt');
  put('snapbox-server/target/bundled-linux-x64/staged-resources/linux-x64.zip'); put('snapbox-admin/dist/old.js');
  const plan = prepare(root, 'target/bundled-linux-x64/classes');
  for (const item of [resources + 'index.html', resources + 'assets/old.js', classes + 'assets/old.js', classes + 'index.html', 'snapbox-admin/dist']) {
    assert.equal(fs.existsSync(path.join(root, item)), false);
  }
  for (const item of [resources + 'robots.txt', classes + 'other.txt', 'snapbox-server/target/bundled-linux-x64/staged-resources/linux-x64.zip']) {
    assert.equal(fs.readFileSync(path.join(root, item), 'utf8'), 'fixture');
  }
  put('snapbox-admin/dist/index.html', '<div id="root"></div><script type="module" src="/assets/current.js"></script>');
  put('snapbox-admin/dist/assets/current.js', 'export {}');
  stage(plan);
  assert.equal(fs.readFileSync(path.join(root, resources, 'assets/current.js'), 'utf8'), 'export {}');
  assert.equal(fs.existsSync(path.join(root, resources, 'index.html')), true);
  assert.equal(fs.existsSync(path.join(root, resources, 'admin')), false);
});
test('拒绝错误 classes 路径与缺失资源，不复制旧网页', (t) => {
  const { root, put } = fixture(t);
  put('snapbox-admin/dist/index.html');
  assert.throws(() => prepare(root, '../classes'), /target/);
  const plan = prepare(root, 'target/classes');
  put('snapbox-admin/dist/index.html', '<script src="/assets/missing.js"></script>');
  put('snapbox-admin/dist/assets/other.js');
  assert.throws(() => stage(plan), /不存在/);
  assert.equal(fs.existsSync(path.join(plan.staticRoot, 'index.html')), false);
});
