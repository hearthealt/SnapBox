const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, statSync, readFileSync, readdirSync } = require('node:fs');
const { join, resolve, relative, sep } = require('node:path');

const project = resolve(__dirname, '..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
// 验证新克隆的公开模板；测试不依赖真实 AppID 或本机开发工具配置。
const config = readJson(join(project, 'project.config.example.json'));
const root = resolve(project, config.miniprogramRoot);
const app = readJson(join(root, 'app.json'));
const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((file) => file.isFile())
  .map((file) => join(file.parentPath, file.name));

function fileAt(from, path) {
  const target = path.startsWith('/') ? resolve(root, `.${path}`) : resolve(from, path);
  assert.ok(target.startsWith(root + sep), `路径必须在小程序源码根目录内：${path}`);
  assert.ok(existsSync(target) && statSync(target).isFile(), `缺少文件 ${relative(root, target)}`);
  return target;
}

function checkUnit(route) {
  for (const ext of ['json', 'wxml', 'wxss', 'ts']) fileAt(root, `/${route}.${ext}`);
}

function rule(path, selector) {
  const source = readFileSync(fileAt(root, path), 'utf8');
  const body = source.split(`${selector} {`)[1]?.split('}')[0];
  assert.ok(body, `${path} 缺少 ${selector}`);
  return Object.fromEntries(body.split(';').filter((pair) => pair.includes(':')).map((pair) => pair.split(':').map((part) => part.trim())));
}

test('工程入口、原生 Tab 与每个页面文件都可解析', () => {
  assert.equal(config.appid, 'touristappid');
  assert.equal(config.compileType, 'miniprogram');
  assert.ok(config.setting.useCompilerPlugins.includes('typescript'));
  assert.equal(new Set(app.pages).size, app.pages.length);
  assert.equal(app.pages[0], 'pages/index/index');
  for (const route of app.pages) checkUnit(route);
  for (const file of ['app.ts', 'app.wxss', app.sitemapLocation]) fileAt(root, file);
  assert.deepEqual(app.tabBar.list.map(({ pagePath }) => pagePath), ['pages/index/index', 'pages/records/index', 'pages/mine/index']);
  for (const item of app.tabBar.list) {
    assert.ok(app.pages.includes(item.pagePath));
    fileAt(root, item.iconPath);
    fileAt(root, item.selectedIconPath);
  }
});

test('自定义组件、模板引用和本地素材完整；不打包手动广告', () => {
  const nativeTags = new Set(['block', 'view', 'text', 'image', 'button', 'input', 'textarea', 'form', 'picker', 'switch', 'scroll-view', 'page-container']);
  const units = files.filter((path) => path.endsWith('.wxml'));
  for (const file of units) {
    const prefix = relative(root, file).split(sep).join('/').replace(/\.wxml$/, '');
    const unit = readJson(file.replace(/\.wxml$/, '.json'));
    if (prefix.startsWith('pages/')) assert.ok(app.pages.includes(prefix), `未注册页面 ${prefix}`);
    if (prefix.startsWith('components/')) assert.equal(unit.component, true);
    const registrations = { ...app.usingComponents, ...unit.usingComponents };
    for (const name of Object.values(registrations)) {
      assert.ok(name.startsWith('/components/'), `意外的组件路径 ${name}`);
      checkUnit(name.slice(1));
      assert.equal(readJson(fileAt(root, `${name}.json`)).component, true);
    }
    const markup = readFileSync(file, 'utf8');
    for (const [, tag] of markup.matchAll(/<([a-z][a-z0-9-]*)(?=[\s/>])/g)) {
      assert.ok(nativeTags.has(tag) || Object.hasOwn(registrations, tag), `${prefix} 的 <${tag}> 未声明`);
    }
    for (const [, path] of markup.matchAll(/\bsrc="(\/assets\/[^"{}]+)"/g)) fileAt(root, path);
    for (const [, name] of markup.matchAll(/<sb-icon\b[^>]*\bname="([a-z][a-z0-9-]+)"/g)) fileAt(root, `/assets/icons/${name}.png`);
  }
  for (const file of files.filter((path) => path.endsWith('.ts'))) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /\b(?:adUnitId|createInterstitialAd|createRewardedVideoAd)\b/);
    for (const [, route] of source.matchAll(/['"`]\/(pages\/[a-z-]+\/[a-z-]+)(?=['"`?\x24])/g)) {
      assert.ok(app.pages.includes(route), `${relative(root, file)} 跳往不存在的页面 ${route}`);
    }
  }
});

test('我的及管理页绕开微信按钮的默认固定宽度', () => {
  const sheet = fileAt(root, 'styles/manage.wxss');
  const css = readFileSync(sheet, 'utf8');
  assert.match(css, /button\.manage-row\s*\{[^}]*\bmin-width:\s*100%;/);
  assert.match(css, /button\.manage-action\s*\{[^}]*\bwidth:\s*auto;[^}]*\bmin-width:\s*44px;/);
  for (const page of ['mine', 'settings']) {
    const route = `pages/${page}/index`;
    const styles = readFileSync(fileAt(root, `${route}.wxss`), 'utf8');
    const imported = styles.match(/@import\s+"([^"]+)"/)?.[1];
    assert.ok(imported, `${route} 未引入管理页的共用样式`);
    assert.equal(resolve(root, 'pages', page, imported), sheet);
    const markup = readFileSync(fileAt(root, `${route}.wxml`), 'utf8');
    assert.match(markup, /class="sheet manage-panel[ "]/);
    for (const [button] of markup.matchAll(/<button\b[^>]*class="[^"\r\n]*\bmanage-[^>]*>/g)) {
      assert.match(button, /\bsize="mini"/, `${route} 按钮未退出默认宽度预设`);
      assert.match(button, /class="[^"]*\bmanage-(?:row|action)\b/, `${route} 按钮未指定整行或行内尺寸`);
    }
  }
});

test('所有原生按钮都明确退出 v2 固定宽度，隔离组件也加载对应样式', () => {
  const shared = fileAt(root, 'styles/controls.wxss');
  const reset = readFileSync(shared, 'utf8');
  assert.doesNotMatch(reset, /\[disabled\]/, '组件共用样式不能导入不受支持的属性选择器');
  assert.match(reset, /\.sb-button\.sb-button\s*\{[^}]*\bwidth:\s*auto;[^}]*\bmargin:\s*0;/);
  for (const file of files.filter((path) => path.endsWith('.wxml'))) {
    const unit = relative(root, file);
    const buttons = [...readFileSync(file, 'utf8').matchAll(/<button\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/g)];
    let usesShared = false;
    for (const [button] of buttons) {
      assert.match(button, /\bsize="mini"/, `${unit} 有按钮会回退为 184px`);
      const classes = button.match(/\bclass="([^"]*)"/)?.[1] || '';
      assert.match(classes, /^(?:sb-button|manage-row|manage-action)\b/, `${unit} 按钮缺少样式入口`);
      usesShared ||= classes.startsWith('sb-button');
    }
    if (usesShared) {
      const css = readFileSync(file.replace(/\.wxml$/, '.wxss'), 'utf8');
      const sheet = css.match(/@import\s+"([^"]*\/controls\.wxss)"/)?.[1];
      assert.ok(sheet, `${unit} 未导入按钮重置`);
      assert.equal(resolve(file, '..', sheet), shared);
    }
  }
});

test('首页预留小屏操作宽度，收纳新建按钮保持圆形', () => {
  const home = 'pages/index/index.wxss';
  const send = rule(home, '.sb-button.send');
  const create = rule('pages/records/index.wxss', '.sb-button.create');
  for (const button of [send, create]) {
    assert.equal(button.width, button.height);
    assert.equal(button['min-width'], button['min-height']);
    assert.equal(button['border-radius'], '50%');
  }
  assert.equal(create.position, 'fixed');
  const bar = rule(home, '.capture-bar');
  assert.equal(bar.display, 'flex');
  const homeMarkup = readFileSync(fileAt(root, 'pages/index/index.wxml'), 'utf8');
  const captureBar = homeMarkup.match(/<view class="capture-bar">([\s\S]*?)<\/view>/)?.[1];
  assert.ok(captureBar);
  assert.deepEqual([...captureBar.matchAll(/class="sb-button capture-action"[^>]*bindtap="([^"]+)"/g)].map((match) => match[1]),
    ['captureImage', 'paste', 'captureVoice']);
  assert.doesNotMatch(captureBar, /abandonRetry/);
  assert.match(homeMarkup, /class="sb-button api-inline retry-action"[^>]*bindtap="abandonRetry"/);
  const mineMarkup = readFileSync(fileAt(root, 'pages/mine/index.wxml'), 'utf8');
  assert.match(mineMarkup, /wx:for="\{\{menuItems\}\}"[^>]*class="manage-row"[^>]*bindtap="openMenu"/);
  assert.match(mineMarkup, /<\/view>\s*<button wx:if="\{\{signedIn \|\| recovery === 'retry'\}\}" class="sb-button profile-logout"[^>]*bindtap="logout"/);
  for (const viewport of [320, 360, 375, 430]) {
    const px = (value) => parseFloat(value) * (value.endsWith('rpx') ? viewport / 750 : 1);
    const content = viewport - 2 * px(rule('app.wxss', '.screen').padding.split(' ')[1]);
    const inset = 2 * px(rule(home, '.capture').padding.split(' ')[1]);
    const tool = rule(home, '.sb-button.capture-action');
    const guest = rule('styles/api.wxss', '.sb-button.api-primary');
    const loginWidth = 4 * px(guest['font-size']) + 2 * px(guest.padding.split(' ')[1]);
    const primary = Math.max(px(send.width), px(send['min-width']), loginWidth);
    const required = 3 * (Math.max(px(tool.width), px(tool['min-width'])) + px(bar.gap)) + primary;
    assert.ok(required <= content - inset, `${viewport}px 时图片、粘贴、语音与登录/保存不可互相挤出`);
  }
});

test('详情底部操作在窄屏可点，内容不会被遮挡，图片两列不会因取整换行', () => {
  const detail = 'pages/records/detail';
  const markup = readFileSync(fileAt(root, `${detail}.wxml`), 'utf8');
  const actions = markup.match(/<view class="action-bar">([\s\S]*?)<\/view>/)?.[1];
  assert.ok(actions);
  const handlers = [...actions.matchAll(/bindtap="([a-zA-Z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(handlers, ['copyEntry', 'share', 'favorite', 'edit', 'menu']);
  assert.match(markup, /layout="\{\{record.attachmentLayout\}\}" bind:open="openMedia"/);
  const dock = rule(`${detail}.wxss`, '.action-bar');
  const spacer = rule(`${detail}.wxss`, '.detail-page.has-action-bar');
  const button = rule(`${detail}.wxss`, '.sb-button.detail-action');
  assert.equal(dock.position, 'fixed');
  assert.match(dock['padding-bottom'], /env\(safe-area-inset-bottom\)/);
  assert.match(spacer['padding-bottom'], /env\(safe-area-inset-bottom\)/);
  const gutter = parseFloat(dock.padding);
  const reservedHeight = Number(spacer['padding-bottom'].match(/calc\((\d+)px/)?.[1]);
  assert.ok(reservedHeight > parseFloat(button['min-height']) + 2 * gutter + 1);
  assert.ok(parseFloat(button['min-width']) >= 44 && parseFloat(button['min-height']) >= 44);
  const attachments = 'components/attachment-strip/index.wxss';
  const gap = rule(attachments, '.gallery').gap;
  const tile = rule(attachments, '.gallery .media-tile').width;
  assert.equal(rule(attachments, '.gallery-cover .media-tile').width, '100%');
  for (const width of [320, 360, 375, 430]) {
    // 开发者工具会对每个 rpx 值取整，不能按理想的浮点比例估算侧边距和间隙。
    const px = (value) => value.endsWith('rpx') ? Math.floor(parseFloat(value) * width / 750) : parseFloat(value);
    const available = width - 2 * px(dock.padding.split(' ')[1]);
    assert.ok(handlers.length * px(button['min-width']) + (handlers.length - 1) * px(dock.gap) <= available, `${width}px：底部按钮必须保持一行`);
    const halfGap = tile.match(/^calc\(50% - ([0-9.]+(?:rpx|px))\)$/)?.[1];
    assert.ok(halfGap && px(gap) <= 2 * px(halfGap), `${width}px：双列缩略图必须保持同一行`);
  }
});

test('收纳筛选和提醒用独立底部弹层；窄屏能完整显示类型与收藏', () => {
  const records = 'pages/records/index';
  const markup = readFileSync(fileAt(root, `${records}.wxml`), 'utf8');
  const kinds = [...markup.matchAll(/data-kind="(type|status|tag)" bindtap="openFilter"/g)].map(match => match[1]);
  assert.deepEqual(kinds, ['type', 'status', 'tag']);
  assert.match(markup, /<page-container[^>]+position="bottom"[^>]+bind:clickoverlay="closeFilter"/);
  assert.match(markup, /class="tag-options" scroll-y="\{\{true\}\}"/);
  assert.match(markup, /layout="\{\{current.contentType === 6 \? 'gallery' : 'catalog'\}\}"/);
  const detail = readFileSync(fileAt(root, 'pages/records/detail.wxml'), 'utf8');
  assert.match(detail, /<\/view>\s*<page-container[^>]+position="bottom"[\s\S]*<reminder-form[^>]+bind:submit="saveReminder"/);
  assert.match(rule('styles/panel.wxss', '.panel-body')['padding-bottom'], /env\(safe-area-inset-bottom\)/);
  const trigger = rule(`${records}.wxss`, '.sb-button.filter-trigger');
  const star = rule(`${records}.wxss`, '.sb-button.favorite-filter');
  const strip = rule(`${records}.wxss`, '.filter-strip');
  const value = rule(`${records}.wxss`, '.filter-value');
  assert.ok(parseFloat(trigger['min-height']) >= 44 && parseFloat(star['min-height']) >= 44);
  for (const width of [320, 360, 375, 430]) {
    const px = (v) => v.endsWith('rpx') ? Math.max(1, Math.floor(parseFloat(v) * width / 750)) : parseFloat(v);
    const screen = width - 2 * px(rule('app.wxss', '.screen').padding.split(' ')[1]);
    const cell = (screen - px(star.width) - 3 * px(strip.gap)) / kinds.length;
    const text = cell - 2 * (px(trigger.padding.split(' ')[1]) + px(trigger.border.split(' ')[0])) - px(trigger.gap) - px('22rpx');
    assert.ok(text >= 4 * px(value['font-size']), `${width}px 时类型的四字选项不应截断`);
  }
});

test('详情提醒区整行可编辑，窄屏可同时放下时间和最长的微信状态', () => {
  const path = 'pages/records/detail';
  const markup = readFileSync(fileAt(root, `${path}.wxml`), 'utf8');
  assert.match(markup, /class="sb-button reminder-row[^>]+bindtap="openReminder"[^>]+aria-label=/);
  assert.match(markup, /class="reminder-source">站内提醒/);
  assert.match(markup, /class="reminder-delivery delivery-\{\{record.wechatReminderStatus\}\}"/);
  assert.equal(readJson(fileAt(root, `${path}.json`)).enablePullDownRefresh, true);
  const row = rule(`${path}.wxss`, '.sb-button.reminder-row');
  const icon = rule(`${path}.wxss`, '.reminder-icon');
  const badge = rule(`${path}.wxss`, '.reminder-delivery');
  assert.ok(parseFloat(row['min-height']) >= 44);
  const rpx = parseFloat;
  const fixed = 2 * rpx(rule('app.wxss', '.screen').padding.split(' ')[1])
    + 2 * rpx(rule(`${path}.wxss`, '.detail-reminder').margin.split(' ')[1])
    + 2 * rpx(row.padding.split(' ')[1]) + 3 * rpx(row.gap) + rpx(icon.width) + 24
    + 2 * rpx(badge.padding.split(' ')[1]) + 7 * rpx(badge['font-size']);
  const time = rpx(rule(`${path}.wxss`, '.reminder-time')['font-size']);
  // 320px 宽时，保守按 8 个整字宽估算完整时间，再计入外边框。
  assert.ok((fixed + 8 * time) * 320 / 750 + 2 <= 320);
});

test('微信资料由原生选填；游客保留捕获区和真实收纳空态', () => {
  const profile = readFileSync(fileAt(root, 'pages/account/index.wxml'), 'utf8');
  assert.match(profile, /<form bindsubmit="confirm" wx:else>/);
  assert.match(profile, /open-type="chooseAvatar" bindchooseavatar="chooseAvatar"/);
  assert.match(profile, /name="nickname" type="nickname"/);
  assert.match(profile, /form-type="submit"/);
  const home = readFileSync(fileAt(root, 'pages/index/index.wxml'), 'utf8');
  assert.match(home, /<textarea class="capture-text"/);
  assert.match(home, /登录保存/);
  const inbox = readFileSync(fileAt(root, 'pages/records/index.wxml'), 'utf8');
  assert.match(inbox, /wx:if="\{\{!authenticated\}\}" class="sheet guest-inbox"/);
  assert.match(inbox, /bindtap="capture"[^>]*>先记一条/);
  // 恢复登录只影响账号页资料，不应禁用各 Tab 的账号页入口。
  const mine = readFileSync(fileAt(root, 'pages/mine/index.wxml'), 'utf8');
  for (const markup of [home, inbox, mine]) {
    const entry = markup.match(/<button\b[^>]*bindtap="(?:login|account)"[^>]*>/)?.[0];
    assert.ok(entry, '缺少账号页入口');
    assert.doesNotMatch(entry, /disabled="[^"]*recovery/);
  }
});

test('管理路由已注册；小程序包不含示例素材，且只有登录凭证能落缓存', () => {
  assert.equal(existsSync(join(root, 'assets/demo')), false);
  assert.equal(existsSync(join(root, 'data/runtime.ts')), false);
  for (const route of ['tags', 'reminders', 'trash']) assert.ok(app.pages.includes(`pages/${route}/index`));
  for (const file of files.filter((path) => /\.(?:ts|wxml|wxss|json)$/.test(path))) {
    const source = readFileSync(file, 'utf8');
    if (file !== join(root, 'state', 'session-cache.ts')) assert.doesNotMatch(source, /[gs]etStorageSync|removeStorageSync/, relative(root, file));
    assert.doesNotMatch(source, /资产演示|\/assets\/demo\/|demoSnapshot|snapbox\.records\.v1|本机保存|清除本机收纳|local-(?:alice|bob)/,
      `${relative(root, file)} 仍包含测试数据或本机保存入口`);
  }
  assert.equal(config.setting.urlCheck, true);
});
