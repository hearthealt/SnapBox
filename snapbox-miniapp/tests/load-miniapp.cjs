const { registerHooks } = require('node:module');
const { resolve, sep, extname } = require('node:path');
const { pathToFileURL } = require('node:url');

const packageUrl = pathToFileURL(resolve(__dirname, '..') + sep);
const root = new URL('miniprogram/', packageUrl);
registerHooks({
  resolve(specifier, context, nextResolve) {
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

module.exports = { load };
