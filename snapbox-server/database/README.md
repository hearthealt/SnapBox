# 数据库初始化与升级

[`snapbox-v1.sql`](snapbox-v1.sql) 是唯一的建库脚本，包含 **10 张小程序表、6 张 Web 管理后台表**及其索引、外键和约束。唯一的初始化数据是 `sb_runtime_config` 的配置指针（尚未发布版本）；不含管理员、业务数据或样例。应用不会自动建表。

## 新建环境：只对空库执行建表

1. 在 MySQL 8 中用有权限的账号准备空库，例如 `CREATE DATABASE snapbox CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`。应用使用独立的运行账号，按需授予读写权限，不用 root 或 DDL 权限启动应用。
2. 在数据库工具中选中空库，一次执行 [snapbox-v1.sql](snapbox-v1.sql)。不需要再执行额外的 SQL 文件；脚本不会创建数据库或数据库账号。
3. 在 `.env` 配置 `SNAPBOX_DB_URL`、`SNAPBOX_DB_USER`、`SNAPBOX_DB_PASSWORD`，启动后检查 `/healthz`。`UP` 表示小程序依赖的数据库结构可读，不验证微信凭据、识别引擎、媒体目录，也不等同于后台登录验证。
4. 如果需要启用 Web 管理后台，按 [Web 启动说明](../../snapbox-admin/README.md)开启入口并初始化管理员；新库的后台表已经建好。

## 现有环境：不重复导入全量 SQL

先备份数据库及私有媒体，再按已有结构只补缺项。不删除或重建现有表，不覆盖 `sb_runtime_config` 的生效版本。

- **已启用后台，只缺会话表**：确认 `sb_admin_account` 已存在且没有 `sb_admin_session`，从全量文件选中并执行 `CREATE TABLE sb_admin_session` 这一条完整语句。运行账号需要对新表有查询、插入、删除权限。若会话表已存在，不需要再执行。
- **已有小程序、第一次启用后台**：确认 6 张后台表均不存在后，从全量文件选中「Web 管理后台与运行配置」到文件末尾，按原顺序执行。三项后台统计索引已写进全量文件里的 `sb_user`、`sb_record`、`sb_reminder_delivery` 定义；已有表只按需补缺少的索引，不重建表。只缺部分后台表或初始化行时，按外键依赖核对缺项，不整段重跑。
- **更早的业务库**：核对 `sb_attachment` 的识别字段、`sb_backup_import` 回执表及 `sb_record` 的循环提醒和正文摘要。确有缺项时参考合并前 Git 提交 `3c3895c` 的增量脚本，按实际缺项修复；先在备份上演练，特别是会重建记录表的生成列和索引。
- 可选脚本 `tools/seed-local.cjs` 只生成本机开发示例，不参与初始化或部署。

## 表一览

| 类别 | 表 | 保存内容 |
|---|---|---|
| 身份 | `sb_user`、`sb_session` | 微信小程序内的账号与资料、应用登录令牌摘要 |
| 收纳 | `sb_record`、`sb_idempotency_key` | 记录、站内提醒首次时间及循环规则、正文摘要、回收状态与创建回执 |
| 媒体 | `sb_attachment`、`sb_media_gc` | 文件相对路径、附件绑定、识别状态/派生文本和待清理旧文件 |
| 标签 | `sb_tag`、`sb_record_tag` | 本人标签与同账号关联 |
| 通知 | `sb_reminder_delivery` | 已订阅记录的当前投递状态；只做站内提醒时无投递行 |
| 恢复 | `sb_backup_import` | 备份文件摘要、恢复结果和时间；联合作用域为账号与 ZIP 摘要，注销时随账号清除 |
| Web 后台 | `sb_admin_account`、`sb_admin_audit` | 管理员密码哈希、角色及脱敏操作记录 |
| Web 会话 | `sb_admin_session` | 管理员独立登录令牌摘要、签发及到期时间 |
| 运行配置 | `sb_runtime_config`、`sb_runtime_config_revision`、`sb_runtime_secret` | 生效版本指针、公开配置历史和当前 AES-GCM 加密凭据；不保存主密钥 |

头像、图片、缩略图和语音保存在 `SNAPBOX_MEDIA_DIR` 配置的私有目录。**备份、移动或恢复环境时，MySQL 和媒体目录要一起处理。** 详见[数据生命周期](../../docs/04-数据库与数据生命周期.md)。
