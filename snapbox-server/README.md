# SnapBox 后端 · 1.0.0

当前接口：[OpenAPI](openapi-v1.yaml) / [中文接口契约](../docs/05-API接口契约.md)。当前数据库：[全量 SQL](database/snapbox-v1.sql) / [初始化与升级](database/README.md)。后端不提供演示登录；微信换码替身只在测试使用。

## 本机运行

1. 准备 Java 21、Maven 3.9.x、MySQL 8。全新库只执行一次 [全量 SQL](database/snapbox-v1.sql)，包含小程序和 Web 管理后台。已有库按[升级说明](database/README.md#现有环境不重复导入全量-sql)补齐缺项，不重跑全量 SQL。
2. 若尚无 `snapbox-server/.env`，复制 `.env.example` 后填自己的配置：

   | 配置 | 用途 |
   |---|---|
   | `SNAPBOX_PROFILE` | 本机通常为 `local`；对外环境单独注入配置 |
   | `SNAPBOX_SERVER_ADDRESS` / `SNAPBOX_SERVER_PORT` | 本机默认 `127.0.0.1:8080` |
   | `SNAPBOX_DB_URL` / `SNAPBOX_DB_USER` / `SNAPBOX_DB_PASSWORD` | 运行账号与实际 MySQL 库；不要用 root 启动应用 |
   | `SNAPBOX_WECHAT_APP_ID` / `SNAPBOX_WECHAT_APP_SECRET` | 相同小程序的真实登录凭据；只在服务端设置 |
   | `SNAPBOX_CURSOR_SECRET` | `test`/`prod` 用 32–64 随机字节的标准 Base64 字符串；本机可用临时密钥 |
   | `SNAPBOX_MEDIA_DIR` | 私有文件目录；留空默认 `snapbox-server/media-data/` |
   | `SNAPBOX_OCR_EXECUTABLE` | 可选覆盖；内置 JAR 自带 OCR 和中英文语言包，普通 JAR 默认读 `recognition-runtime/windows-x64/tesseract/tesseract.exe` |
   | `SNAPBOX_FFMPEG_EXECUTABLE` / `SNAPBOX_WHISPER_EXECUTABLE` / `SNAPBOX_WHISPER_MODEL` | 可选覆盖；内置 JAR 自带 FFmpeg、Whisper 和多语言模型，普通 JAR 可使用下载脚本生成的相对路径，见[目录说明](recognition-runtime/README.md) |
   | `SNAPBOX_RECOGNITION_CACHE_DIR` | 仅内置 JAR：缓存解包位置，默认当前工作目录下 `.snapbox-recognition/`；不用公网媒体目录 |
   | `SNAPBOX_WECHAT_REMINDERS_ENABLED` / `SNAPBOX_WECHAT_REMINDER_TEMPLATE_ID` / `SNAPBOX_WECHAT_REMINDER_TARGET_STATE` | 可选微信提醒；默认关闭，按[提醒专项](../docs/08-提醒与微信订阅消息.md)配置 |

   `.env` 每行 `KEY=value`，不加 `export` 或引号。已有文件不要覆盖。环境变量可以覆盖 `.env`，改完重启；生产部署中凭据不随源码或小程序发布。
3. **OpenIDEA/IDEA** 直接运行 `src/main/java/com/snapbox/SnapBoxApplication.java`。工作目录用 SnapBox 根目录或 `snapbox-server/`，应用会各自尝试 `./snapbox-server/.env` 和 `./.env`，二者都有时 `./.env` 优先。
4. 启动后检查 `GET /healthz`（默认 `http://127.0.0.1:8080/healthz`）。返回 `{"status":"UP"}` 表示可读取当前 10 张小程序业务表及必需字段；不代表微信换码或通知已通过真机验证。若要局域网真机调试，只在本机 `.env` 改为 WLAN IPv4 并重启，用该 IP 替代 `127.0.0.1`。如果 OpenIDEA 启动配置另外设置了 `SNAPBOX_SERVER_ADDRESS`，环境变量会覆盖 `.env`。

也可在 `snapbox-server/` 运行：

```powershell
mvn spring-boot:run
# 或构建并运行发布产物
mvn verify
java -jar target/snapbox-server-1.0.0.jar
```

## Windows x64 内置识别 JAR

在构建机准备好 `recognition-runtime/` 的引擎、DLL、语言包及模型后，从仓库根目录运行：

```powershell
& .\snapbox-server\tools\package-recognition.ps1
```

成品是 `snapbox-server/target/bundled/snapbox-server-1.0.0-windows-x64.jar`。把它复制到目标机器，在目标工作目录放置自己的 `.env`，然后运行 `java -jar .\snapbox-server-1.0.0-windows-x64.jar`。目标仍需 Java 21 x64、MySQL 8 和私有媒体目录；识别不用再安装引擎或下载安装模型。若曾手填 `SNAPBOX_*_EXECUTABLE` 或 `SNAPBOX_WHISPER_MODEL`，使用内置默认时删去旧路径。

首次启动校验并自动解包，后续重启复用。普通 `mvn verify` 的 JAR 保持不带引擎；Ubuntu 服务器请用下节的包，不能执行 Windows 包里的 `.exe`。磁盘及迁移检查见[运行目录说明](recognition-runtime/README.md#构建和运行内置-jar)。

## Ubuntu 24.04 x64 内置识别 JAR

使用 [GitHub Actions 或 Ubuntu 构建脚本](recognition-runtime/README.md#构建-ubuntu-2404-x64-内置-jar) 生成 `snapbox-server-<版本>-linux-x64.jar`，不动 Windows 开发包。GitHub Actions 每次打包生成独立版本，可配置 [SSH 自动上传到待发布目录](deploy/ubuntu-24.04-x64/README.md)，不会自动切换或重启。安装引擎和编译只在构建机做，目标服务器第一次启动校验解包，不联网取识别文件。

把 [Ubuntu 生产 `.env` 模板](deploy/ubuntu-24.04-x64/.env.example) 复制到服务器 JAR 同目录，重命名为 `.env`，填好 MySQL、微信登录凭据和游标签名密钥。内置 JAR 不填 `SNAPBOX_*_EXECUTABLE` 或 `SNAPBOX_WHISPER_MODEL`；这些是外部引擎的覆盖项，不是启动时自动回填的配置。先 `cd` 到 JAR 所在目录，再执行 `java -jar snapbox-server-1.0.0-linux-x64.jar`（将示例文件名替换为实际版本）；`systemd` 使用同一 `WorkingDirectory`。详见 [Ubuntu 部署](recognition-runtime/README.md#部署-ubuntu-2404-x64-内置-jar)。

## Web 管理台与一体打包

- 新库执行全量 SQL 后已包含后台表，已有库先按[升级说明](database/README.md#现有环境不重复导入全量-sql)核对后台表。在运行目录 `.env` 设置 `SNAPBOX_ADMIN_ENABLED=true` 并初始化管理员。HTTP 联调时仅本机设置 `SNAPBOX_ADMIN_COOKIE_SECURE=false`；线上使用 HTTPS 和访问限制。
- IDEA 直接启动、`mvn spring-boot:run` 和 `mvn test` 都不会构建 Web，无需安装 Node.js 或设置跳过参数。开发管理台时另开终端启动 Vite。
- 发布打包时在构建机安装 Node.js 22.18+ 和 npm，再执行 `mvn clean package`。Maven 在 `prepare-package` 清理并构建 `../snapbox-admin`，把新产物同步到源码及本次 Maven 输出的 `static/` 根目录，最后校验 JAR。应用访问根路径 `/`，**不加 `/admin/`**。Ubuntu 内置识别包沿用同一流程，服务器运行时不需要 Node.js。
- 发布包不要设置 `-Dsnapbox.web.skip=true`，以免跳过 Web 构建和 JAR 内容校验。
- [本地启动、初始化及部署步骤](../snapbox-admin/README.md) · [管理 API](openapi-admin-v1.yaml) · [配置范围与上线验收](../docs/15-Web管理后台与运行配置.md)。

## 后端分层

```text
src/main/java/com/snapbox/
  controller/          # HTTP 参数、调用服务、包装响应
  service/             # 业务接口
  service/impl/        # 事务、规则校验、收纳、认证、后台任务
  mapper/              # MyBatis 查询与写入
  entity/              # 数据库行与入库参数
  dto/                 # 对外请求与响应
  security/            # Bearer 会话、令牌与账号范围
  integration/wechat/      # 微信换码、订阅消息和配置
  integration/recognition/ # Tesseract、FFmpeg 与 whisper.cpp 本机执行适配
  storage/             # 私有文件及相对路径
  config/              # Web 拦截、请求限制和错误定位
src/main/resources/application.yml  # 环境与应用配置
src/test/                           # 合成数据和接口、数据库回归
database/snapbox-v1.sql               # 唯一建库 SQL，仅用于空库
```

服务端根据会话决定记录归属，不信任客户端指定的账号。图片和语音先暂存再随记录事务绑定；数据库保存媒体相对路径，并在附件行里保存 OCR/转写状态及派生文本。`/api/v1` 接口的 `X-Request-Id` 可用于定位后台日志，但不要发送真实换码凭证、令牌、OpenID 或原始上游响应。

## 收纳备份与恢复

`GET /api/v1/backup` 下载账号的 ZIP，`POST /api/v1/backup/restore` 接收 `multipart/form-data` 的 `file`。服务端限制 ZIP 文件及累计解包数据各 768 MiB，不以条数限制；恢复仍检查目标账号的标签与媒体配额。部署时保证临时磁盘空间、反向代理请求体大小和较长处理超时。ZIP 是收纳级备份，不替代 MySQL 与媒体目录的灾备。完整范围见[备份与恢复](../docs/14-备份与恢复.md)。

## 常见排查

- `healthz` 失败：检查 `.env` 工作目录、MySQL 账号、密码和迁移版本。`using password: NO` 多数是密码未配置或启动时没加载到。
- 健康检查通过但登录 `50300`：根据响应 `requestId` 查 `微信换码失败`。`missing_credentials` 表示后端没加载凭据；`transport` 检查去微信的网络；`upstream_errcode` 看数字错误码；`response_*` 检查上游 JSON 和网络代理。
- 真机无法加载：开发版先按[局域网联调](../snapbox-miniapp/README.md#真机局域网联调)从手机访问 `/healthz`，手机的 `127.0.0.1` 不是电脑；体验与正式版检查 HTTPS 源站和小程序后台合法域名。
- 提醒站内可见但微信不发：如果日志是 `微信提醒获取访问凭据失败`，先看 `reason`、`detail`、`wxCode` 排查后端取凭据；已取得凭据后再检查模板 ID、当次订阅授权和目标版本。见[提醒联调排错](../docs/08-提醒与微信订阅消息.md#5-openidea-本地联调排错)。

## 验证与发布

- `mvn verify` 验证 API 路由、规则、签名游标、微信适配器等；不自动请求真实微信。
- 要运行真实 MySQL 集成测试，提供 `SNAPBOX_IT_DB_URL=jdbc:mysql://127.0.0.1:<端口>/snapbox_it_<十六进制>`（不附加连接参数）、`SNAPBOX_IT_DB_USER`、`SNAPBOX_IT_DB_PASSWORD`。测试只在全新空库加载 `database/snapbox-v1.sql`，不允许连接业务库；登录和微信送达走测试替身。测试只创建合成内容，数据库和附件均与业务环境隔离。
- `TextApiMySqlTest` 会启动仅绑定本机的随机端口，除了原有的功能回归，还通过 TCP/HTTP 覆盖 `openapi-v1.yaml` 的全部操作并打印耗时（读接口多次采样，写接口主要验证功能）。测试不走线上域名和真实微信；[线上慢接口排查](../docs/11-开发测试与发布运维.md#5-全链路接口耗时)需另测。
- `WebAdminMySqlTest` 另用全新空库，提供 `SNAPBOX_ADMIN_IT_DB_URL`、`SNAPBOX_ADMIN_IT_DB_USER`、`SNAPBOX_ADMIN_IT_DB_PASSWORD`（同样限制本机 `snapbox_it_<hex>`）；同样只运行 `database/snapbox-v1.sql`，验证真实 HTTP 会话、会话持久化与到期、统计、发布、回退和小程序兼容。不要把两个测试套件指向同一个空库。
- 本机引擎测试：给 `SNAPBOX_IT_OCR_EXECUTABLE` 指定 Tesseract 路径，`mvn verify` 会用生成的图片实际识别。语音真实引擎测试需 FFmpeg、whisper-cli、多语言模型和合成/公开 MP3，详见[识别专项](../docs/06-内容识别与搜索.md#5-附件识别和本机引擎)。
- `/healthz`、应用日志与数据库/文件备份必须纳入部署检查。发布前的真机与环境核对见[发布运维](../docs/11-开发测试与发布运维.md)。
