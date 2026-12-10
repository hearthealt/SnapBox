# SnapBox 随手收纳站 · 1.0.0

微信小程序 + Java 21/Spring Boot + MySQL 8。支持微信登录和资料、文字/图片/语音收纳、列表/搜索、编辑/标签/收藏、提醒、回收站、ZIP 备份与恢复。断网时可浏览和修改已下载的收纳，也可本机新建，联网后补传。详情页支持图片 OCR、语音转写与结果搜索。OCR、语音转写支持按 Windows x64 或 Ubuntu 24.04 x64 构建内置识别 JAR，也可另配本机引擎；微信订阅提醒可单独开关。**不接入流量主或任何广告。**

- **我的 → 设置**：时区、用户协议、隐私政策、微信意见反馈与账号注销。注销是不可恢复操作，只用专门的测试账号验证；已有首版库无须为这些入口重新建库。
- **我的 → 备份与恢复**：导出含原图和录音的 ZIP，不再限 500 条；可选包恢复到当前账号，保留现有内容与站内循环提醒设置。
- **我的 → 设置 → 下载离线副本**：先联网下载，断网可浏览、编辑和移入回收站。联网后按原记录版本同步，不覆盖云端新版本。
- **收纳 → 日期筛选**：按账号时区选记录的创建日期，可与类型、标签等组合。详情支持图片「保存到相册」；在「编辑 → 识别字段」可改识别出的电话、链接、地址、日期和金额，不更改原文。
- **收纳 → 批量**：列表和图片网格支持多选；每次最多 50 条，可归档或移入回收站。所选记录中任一版本已变化，整批不执行。
- **新建 → 保存**：联网时提示已有相同正文或相同附件组合，可取消并保留草稿，也可继续保存，不自动合并。
- **详情 → 设置提醒 → 重复**：单次、每天、每周、每月。后续循环在「我的 → 提醒管理」查看，微信订阅通知仅用于主动授权的首次提醒。

| 要做什么 | 打开哪里 |
|---|---|
| 新建库、升级已有库 | [数据库使用说明](snapbox-server/database/README.md)；[全量建表 SQL](snapbox-server/database/snapbox-v1.sql) |
| 启动后端 | [后端 1.0.0](snapbox-server/README.md) |
| 启用 Web 管理台 | [管理页面、配置与一体打包](docs/15-Web管理后台与运行配置.md)；[本地开发](snapbox-admin/README.md) |
| 导入小程序工程 | [小程序操作说明](snapbox-miniapp/README.md) |
| 对接 / 导入接口 | [API 使用说明](docs/05-API接口契约.md)；[OpenAPI](snapbox-server/openapi-v1.yaml) |
| 联调图片和语音、构建内置 JAR | [附件识别引擎配置](docs/06-内容识别与搜索.md#5-附件识别和本机引擎)；[Windows x64 打包](snapbox-server/recognition-runtime/README.md#构建和运行内置-jar)；[Ubuntu 24.04 x64 打包](snapbox-server/recognition-runtime/README.md#构建-ubuntu-2404-x64-内置-jar) |
| 导出、恢复、断网使用 | [ZIP 备份与恢复](docs/14-备份与恢复.md)；[离线保存与同步](docs/13-离线保存与同步.md) |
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

1. **新库**：在 MySQL 8 的空库只执行一次 [`snapbox-v1.sql`](snapbox-server/database/snapbox-v1.sql)，包含小程序和 Web 管理后台所需结构。**已有库不重新导入**，按[升级说明](snapbox-server/database/README.md#现有环境不重复导入全量-sql)只补缺少的结构，保留原记录与媒体。
2. 把 [`snapbox-server/.env.example`](snapbox-server/.env.example) 复制为同目录 `.env`，填写 MySQL 和真实微信登录凭据；已有 `.env` 不要覆盖。用 Java 21 在 OpenIDEA 运行 `SnapBoxApplication.java`，或在后端目录执行 `mvn spring-boot:run`。
3. 新克隆时，把 [`snapbox-miniapp/project.config.example.json`](snapbox-miniapp/project.config.example.json) 复制为同目录的 `project.config.json`，填写与后端一致的 AppID。将 [`local-api.example.ts`](snapbox-miniapp/local-api.example.ts) 复制为 `snapbox-miniapp/miniprogram/config/local-api.ts`，再用微信开发者工具导入 `snapbox-miniapp/` 并编译；已有本机配置可沿用。手机连接电脑时见[真机局域网联调](snapbox-miniapp/README.md#真机局域网联调)。

仓库只保存源码和配置模板，不提交 `.env`、实际微信项目配置、数据库备份、上传媒体与编译产物。自定义的本机数据目录建议放在仓库外或 `.local/` 下。
