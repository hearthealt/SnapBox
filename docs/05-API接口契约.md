# 05 · API 接口契约 · 1.0.0

> 这里只列当前真实实现。可直接导入接口工具的定义：[openapi-v1.yaml](../snapbox-server/openapi-v1.yaml)。路由、认证例外及本地引用由后端测试核对。开发工具默认请求 `http://127.0.0.1:8080`；开发版可显式配置[局域网真机联调](../snapbox-miniapp/README.md#真机局域网联调)，体验版与正式版使用配置好的 HTTPS 源站。

## 1. 请求与响应约定

- 除 `GET /healthz`、`POST /api/v1/auth/wechat` 外，均需 `Authorization: Bearer <应用登录令牌>`。不接受客户端提供 `userId`、OpenID、磁盘路径或通知收件人。
- 业务 JSON 使用 UTF-8；未知 JSON 字段或错误类型被拒绝。所有账号、记录、标签与附件 ID 为十进制字符串，时刻使用 ISO 8601 UTC；显示时再按时区转换。
- 常规响应为 `{code, message, data, requestId}`；`code=0` 成功，错误时 `data=null`。`/api/v1` 响应带 `X-Request-Id`，用于日志排查；不要打印令牌、换码凭证或私人内容。
- 三类成功响应不套信封：`GET /healthz` 返回 `{"status":"UP"}`、媒体下载返回二进制、`GET /api/v1/export` 返回 JSON 文件正文。失败仍按错误响应处理。

## 2. 账号和资料

下表及后续表格中的业务路径省略 `/api/v1`。

| 方法与路径 | 输入 | 成功返回 |
|---|---|---|
| `POST /auth/wechat` | `{"code":"wx.login 返回的单次凭证"}` | `200`，`data={token,tokenType,expiresAt,user}`；令牌 7 天有效，不自动续期 |
| `POST /auth/logout` | Bearer，无请求体 | `200`，`{loggedOut:true}`，撤销本次会话 |
| `GET /user/profile` | Bearer | `200`，`{id,nickname,zoneId,avatarPath?}`，可用于启动恢复会话 |
| `POST /user/profile` | JSON `{"nickname":"我的昵称"}`；或 `multipart/form-data`，字段 `avatar` 和可选 `nickname` | `200`，更新后的资料；昵称 1–32 字符，头像 JPG/PNG ≤ 2 MiB |
| `GET /user/profile/avatar` | Bearer | `200 image/jpeg`，160×160；无头像返回 404 |

登录失败需重新获取 `code`；不要自动重放这类单次凭证。资料更新无需重新登录。

## 3. 收纳、搜索、标签

| 方法与路径 | 输入或关键行为 | 成功返回 |
|---|---|---|
| `GET /records` | 分页与可选筛选 | `200`，`data={items,nextCursor}` |
| `GET /search` | 同列表，但 `keyword` 必填 | `200`，分页摘要 |
| `POST /records` | `Idempotency-Key` + JSON 草稿 | `201` 新建并带 `Location`；同一提交重放 `200`，均返回创建摘要 |
| `GET /records/{id}` | 归档可读，回收或非本人不可读 | `200`，详情与 `version` |
| `PUT /records/{id}` | `X-Record-Version` + JSON 草稿 | `200`，新版详情 |
| `PUT /records/{id}/status` | `X-Record-Version` + `{"status":1}` | `200`，新版详情；完成或归档清除提醒 |
| `PUT /records/{id}/favorite` | `X-Record-Version` + `{"favorite":true}` | `200`，新版详情 |
| `GET /tags` | 无参数 | `200`，`data` 是 `{id,name}` 数组 |
| `POST /tags` | `{"name":"生活"}` | `200`，新标签 |
| `PUT /tags/{id}` | `{"name":"日常"}` | `200`，改名后的标签 |
| `DELETE /tags/{id}` | 删除标签与关联，不删除记录 | `200`，`{deleted:true}` |

**草稿：** `title` 最多 100 字，空则由服务端生成；`content` 最多 10,000 字，`note` 最多 2,000 字；必须有非空正文或有效附件。`sourceType` 为 `0` 手输、`1` 粘贴、`2` 媒体；编辑不改变来源。`tagIds` 最多 12 个、`attachmentIds` 最多 10 个，均不能重复或跨账号。编辑时省略这两项保留原值，传 `[]` 清空。可传 `contentType` 或 `recognitionOverride` 手工指定；结构化字段是 `url`、`phone`、`address`、`date`、`amount`。识别到日期不自动创建提醒。

```json
{
  "content": "明天整理资料",
  "note": "带上备忘",
  "sourceType": 0
}
```

**筛选与分页：** 默认 `limit=20`，最大 50。`status` 缺省只看待处理和已完成；`2` 查归档。可同时传 `contentType`、`tagId`、`favorite`、`keyword`、`startAt`（含）和 `endAt`（不含）。关键词匹配标题、正文、备注或标签名；按 `createdAt DESC,id DESC` 排序。后续页原样使用 `nextCursor`，为空即结束；游标绑定账号和本次筛选，有效 20 分钟，过期或条件变动从首页重查。

**并发与重试：** `Idempotency-Key` 是标准小写 UUID。网络结果不明时保留同一编号和参数，回执有效 24 小时。同键不同内容不能重复创建。需要 `X-Record-Version` 的写操作要传最新版本，遇到 `40901` 重新读取，不能悄悄覆盖别人的修改。

## 4. 图片和语音附件

| 方法与路径 | 输入 | 成功返回 |
|---|---|---|
| `POST /attachments/upload` | multipart：`file`、`uploadKey`（UUID）、`kind=image/voice`（默认 image）；语音另传 `durationMs` | `200`，`{id,status,expiresAt}`；首次是 `STAGED`，已绑定的同文件重放可返回 `BOUND` |
| `GET /records/{id}/attachments` | 本人可读取的记录 | `200`，`{items:[...]}`，含 `path`、`thumbnailPath` 与元数据 |
| `GET /attachments/{id}/content` | `variant=original`（默认）或 `thumb`（仅图片） | `200` 二进制，需 Bearer；不能直接把 API 路径当公开链接 |
| `DELETE /attachments/{id}` | 只取消本人未绑定的暂存附件 | `200`，`{accepted:true}`；删除已绑定附件须编辑记录 |

JPG/PNG ≤ 10 MiB；MP3 ≤ 2 MiB，时长 300–60,000 毫秒。上传完成后用 `attachmentIds` 创建或编辑记录，未绑定最多暂存 24 小时；同一 `uploadKey` 不可换文件。数据库只存分类、日期、文件名组成的相对路径，参见[媒体存储](07-图片附件与对象存储.md)。

### 附件文字识别

| 方法与路径 | 行为 | 成功返回 |
|---|---|---|
| `GET /records/{id}/recognitions` | 查看本人可见记录的已绑定附件识别状态 | `200`，`[{attachmentId,kind,status,text,available}]` |
| `POST /records/{id}/recognitions/{attachmentId}` | 用户主动发起 OCR／转写，失败或无文字可重试；不提交记录版本或请求体 | `200`，当前状态对象；已排队/已完成时不重复处理 |

`status` 为 `NONE`、`PENDING`、`RUNNING`、`READY`、`EMPTY`、`FAILED`；`text` 只在 `READY` 有值，`available` 说明当前引擎是否配置。未配置时 POST 返回 `503`，超过等待上限返回 `429`，不是本人记录或附件已移除返回 `404`。状态和结果只属于附件，不改变正文与版本，`READY` 文字可由收纳搜索命中。

## 5. 提醒

| 方法与路径 | 输入 | 成功返回 |
|---|---|---|
| `GET /reminders` | 无分页参数 | `200`，本人待处理记录提醒摘要数组，按 `remindAt,id` 递增、至多 100 条 |
| `PUT /records/{id}/reminder` | `X-Record-Version` + `{remindAt,wechatTemplateId?}`；时间在未来五年内 | `200`，新版详情；仅待处理可设置 |
| `DELETE /records/{id}/reminder` | `X-Record-Version`，无请求体 | `200`，新版详情；移除站内日程及尚未发起的投递 |

详情有 `remindAt`、`wechatReminderTemplateId`、`wechatReminderStatus`。客户端仅在微信授权接受后提交模板 ID；未配置、模板不匹配或未授权仍能保存站内提醒。微信的 `SENT` 只代表接口受理，不代表用户已读。详细状态与真机验证见[提醒专项](08-提醒与微信订阅消息.md)。

## 6. 回收站和导出

| 方法与路径 | 输入或关键行为 | 成功返回 |
|---|---|---|
| `DELETE /records/{id}` | `X-Record-Version`，移入回收站、保留处理状态并取消提醒 | `200`，含新的 `version`、`deletedAt`、`purgeAfter` |
| `GET /trash/records` | `limit`、`cursor`；只查未过期项 | `200`，回收摘要页，按 `deletedAt DESC,id DESC` |
| `PUT /records/{id}/restore` | 回收站中的 `X-Record-Version` | `200`，恢复后的详情；不复活旧提醒 |
| `DELETE /records/{id}/permanent` | 回收站中的 `X-Record-Version` | `202`，`{accepted:true}`；记录立即不可读，磁盘文件异步清理 |
| `GET /export` | 无参数 | `200`，直接返回 `snapbox-export.json`；包括归档，不含回收站或媒体原件；超过 500 条返回错误而不截断 |

## 7. 常见错误

| HTTP / 业务码 | 处理建议 |
|---|---|
| `400 / 40001` | 参数、请求头或正文无效，检查名称和类型 |
| `400 / 40002` | 游标不适用、无效或过期，重新查询第一页 |
| `401 / 40100` | 会话过期、无效或账号不可用，清理本地凭证并重新登录 |
| `404 / 40400` | 当前账号不可访问，不根据报错推断其他账号数据 |
| `409 / 40901` | 记录版本变化，重新读取后再操作 |
| `409 / 40902` | 幂等键冲突，核对原提交；不要为同一操作盲换编号 |
| `409 / 40903` | 同编号上传处理中，稍后用同编号重试 |
| `409 / 40904` | 业务状态冲突，如同名标签、已绑定文件不可直接取消 |
| `413 / 41300`、`415 / 41500`、`422 / 42200` | 请求过大、媒体类型或业务字段不合规，改正后提交 |
| `429 / 42900` | 请求过频或文件处理繁忙，降低频率 |
| `500 / 50000`、`503 / 50300` | 服务异常或暂不可用，用 `requestId` 查后台日志 |

账户注销、对象存储签名、广告配置 API 不在已实现接口内。离线新建沿用附件上传和幂等创建，不另设同步接口，见[离线保存与同步](13-离线保存与同步.md)。
