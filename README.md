# SnapBox 随手收纳站 · 1.0.0

微信小程序 + Java 21/Spring Boot + MySQL 8。支持微信登录和资料、文字/图片/语音收纳、列表/搜索、编辑/标签/收藏、提醒、回收站和 JSON 导出。新增本机队列保存和联网补传，以及详情页的图片 OCR、语音转写与结果搜索。OCR、语音转写需配置后端本机引擎；微信订阅提醒可单独开关。**不接入流量主或任何广告。**

| 要做什么 | 打开哪里 |
|---|---|
| 新建库、升级已有库 | [数据库使用说明](snapbox-server/database/README.md)；[全量建表 SQL](snapbox-server/database/snapbox-v1.sql) |
| 启动后端 | [后端 1.0.0](snapbox-server/README.md) |
| 导入小程序工程 | [小程序操作说明](snapbox-miniapp/README.md) |
| 对接 / 导入接口 | [API 使用说明](docs/05-API接口契约.md)；[OpenAPI](snapbox-server/openapi-v1.yaml) |
| 联调图片、语音和离线保存 | [附件识别引擎配置](docs/06-内容识别与搜索.md#5-附件识别和本机引擎)；[离线保存与同步](docs/13-离线保存与同步.md) |
| 测试、发布、后续计划 | [文档目录](docs/README.md) |

## 仓库结构

```text
docs/                        产品、架构、接口和运维文档
  assets/                    原型图片，不参与小程序打包
  archive/                   初始需求文档
snapbox-miniapp/              微信小程序源码、项目配置模板和测试
snapbox-server/               Spring Boot 后端、数据库结构和 OpenAPI
```

## 本地启动

1. **新库**：在 MySQL 8 的空库执行 [`snapbox-v1.sql`](snapbox-server/database/snapbox-v1.sql)。**已有首版库不重新导入**，核对结构并应用一次 [`V2` 增量](snapbox-server/database/migrations/V2__attachment_recognition.sql)，保留原记录与媒体。
2. 把 [`snapbox-server/.env.example`](snapbox-server/.env.example) 复制为同目录 `.env`，填写 MySQL 和真实微信登录凭据；已有 `.env` 不要覆盖。用 Java 21 在 OpenIDEA 运行 `SnapBoxApplication.java`，或在后端目录执行 `mvn spring-boot:run`。
3. 新克隆时，把 [`snapbox-miniapp/project.config.example.json`](snapbox-miniapp/project.config.example.json) 复制为同目录的 `project.config.json`，填写与后端一致的 AppID。将 [`local-api.example.ts`](snapbox-miniapp/local-api.example.ts) 复制为 `snapbox-miniapp/miniprogram/config/local-api.ts`，再用微信开发者工具导入 `snapbox-miniapp/` 并编译；已有本机配置可沿用。手机连接电脑时见[真机局域网联调](snapbox-miniapp/README.md#真机局域网联调)。

仓库只保存源码和配置模板，不提交 `.env`、实际微信项目配置、数据库备份、上传媒体与编译产物。自定义的本机数据目录建议放在仓库外或 `.local/` 下。
