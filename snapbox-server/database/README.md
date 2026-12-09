# 1.0.0 数据库初始化与升级

`database/snapbox-v1.sql` 是**首版全量结构**，包含 9 张空业务表及其索引、外键、约束，不含 `INSERT`、账号密码、样例文件、历史迁移元数据或已淘汰的 `avatar_jpeg`。应用不会自动建表。

## 新建环境：只对空库执行建表

1. 在 MySQL 8 中用有权限的迁移账号准备空库。例如 `CREATE DATABASE snapbox CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`。应用进程使用独立账号，只需业务表的 `SELECT`、`INSERT`、`UPDATE`、`DELETE`，不要以 root 启动。
2. 在 MySQL 客户端或数据库工具中选中准备好的空库，执行 [snapbox-v1.sql](snapbox-v1.sql)。此 SQL 不负责创建数据库、创建账号或覆盖旧数据。
3. 在 `.env` 填好 `SNAPBOX_DB_URL`、`SNAPBOX_DB_USER`、`SNAPBOX_DB_PASSWORD`，启动后检查 `/healthz` 返回 `{"status":"UP"}`。健康检查会读取 V2 识别列，但不验证微信凭据、模型可用性或媒体磁盘可写性。

## 现有环境：不重复导入全量 SQL

- 先备份数据库及私有媒体。若 `SHOW COLUMNS FROM sb_attachment LIKE 'text_status';` 无结果，且确认已有完整的首版结构，用迁移账号在**当前目标库**执行一次 [V2__attachment_recognition.sql](migrations/V2__attachment_recognition.sql)。它只给 `sb_attachment` 加列、索引和约束，旧行默认为 `NONE`，原附件不用重传；不删数据、不加表。
- 新库全量 SQL 已包含 V2，不再重复执行。若仅出现部分 V2 列，先核对修复结构，勿重跑整份增量。首版全量 SQL 不用于升级。
- 早期开发库若结构不全，先备份数据库和媒体目录，再从原版本找回对应迁移，评审后逐步补齐。当前仓库不包含那些历史脚本。后续升级应提供独立、版本化的增量 SQL，不改已经执行的迁移。
- 可选脚本 `tools/seed-local.cjs` 只生成本机开发示例，不参与建库或部署；不会随启动自动执行。

## 表一览

| 类别 | 表 | 保存内容 |
|---|---|---|
| 身份 | `sb_user`、`sb_session` | 微信小程序内的账号与资料、应用登录令牌摘要 |
| 收纳 | `sb_record`、`sb_idempotency_key` | 记录、提醒时间、回收状态与创建回执 |
| 媒体 | `sb_attachment`、`sb_media_gc` | 文件相对路径、附件绑定、识别状态/派生文本和待清理旧文件 |
| 标签 | `sb_tag`、`sb_record_tag` | 本人标签与同账号关联 |
| 通知 | `sb_reminder_delivery` | 已订阅记录的当前投递状态；只做站内提醒时无投递行 |

头像、图片、缩略图和语音保存在 `SNAPBOX_MEDIA_DIR` 配置的私有目录。**备份、移动或恢复环境时，MySQL 和媒体目录要一起处理。** 详见[数据生命周期](../../docs/04-数据库与数据生命周期.md)。
