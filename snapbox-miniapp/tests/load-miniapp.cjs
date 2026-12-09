const { registerHooks } = require('node:module');
const { resolve, sep, extname } = require('node:path');
const { pathToFileURL } = require('node:url');

const packageUrl = pathToFileURL(resolve(__dirname, '..') + sep);
const root = new URL('miniprogram/', packageUrl);
registerHooks({
  resolve(specifier, context, nextResolve) {
    // 单元测试使用空模板，不依赖联调机的私有地址，也不需要复制 IDE 配置。
    if (specifier === './local-api' && context.parentURL?.startsWith(new URL('config/api.ts', root).href)) {
      return nextResolve(new URL('local-api.example.ts', packageUrl).href, context);
    }
    // 开发者工具可解析无后缀的 TS 导入；Node 测试补全源码后缀。
    if (context.parentURL?.startsWith(packageUrl.href) && /^\.{1,2}\//.test(specifier) && !extname(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

let instance = 0;
function load(relative, fresh = false) {
  const url = new URL(relative, root);
  if (fresh) url.searchParams.set('instance', String(++instance));
  return import(url.href);
}

async function mountLogin(page) {
  let options;
  global.Component = (definition) => { options = definition; };
  try { await load('components/wechat-login/index.ts', true); }
  finally { delete global.Component; }
  const panel = { ...options.methods, data: structuredClone(options.data),
    setData(patch) { Object.assign(this.data, patch); },
    show() { options.pageLifetimes.show.call(this); },
    hide() { options.pageLifetimes.hide.call(this); },
    detach() { options.lifetimes.detached.call(this); },
  };
  options.lifetimes.attached.call(panel);
  page.selectComponent = (selector) => selector === '#wechat-login' ? panel : null;
  return panel;
}

module.exports = { load, mountLogin };
