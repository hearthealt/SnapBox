import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const repo = realpathSync(path.join(path.dirname(script), '..', '..'));
function stat(name) { return lstatSync(name, { throwIfNoEntry: false }); }
function within(root, target) {
  const relative = path.relative(root, target);
  return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function same(left, right) { return !path.relative(left, right); }

// 所有删除和复制目标先检查真实路径；不跟随软链接、Windows junction 或其他路径重定向。
function safe(root, target) {
  if (!within(root, target)) throw new Error('生成物路径不在预期的工作区内');
  let current = root;
  const parts = path.relative(root, target).split(path.sep);
  for (const [index, segment] of parts.entries()) {
    current = path.join(current, segment);
    const item = stat(current);
    if (!item) break;
    if (item.isSymbolicLink() || !same(realpathSync(current), current)) throw new Error('生成物路径不能含链接');
    if (index < parts.length - 1 && !item.isDirectory()) throw new Error('生成物父路径不是目录');
  }
  return target;
}
function safeFile(root, target) {
  safe(root, target);
  if (stat(target) && !stat(target).isFile()) throw new Error('应是普通文件');
  return target;
}
function safeDirectory(root, target) {
  safe(root, target);
  if (stat(target) && !stat(target).isDirectory()) throw new Error('应是普通目录');
  return target;
}
function checkedTree(root, directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = safe(root, path.join(directory, entry.name));
    if (entry.isDirectory()) checkedTree(root, full);
    else if (!entry.isFile()) throw new Error('静态资源含非普通文件');
  }
}
export function prepare(root, classes) {
  root = realpathSync(root);
  const backend = path.join(root, 'snapbox-server');
  const target = path.join(backend, 'target');
  const output = path.resolve(backend, classes);
  if (!within(target, output) || path.basename(output) !== 'classes') throw new Error('Maven classes 必须在后端 target 内');
  const project = safeDirectory(root, path.join(root, 'snapbox-admin'));
  const dist = safeDirectory(root, path.join(project, 'dist'));
  const staticRoot = safeDirectory(root, path.join(backend, 'src', 'main', 'resources', 'static'));
  const outputRoot = safeDirectory(root, path.join(output, 'static'));
  const files = [staticRoot, outputRoot].map(dir => safeFile(root, path.join(dir, 'index.html')));
  const dirs = [dist, ...[staticRoot, outputRoot].map(dir => safeDirectory(root, path.join(dir, 'assets')))];
  for (const dir of dirs) if (stat(dir)) checkedTree(root, dir);
  for (const file of files) rmSync(file, { force: true });
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  return { root, project, dist, staticRoot, outputRoot };
}
export function verifyDist({ root, dist }) {
  safeDirectory(root, dist);
  const entries = readdirSync(dist).sort();
  if (entries.join(',') !== 'assets,index.html') throw new Error('dist 只允许 index.html 和 assets/');
  const html = readFileSync(safeFile(root, path.join(dist, 'index.html')), 'utf8');
  const assets = safeDirectory(root, path.join(dist, 'assets'));
  checkedTree(root, assets);
  const refs = [...html.matchAll(/\b(?:src|href)="(\/assets\/[^"?#]+)"/g)].map(match => match[1]);
  if (!refs.some(ref => ref.endsWith('.js'))) throw new Error('缺少编译后的 Web 入口脚本');
  for (const ref of refs) {
    const resource = path.join(dist, ref.slice(1));
    if (!within(assets, resource) || !stat(safeFile(root, resource))) throw new Error('Web 入口引用了不存在的资源');
  }
  return refs;
}
export function stage(plan) {
  verifyDist(plan);
  const { root, dist, staticRoot, outputRoot } = plan;
  // 打包准备阶段已过常规资源复制，必须同步更新本次入包的 classes/static。
  const destinations = [staticRoot, outputRoot];
  for (const directory of destinations) {
    mkdirSync(safeDirectory(root, directory), { recursive: true });
    cpSync(path.join(dist, 'assets'), safeDirectory(root, path.join(directory, 'assets')), { recursive: true, errorOnExist: true, force: false });
  }
  // 两处资源都复制完成后，再写入入口文件。
  for (const directory of destinations) {
    cpSync(path.join(dist, 'index.html'), safeFile(root, path.join(directory, 'index.html')), { errorOnExist: true, force: false });
  }
}
function npm(project, args) {
  // Windows npm 是 .cmd；这里仅传固定的构建命令，不把路径或用户输入拼进命令。
  const options = { cwd: project, stdio: 'inherit', windowsHide: true };
  const result = process.platform === 'win32'
    ? spawnSync(`npm ${args.join(' ')}`, { ...options, shell: true })
    : spawnSync('npm', args, options);
  if (result.error) throw new Error(`无法运行 npm：${result.error.code || result.error.name}`);
  if (result.status !== 0) throw new Error(`npm ${args[0]} 失败（${result.status ?? result.signal}）`);
}
function build(classes) {
  if (!classes) throw new Error('缺少 Maven classes 路径');
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18)) throw new Error('一体构建需要 Node.js 22.18+');
  const plan = prepare(repo, classes);
  const lock = safeFile(repo, path.join(plan.project, 'package-lock.json'));
  if (!stat(lock)) throw new Error('缺少 Web 依赖锁文件 package-lock.json');
  npm(plan.project, ['ci', '--prefer-offline', '--no-audit', '--no-fund']);
  npm(plan.project, ['run', 'typecheck']);
  npm(plan.project, ['test']);
  npm(plan.project, ['run', 'build']);
  stage(plan);
  console.log('Web 已构建，入口和哈希资源已同步到源码及 Maven 输出的 static/ 根目录。');
}
function verifyJar(jarFile) {
  if (!jarFile || !stat(jarFile)?.isFile()) throw new Error('未找到完成打包的 JAR');
  const built = { root: repo, dist: path.join(repo, 'snapbox-admin', 'dist') };
  const refs = verifyDist(built);
  const jarName = process.platform === 'win32' ? 'jar.exe' : 'jar';
  const jar = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', jarName) : jarName;
  const entries = new Set(execFileSync(jar, ['tf', jarFile], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).split(/\r?\n/));
  const prefix = 'BOOT-INF/classes/static';
  if (!entries.has(`${prefix}/index.html`) || refs.some(ref => !entries.has(prefix + ref))) {
    throw new Error('JAR 缺少 Web 入口或其引用资源');
  }
  for (const relative of readdirSync(path.join(built.dist, 'assets'), { recursive: true })) {
    if (!stat(path.join(built.dist, 'assets', relative))?.isFile()) continue;
    if (!entries.has(`${prefix}/assets/${relative.split(path.sep).join('/')}`)) throw new Error('JAR 缺少已构建的页面资源');
  }
  for (const name of entries) {
    if (name.startsWith(`${prefix}/admin/`)) throw new Error('Web 产物不能放在 static/admin/');
    if (name.startsWith(`${prefix}/assets/`) && !name.endsWith('/') && !stat(path.join(built.dist, name.slice(prefix.length)))) {
      throw new Error('JAR 含本次构建之外的 Web 静态文件');
    }
  }
  console.log('一体 JAR 已包含 static/index.html 及其资产。');
}
if (process.argv[1] && same(path.resolve(process.argv[1]), script)) {
  try { if (process.argv[2] === '--verify-jar') verifyJar(process.argv[3]); else build(process.argv[2]); }
  catch (error) { console.error(`Web 构建失败：${error.message}`); process.exitCode = 1; }
}
