# SnapBox Web 管理台

React、TypeScript、Vite、Ant Design。后台从 MySQL 查看真实数据；只有 `OWNER` 管理者可看各账号的收纳原文、识别结果和私有附件，以及用户昵称和头像。`VIEWER` 对收纳只能查看汇总，管理端不会返回 OpenID、登录凭据和文件存储路径。

## 本机启动

1. 先按[数据库说明](../snapbox-server/database/README.md)准备数据库，新库只执行一次 [`snapbox-v1.sql`](../snapbox-server/database/snapbox-v1.sql)，已包含后台表。已有库只补缺项；如果只有 `sb_admin_session` 未建，只执行其建表段。
2. 在现有 `snapbox-server/.env` 增加下列设置（不要覆盖原有数据库与微信配置）：

   ```properties
   SNAPBOX_ADMIN_ENABLED=true
   SNAPBOX_ADMIN_COOKIE_SECURE=false
   SNAPBOX_ADMIN_BOOTSTRAP_USERNAME=
   SNAPBOX_ADMIN_BOOTSTRAP_PASSWORD=
   SNAPBOX_RUNTIME_CONFIG_MASTER_KEY=
   SNAPBOX_RUNTIME_CONFIG_SCOPE=local
   ```

   用户名由 3～64 位英文字母、数字、点、下划线或横线组成，大小写不敏感；密码至少 14 字符，UTF-8 不超过 72 字节。主密钥填独立的 32 个随机字节的标准 Base64；Ubuntu 可用 `openssl rand -base64 32` 生成。只在管理表为空时会创建 `OWNER`，看到初始化成功日志后移除引导用户名和密码；后来改这两项**不会重置现有管理员**。主密钥和 Scope 要保留，不能每次重启时重生成。
3. 用 IDEA 启动 `SnapBoxApplication`，或在 `snapbox-server/` 运行 `mvn spring-boot:run`。后端启动不会构建 Web。需要联调管理台时，另开终端用 Node.js 22.18+ 启动 Vite：

   ```powershell
   cd snapbox-admin
   npm ci # 首次安装或依赖锁文件变更时执行
   npm run dev
   ```

   打开 Vite 打印的本地地址，默认 `http://127.0.0.1:5173/`，管理请求代理到 `127.0.0.1:8080`。不创建默认账号，不用微信账号登录后台。

## 构建和部署

在 `snapbox-server` 执行 `mvn clean package`。只有 `package`（或包含打包的 `verify` 等命令）会触发 Web 构建。在 `prepare-package` 阶段清除旧 `dist/` 及仅属 Web 的静态文件，用 `npm ci` 按锁安装依赖，执行类型检查、前端测试和构建，再把新产物同步到 `src/main/resources/static/` 和本次 Maven classes 的 `static/`。打包完成后校验 JAR 内容。依赖下载或构建失败时不会回用旧页面。不提交 `dist/` 和 `node_modules/`。

Windows 如果正在运行 `npm run dev`，请先停止再打包；否则 Vite 的 esbuild 进程可能占用 `node_modules` 内的文件，使 `npm ci` 无法重建依赖。

最终 JAR 同时包含管理页和 API。运行 JAR 后从根路径 `/` 访问；`/settings` 等页面可直接刷新。不需要服务器安装 Node.js。Linux 内置识别 JAR 同时保留识别资源，GitHub Actions 会执行相同前端构建及 JAR 校验。

线上继续使用 [Ubuntu `.env` 模板](../snapbox-server/deploy/ubuntu-24.04-x64/.env.example) 放在 JAR 的工作目录。启用前配置仅限可信网络的 HTTPS 管理入口，并将 `SNAPBOX_ADMIN_COOKIE_SECURE=true`。公开小程序域名只转发已有业务路径，不代理 Web 根页面、静态资源、后台页面路径或 `/admin-api/`。尚未核对反向代理限制时保持 `SNAPBOX_ADMIN_ENABLED=false`。

## 使用

- **界面组件**：按钮、日期、状态和头像使用 Ant Design，通用图标取自 `@ant-design/icons`。登录、退出、发布、回退的即时反馈使用 `App.useApp().message`；需要阅读和处理的错误保留在表单、弹窗或所在区域。
- **表格**：用户、收纳明细、操作审计默认每页 10 条，可切换为 20、50 或 100 条。各字段独立成列，宽度随内容区变化，窄屏自动分行。统计表也使用同一表格样式，超过 10 条时分页。
- **总览 / 用户 / 收纳与占用 / 运行状态**：按北京时间统计。总览可查看区间内保存过收纳的去重人数和文字、图片、录音占比。用户列表不展示用户编号；磁盘可用容量和附件计量是不同口径。
- **收纳明细**：`OWNER` 登录后从侧栏进入，可按标题、正文、备注、昵称、来源、状态和保存日期筛选。打开记录查看原文、标签、提醒、识别结果，或打开原图、播放录音。小程序仍只能查看本人的内容；从公开小程序域名不转发 `/records` 或管理 API。
- **操作审计**：包含管理员查询列表、查看详情、读取原件和缩略图的操作；不记录原文、搜索词或文件路径。请求编号留在后端供排查。
- **登录**：升级后重新登录一次，之后在有效期内重启后端不掉线；主动退出会撤销当前登录，过期后需重新登录。
- **设置**：在同一个面板切换登录与会话、微信与通知、附件与识别、接口诊断和版本历史。小程序有效期默认 7 天，管理台默认 8 小时；发布后仅影响新登录。所有分区共用一份草稿，开关和限额在「预览并发布」后生效。管理员密码二次确认；版本冲突先重新加载，不覆盖其他人的版本。识别暂停只拦新请求，不终止已排队任务。
- **微信配置**：绑定后不能直接换 AppID；可录入同一 AppID 的新 AppSecret。平台连通性检查不发送通知，保存前也会重新校验。凭据加密入库，历史与审计不显示密钥。回退只恢复普通配置，不倒退密钥。
- **运行目录配置**：数据库连接、端口、目录、引擎路径、主密钥和管理入口仍由部署维护，不允许从 Web 写入 `.env` 或执行命令。

完整范围与验收请看[管理后台与运行配置](../docs/15-Web管理后台与运行配置.md)。
