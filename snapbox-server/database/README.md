# 1.0.0 数据库初始化与升级

`database/snapbox-v1.sql` 是**首版全量结构**，包含 10 张空业务表及其索引、外键、约束，不含 `INSERT`、账号密码、样例文件、历史迁移元数据或已淘汰的 `avatar_jpeg`。应用不会自动建表。

## 新建环境：只对空库执行建表

1. 在 MySQL 8 中用有权限的迁移账号准备空库。例如 `CREATE DATABASE snapbox CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`。应用进程使用独立账号，只需业务表的 `SELECT`、`INSERT`、`UPDATE`、`DELETE`，不要以 root 启动。
2. 在 MySQL 客户端或数据库工具中选中准备好的空库，执行 [snapbox-v1.sql](snapbox-v1.sql)。此 SQL 不负责创建数据库、创建账号或覆盖旧数据。
3. 在 `.env` 填好 `SNAPBOX_DB_URL`、`SNAPBOX_DB_USER`、`SNAPBOX_DB_PASSWORD`，启动后检查 `/healthz` 返回 `{"status":"UP"}`。健康检查会读取 V2 识别列、V3 恢复回执表和 V4 整理与提醒字段，但不验证微信凭据、模型可用性或媒体磁盘可写性。

4. 如需启用 Web 管理台，依次执行 [V5__web_admin.sql](migrations/V5__web_admin.sql) 和 [V6__admin_sessions.sql](migrations/V6__admin_sessions.sql)；不做后台的环境仍可只部署小程序业务表。

## 现有环境：不重复导入全量 SQL

- 先备份数据库及私有媒体。若 `SHOW COLUMNS FROM sb_attachment LIKE 'text_status';` 无结果，且确认已有完整的首版结构，用迁移账号在**当前目标库**执行一次 [V2__attachment_recognition.sql](migrations/V2__attachment_recognition.sql)。它只给 `sb_attachment` 加列、索引和约束，旧行默认为 `NONE`，原附件不用重传；不删数据、不加表。
- 若 `SHOW TABLES LIKE 'sb_backup_import';` 无结果，用迁移账号在同一目标库执行 [V3__backup_import.sql](migrations/V3__backup_import.sql)。只新增备份恢复回执表，不更新、删除现有业务行或媒体文件。
- 用 `SHOW COLUMNS FROM sb_record WHERE Field IN ('reminder_repeat','reminder_zone','content_digest');` 核对 V4。三列均没有时执行一次 [V4__record_organization.sql](migrations/V4__record_organization.sql)。它只给 `sb_record` 新增循环字段、正文摘要生成列、索引和约束；旧提醒仍为单次，原文、已有日程、版本和媒体保持原样。生成列与索引可能重建记录表，有大量记录的库先在备份上演练，并安排维护时间及空间。
- 新库全量 SQL 已包含 V2、V3 和 V4，不再重复执行。若仅有部分 V2 或 V4 列，先核对修复结构，勿重跑整份增量。首版全量 SQL 不用于升级。
- 早期开发库若结构不全，先备份数据库和媒体目录，再从原版本找回对应迁移，评审后逐步补齐。当前仓库不包含那些历史脚本。后续升级应提供独立、版本化的增量 SQL，不改已经执行的迁移。
- 启用后台前，在已包含 V2～V4 的库执行一次 [V5__web_admin.sql](migrations/V5__web_admin.sql)。新增五张后台表及三项统计索引，不覆盖用户、收纳或附件。DDL 非全事务；部分失败时检查结构再补齐，勿盲目重跑。运行账号若按表授权，须扩充这五张表的必要读写权限；应用不需要 DDL 权限。
- 已执行 V5 的库只补 [V6__admin_sessions.sql](migrations/V6__admin_sessions.sql)，不改其他表或旧行。运行账号需有 `sb_admin_session` 的查询、插入和删除权限。旧版进程内管理会话升级后需重新登录一次，小程序登录凭证不变。
- 可选脚本 `tools/seed-local.cjs` 只生成本机开发示例，不参与建库或部署；不会随启动自动执行。

## 表一览

| 类别 | 表 | 保存内容 |
|---|---|---|
| 身份 | `sb_user`、`sb_session` | 微信小程序内的账号与资料、应用登录令牌摘要 |
| 收纳 | `sb_record`、`sb_idempotency_key` | 记录、站内提醒首次时间及循环规则、正文摘要、回收状态与创建回执 |
| 媒体 | `sb_attachment`、`sb_media_gc` | 文件相对路径、附件绑定、识别状态/派生文本和待清理旧文件 |
| 标签 | `sb_tag`、`sb_record_tag` | 本人标签与同账号关联 |
| 通知 | `sb_reminder_delivery` | 已订阅记录的当前投递状态；只做站内提醒时无投递行 |
| 恢复 | `sb_backup_import` | 备份文件摘要、恢复结果和时间；联合作用域为账号与 ZIP 摘要，注销时随账号清除 |
| Web 后台（V5） | `sb_admin_account`、`sb_admin_audit` | 管理员密码哈希、角色及脱敏操作记录 |
| Web 会话（V6） | `sb_admin_session` | 管理员独立登录令牌摘要、签发及到期时间 |
| 运行配置（V5） | `sb_runtime_config`、`sb_runtime_config_revision`、`sb_runtime_secret` | 生效版本指针、公开配置历史和当前 AES-GCM 加密凭据；不保存主密钥 |

头像、图片、缩略图和语音保存在 `SNAPBOX_MEDIA_DIR` 配置的私有目录。**备份、移动或恢复环境时，MySQL 和媒体目录要一起处理。** 详见[数据生命周期](../../docs/04-数据库与数据生命周期.md)。
