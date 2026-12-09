# SnapBox 随手收纳站

## 微信小程序产品需求与技术开发设计文档

> 文档版本：V1.0  
> 项目名称：SnapBox  
> 中文名称：随手收纳站  
> 产品形态：微信小程序  
> 产品定位：个人零散信息快速收集、自动识别、分类整理与检索工具  
> 文档状态：正式开发基线  
> 技术路线：UniApp + Vue 3 + TypeScript + Spring Boot 3 + MySQL 8

---

# 一、项目概述

## 1.1 项目背景

在日常生活中，用户每天都会接触大量零散信息：

- 微信聊天中收到的地址、电话号码、网址。
- 临时看到的商品、文章、活动链接。
- 需要稍后处理的文字信息。
- 订单号、快递单号、预约信息。
- 截图中的重要内容。
- 临时记录的事情、日期、金额。
- 需要保存但暂时没有时间整理的信息。

这些信息通常分散在微信聊天记录、文件传输助手、手机相册、浏览器收藏夹和各种备忘录中。

用户经常遇到以下问题：

1. 信息太多，无法快速整理。
2. 收藏之后忘记在哪里。
3. 需要使用时找不到之前保存的信息。
4. 复制的信息缺乏分类。
5. 保存信息需要填写太多内容。
6. 普通备忘录需要用户主动整理，使用成本较高。

SnapBox 希望解决这些问题。

## 1.2 产品定位

SnapBox 是一款轻量级个人信息收纳工具。

用户只需要把信息放进来，系统尽可能自动识别信息类型，并提供后续操作。

核心理念：

**先收纳，再整理；先快速保存，再按需处理。**

SnapBox 不是：

- 传统笔记软件。
- 复杂的待办事项管理系统。
- 企业知识库。
- 多功能办公平台。
- 需要用户手动维护大量分类的收藏夹。

SnapBox 的核心价值：


| 价值   | 说明                  |
| ---- | ------------------- |
| 快速收纳 | 尽可能在几秒钟内完成保存        |
| 自动识别 | 自动识别网址、电话、日期、金额、地址等 |
| 轻量分类 | 自动推荐类型，用户可以手动调整     |
| 快速检索 | 通过关键词快速找到历史信息       |
| 后续处理 | 支持提醒、复制、打开、标记完成     |
| 数据安全 | 用户自己的数据只允许本人访问      |


## 1.3 产品目标

第一阶段：

- 完成微信小程序。
- 支持微信登录。
- 支持文字、链接、图片收纳。
- 支持自动识别内容类型。
- 支持分类和标签。
- 支持搜索。
- 支持待处理和已完成状态。
- 支持基本提醒。
- 支持个人数据管理。

第二阶段：

- 增强图片文字识别。
- 增强智能内容解析。
- 支持家庭共享。
- 支持更多信息类型。
- 支持数据导出。
- 支持多设备同步。

第三阶段：

- 开放用户注册使用。
- 增加会员或高级功能（如确有需要）。
- 建立完善的运营管理后台。
- 根据真实使用数据优化产品。

---

# 二、产品设计原则

## 2.1 核心原则

### 原则一：保存优先

用户打开小程序后，第一眼应该看到快速收纳入口。

不应该让用户先选择分类、标签、目录，再填写标题和描述。

默认流程：

打开小程序 → 粘贴或输入信息 → 自动识别 → 保存。

### 原则二：自动整理，但不强制

系统可以推荐分类，但用户可以修改。

例如：

用户输入：

`明天下午三点去医院取报告`

系统识别：

- 类型：待处理事项
- 日期：明天
- 时间：15:00
- 内容：去医院取报告

用户可以直接保存，也可以调整识别结果。

### 原则三：轻量化

避免出现：

- 复杂的多级分类。
- 大量必填字段。
- 复杂的编辑表单。
- 不必要的首页统计。
- 过多的弹窗。
- 复杂的权限设置。

### 原则四：搜索优先

收纳信息的最终目的，是在需要时能够快速找到。

搜索体验必须作为核心功能开发，而不是后期附加功能。

### 原则五：先个人使用，再开放

第一阶段按照单用户个人空间设计。

数据库和权限结构从第一天开始支持多用户，但不提前实现复杂的社交、协作和组织功能。

---

# 三、目标用户与使用场景

## 3.1 目标用户

面向普通微信用户，不限制职业和年龄。

典型用户：

- 经常使用微信聊天的人。
- 经常收到各种链接的人。
- 经常保存截图的人。
- 需要记录临时信息的人。
- 不喜欢复杂笔记软件的人。
- 经常忘记信息保存在哪里的人。

## 3.2 核心使用场景

### 场景一：保存聊天中的地址

用户收到朋友发送的地址。

操作：

1. 复制地址。
2. 打开 SnapBox。
3. 粘贴到输入框。
4. 系统识别为地址。
5. 保存。

后续可以：

- 复制地址。
- 打开地图。
- 修改标题。
- 标记已处理。

### 场景二：保存网页链接

用户看到一个有用的网站。

操作：

1. 复制网址。
2. 打开 SnapBox。
3. 粘贴网址。
4. 系统识别为链接。
5. 保存。

后续可以：

- 打开网页。
- 修改标题。
- 添加备注。
- 收藏。

### 场景三：保存临时待办

用户突然想到：

`周五之前给物业打电话`

系统识别：

- 类型：待处理。
- 日期：周五。
- 内容：给物业打电话。

用户可以设置提醒。

### 场景四：保存电话号码

用户收到一个电话号码。

系统识别为电话号码。

后续可以：

- 一键拨号。
- 复制号码。
- 添加备注。

### 场景五：保存图片

用户有一张重要截图。

操作：

1. 选择图片。
2. 上传图片。
3. 保存。
4. 后续可以查看、添加备注和搜索。

如果图片 OCR 功能已经启用，可以提取图片中的文字。

### 场景六：寻找以前保存的信息

用户打开搜索框，输入：

`物业`

系统返回所有包含相关关键词的记录。

---

# 四、功能规划

## 4.1 功能模块总览


| 模块   | 功能              | 优先级 |
| ---- | --------------- | --- |
| 用户模块 | 微信登录、用户资料       | P0  |
| 首页   | 快速收纳、最近记录、快捷入口  | P0  |
| 收纳模块 | 文字、链接、图片保存      | P0  |
| 自动识别 | URL、电话、日期、金额、地址 | P0  |
| 分类模块 | 自动分类、手动调整       | P0  |
| 标签模块 | 创建、编辑、删除标签      | P1  |
| 搜索模块 | 关键词搜索、类型筛选      | P0  |
| 状态管理 | 待处理、已完成、已归档     | P0  |
| 提醒模块 | 日期提醒、订阅消息       | P1  |
| 详情模块 | 查看、编辑、复制、打开     | P0  |
| 回收站  | 删除恢复、永久删除       | P1  |
| 数据管理 | 数据导出、清空数据       | P2  |
| 个人中心 | 用户信息、设置         | P0  |


## 4.2 信息类型设计

系统使用统一的收纳记录结构，通过类型字段区分内容。


| 类型编码 | 类型名称 | 说明           |
| ---- | ---- | ------------ |
| 0    | 普通文本 | 普通文字信息       |
| 1    | 网页链接 | URL、网站地址     |
| 2    | 电话号码 | 手机号、固定电话     |
| 3    | 地址   | 地理位置、详细地址    |
| 4    | 日期事项 | 需要在某个日期处理的信息 |
| 5    | 金额信息 | 金额、价格、费用     |
| 6    | 图片   | 图片、截图        |
| 7    | 其他   | 暂时无法识别的内容    |


注意：

类型识别结果只是系统推荐，不应将不确定的内容强行归类。

用户可以手动修改类型。

## 4.3 首页

首页是整个产品最重要的页面。

设计目标：

打开小程序后，用户不需要思考就知道如何使用。

### 页面布局

顶部：

- SnapBox 品牌标识。
- 简短问候或日期。
- 搜索入口。

中间：

- 大型快速收纳输入框。
- 图片添加入口。
- 保存按钮。

下方：

- 待处理信息。
- 最近收纳。
- 常用类型入口。

### 首页布局示意

```
┌────────────────────────────┐
│ SnapBox              [搜索] │
│                            │
│ 今天有什么值得收起来？       │
│                            │
│ ┌────────────────────────┐ │
│ │ 粘贴文字、链接或记录内容 │ │
│ │                        │ │
│ │                        │ │
│ └────────────────────────┘ │
│                            │
│ [图片] [快速收纳]           │
│                            │
│ ────────────────────────── │
│ 待处理                 查看全部│
│ ┌────────────────────────┐ │
│ │ 物业电话               │ │
│ │ 今天 15:00             │ │
│ └────────────────────────┘ │
│                            │
│ 最近收纳               更多 │
│ ┌────────────────────────┐ │
│ │ 🔗 装修参考链接         │ │
│ │ 📍 餐厅地址             │ │
│ │ 📝 一段重要文字         │ │
│ └────────────────────────┘ │
│                            │
│ 首页       收纳       我的   │
└────────────────────────────┘
```

### 首页要求

1. 输入框是页面视觉中心。
2. 不要出现冗长的产品介绍。
3. 不需要大量统计卡片。
4. 不需要复杂筛选条件。
5. 最近记录最多展示 5～10 条。
6. 待处理区域没有数据时不显示空白大卡片。
7. 点击记录直接进入详情。
8. 搜索入口始终容易找到。

## 4.4 快速收纳

### 功能目标

让用户以最少操作完成信息保存。

### 支持输入

- 纯文本。
- 网页链接。
- 电话号码。
- 地址。
- 日期描述。
- 金额。
- 多行文字。

### 输入限制

建议第一版：


| 项目   | 限制           |
| ---- | ------------ |
| 标题   | 最大 100 字     |
| 正文   | 最大 10000 字   |
| 标签   | 单条最多 10 个    |
| 图片   | 单条最多 9 张     |
| 图片大小 | 单张建议不超过 10MB |
| 附件总数 | 单条最多 9 个     |


具体限制应结合微信小程序上传能力和服务端配置调整。

### 保存流程

```
flowchart TD
    A[用户输入内容] --> B{内容是否为空}
    B -->|是| C[提示输入内容]
    B -->|否| D[本地内容预处理]
    D --> E[提交识别接口]
    E --> F[返回类型和识别结果]
    F --> G[展示识别预览]
    G --> H{用户是否修改}
    H -->|是| I[调整标题和类型]
    H -->|否| J[使用默认结果]
    I --> K[保存记录]
    J --> K
    K --> L[返回首页]
```

### 重要设计

不要强制要求用户进入一个复杂的编辑页面。

推荐方式：

- 用户输入内容。
- 点击收纳。
- 后端识别。
- 直接保存。
- 提供轻量成功反馈。
- 用户需要时再进入详情编辑。

识别失败也必须允许正常保存。

## 4.5 自动识别模块

自动识别是 SnapBox 的核心差异化功能。

第一阶段优先采用规则识别，不依赖大模型。

### URL 识别

识别：

- http://
- https://
- [www](http://www).

识别后：

- 类型设置为网页链接。
- 自动提取 URL。
- 可以尝试获取网页标题。
- 支持复制链接。
- 支持打开链接。

网页标题获取失败时，使用 URL 作为备用标题。

注意：网页内容抓取需要考虑访问限制、超时和安全风险，不应影响主要保存流程。

### 电话号码识别

支持：

- 中国大陆手机号。
- 常见固定电话号码。
- 带区号的电话号码。

识别后提供：

- 复制号码。
- 拨打电话。

不要把订单号、快递号等数字串直接识别成电话。

### 日期识别

支持常见表达：

- 今天。
- 明天。
- 后天。
- 本周五。
- 下周一。
- 2026-12-20。
- 12月20日。
- 明天下午三点。

日期识别应使用用户时区，并保留原始文本。

第一版可以使用规则解析，复杂自然语言识别后续再增强。

无法确定具体时间时，不应自动创建精确提醒。

### 金额识别

支持：

- 100元。
- ¥100。
- ￥100。
- 100.50元。
- 费用：200元。

识别金额后可以展示金额字段，但不强制要求用户填写其他内容。

### 地址识别

第一版可采用以下方式：

1. 基于关键词和格式判断。
2. 允许用户手动指定为地址。
3. 保存原始地址文本。
4. 后续接入地图服务或地理编码能力。

不能仅凭一个普通地名就认定为完整地址。

### 图片 OCR

第一阶段：

- 支持上传图片。
- 支持图片预览。
- 支持图片备注。
- 支持删除图片。

第二阶段：

- OCR 提取图片文字。
- 对 OCR 文本进行关键词索引。
- 允许用户搜索图片内容。

OCR 识别失败不影响图片保存。

## 4.6 详情页面

详情页展示：

- 标题。
- 信息类型。
- 原始内容。
- 识别结果。
- 创建时间。
- 修改时间。
- 标签。
- 提醒时间。
- 处理状态。
- 图片附件。

操作按钮：

- 编辑。
- 复制。
- 分享。
- 标记完成。
- 设置提醒。
- 删除。

根据类型显示不同操作：


| 类型   | 特殊操作            |
| ---- | --------------- |
| 网页链接 | 打开网页、复制链接       |
| 电话号码 | 拨打电话、复制号码       |
| 地址   | 复制地址、打开地图       |
| 日期事项 | 设置提醒            |
| 金额信息 | 复制金额            |
| 图片   | 预览、保存到相册（经用户授权） |


## 4.7 分类与标签

### 默认分类


| 分类 ID | 名称  |
| ----- | --- |
| 1     | 全部  |
| 2     | 文本  |
| 3     | 链接  |
| 4     | 电话  |
| 5     | 地址  |
| 6     | 待处理 |
| 7     | 图片  |
| 8     | 其他  |


分类采用系统预设类型。

用户可以通过标签进一步整理。

### 标签功能

支持：

- 新建标签。
- 修改标签。
- 删除标签。
- 给记录添加多个标签。
- 根据标签筛选记录。

标签颜色建议使用低饱和度灰色系，不需要彩虹色标签。

## 4.8 搜索功能

搜索是 P0 功能。

支持搜索：

- 标题。
- 原始内容。
- 备注。
- URL。
- 标签名称。
- OCR 文本（OCR 上线后）。

搜索方式：

- 输入关键词。
- 点击搜索。
- 返回匹配记录。

支持筛选：

- 信息类型。
- 处理状态。
- 时间范围。
- 标签。

第一版不需要复杂的搜索条件面板。

### 搜索性能

MySQL 使用适当索引。

第一版数据量较小时可以使用 LIKE 查询。

后续数据增长后，可以考虑：

- MySQL FULLTEXT。
- 独立搜索服务。
- 更完善的中文分词。

不需要第一版就引入 Elasticsearch。

## 4.9 状态管理

记录状态：


| 编码  | 状态  | 说明       |
| --- | --- | -------- |
| 0   | 待处理 | 默认状态     |
| 1   | 已完成 | 用户已经处理   |
| 2   | 已归档 | 不再需要经常查看 |
| 3   | 已删除 | 进入回收站    |


状态流转：

```
待处理 → 已完成
待处理 → 已归档
已完成 → 待处理
已归档 → 待处理
任意正常状态 → 已删除
已删除 → 恢复
已删除 → 永久删除
```

## 4.10 提醒功能

提醒功能用于提醒用户处理已经收纳的信息。

支持：

- 指定日期。
- 指定时间。
- 取消提醒。
- 查看提醒状态。
- 提醒后标记完成。

微信订阅消息需要按照微信平台规则获取用户授权。

不能假设用户授权后就可以无限制发送消息。

### 提醒设计

提醒表需要记录：

- 提醒时间。
- 提醒状态。
- 用户授权状态或授权记录。
- 实际发送时间。
- 失败原因。

提醒任务由后端定时任务处理。

第一版可以使用 Spring 定时任务，不需要引入消息队列。

如果用户没有授权消息：

- 仍然保存提醒时间。
- 在小程序内展示待处理事项。
- 不应误报提醒已经发送成功。

---

# 五、页面结构设计

## 5.1 页面总览

底部导航采用三个 Tab：

1. 首页
2. 收纳
3. 我的

页面目录：


| 页面   | 路径                    | 说明        |
| ---- | --------------------- | --------- |
| 首页   | pages/index/index     | 快速收纳和最近记录 |
| 收纳列表 | pages/records/index   | 全部记录      |
| 搜索   | pages/search/index    | 关键词搜索     |
| 详情   | pages/records/detail  | 记录详情      |
| 新建   | pages/records/create  | 创建记录      |
| 编辑   | pages/records/edit    | 修改记录      |
| 我的   | pages/mine/index      | 个人中心      |
| 标签管理 | pages/tags/index      | 标签维护      |
| 提醒列表 | pages/reminders/index | 提醒管理      |
| 回收站  | pages/trash/index     | 已删除记录     |
| 设置   | pages/settings/index  | 用户设置      |


## 5.2 首页设计

首页必须重点突出：

- 快速收纳。
- 搜索。
- 待处理。
- 最近收纳。

不需要：

- 复杂的数据统计。
- 多层级功能入口。
- 大量装饰卡片。
- 冗长的产品介绍。
- 无意义的欢迎横幅。

## 5.3 收纳列表

展示用户所有正常状态的记录。

顶部：

- 搜索框。
- 类型筛选。
- 状态筛选。

列表卡片：

- 类型图标。
- 标题。
- 内容摘要。
- 创建时间。
- 状态。

支持：

- 下拉刷新。
- 上拉分页。
- 点击查看。
- 长按操作。
- 归档。
- 删除。

## 5.4 搜索页面

页面只保留：

- 搜索输入框。
- 搜索结果。
- 必要的类型筛选。

输入关键词后支持防抖查询。

无结果时展示简单空状态，不展示大量引导说明。

## 5.5 我的页面

建议只包含：

- 用户头像和昵称。
- 我的收纳数量。
- 待处理数量。
- 标签管理。
- 提醒管理。
- 回收站。
- 设置。
- 用户协议。
- 隐私政策。

不需要在第一版加入会员入口。

---

# 六、UI 与交互规范

## 6.1 设计风格

采用：

**黑白灰极简设计 + 充足留白 + 低饱和度辅助色。**

设计关键词：

- 极简。
- 克制。
- 轻量。
- 现代。
- 清晰。
- 高级感。
- 低视觉噪音。

参考方向：

- 独立设计师作品。
- 极简效率工具。
- 现代信息管理产品。
- 轻量生活工具。

## 6.2 颜色规范


| 用途    | 颜色      |
| ----- | ------- |
| 主文字   | #171717 |
| 次级文字  | #777777 |
| 辅助文字  | #A3A3A3 |
| 页面背景  | #F7F7F7 |
| 卡片背景  | #FFFFFF |
| 分割线   | #EEEEEE |
| 主按钮   | #202020 |
| 主按钮文字 | #FFFFFF |
| 危险操作  | #D94A4A |


不要使用大面积渐变。

不要使用过多彩色图标。

## 6.3 布局规范

- 页面左右边距统一。
- 卡片圆角统一。
- 按钮高度统一。
- 表单字段间距统一。
- 文字层级清晰。
- 不要过度使用阴影。
- 不要堆叠卡片。
- 不要为了填满页面增加无意义内容。

## 6.4 交互规范

1. 高频操作尽量一次完成。
2. 删除操作需要二次确认。
3. 保存操作必须有结果反馈。
4. 网络请求需要加载状态。
5. 空列表需要简洁空状态。
6. 错误信息必须明确。
7. 表单不要设置不必要的必填项。
8. 编辑失败时不能丢失用户已输入内容。
9. 保存失败时保留原始内容，支持重试。
10. 页面返回时尽量保留之前的搜索和筛选状态。

---

# 七、技术架构

## 7.1 总体技术选型

### 微信小程序前端


| 技术   | 选择                       | 用途      |
| ---- | ------------------------ | ------- |
| 开发框架 | UniApp                   | 微信小程序开发 |
| 前端框架 | Vue 3                    | 页面开发    |
| 语言   | TypeScript               | 类型安全    |
| UI   | uView Plus               | 基础组件    |
| 状态管理 | Pinia                    | 全局状态    |
| 网络请求 | Axios 思路封装 / Uni.request | API 请求  |
| 构建工具 | Vite                     | 工程构建    |
| 本地缓存 | Uni Storage              | 临时数据缓存  |


建议保留现有 UniApp 工程基础，但不要直接复用旧答题项目的业务代码、数据库和接口。

### 后端


| 技术     | 选择                | 用途     |
| ------ | ----------------- | ------ |
| 语言     | Java 21           | 后端开发   |
| 框架     | Spring Boot 3     | Web 服务 |
| ORM    | MyBatis-Flex      | 数据库访问  |
| 数据库    | MySQL 8           | 数据存储   |
| 登录认证   | Sa-Token          | 用户认证   |
| 工具库    | Hutool            | 常用工具   |
| API 文档 | Knife4j           | 接口文档   |
| 定时任务   | Spring Scheduling | 提醒处理   |
| 文件存储   | S3 兼容对象存储         | 图片和附件  |


### 暂不引入

第一版不需要：

- Redis。
- RabbitMQ。
- Kafka。
- Elasticsearch。
- 微服务。
- Kubernetes。
- 独立 AI 服务。
- 复杂工作流引擎。

如果未来实际并发量和任务量增加，再考虑引入。

## 7.2 系统架构

```
flowchart TD
    A[微信用户] --> B[SnapBox 微信小程序]
    B --> C[API 请求层]
    C --> D[Spring Boot 后端]
    D --> E[认证模块]
    D --> F[收纳记录模块]
    D --> G[自动识别模块]
    D --> H[搜索模块]
    D --> I[提醒模块]
    D --> J[附件模块]
    E --> K[(MySQL)]
    F --> K
    G --> K
    H --> K
    I --> K
    J --> L[对象存储]
    I --> M[微信订阅消息]
```

## 7.3 环境规划


| 环境    | 用途   |
| ----- | ---- |
| local | 本地开发 |
| test  | 测试环境 |
| prod  | 正式环境 |


后端配置必须使用环境变量或安全配置中心管理。

微信 AppSecret、数据库密码、对象存储密钥不能写入小程序代码或公开仓库。

---

# 八、项目目录结构

## 8.1 项目整体结构

```
SnapBox/
├── snapbox-miniapp/
│   ├── src/
│   │   ├── api/
│   │   │   ├── auth.ts
│   │   │   ├── record.ts
│   │   │   ├── tag.ts
│   │   │   ├── reminder.ts
│   │   │   ├── upload.ts
│   │   │   └── dashboard.ts
│   │   │
│   │   ├── components/
│   │   │   ├── QuickCapture.vue
│   │   │   ├── RecordCard.vue
│   │   │   ├── RecordTypeIcon.vue
│   │   │   ├── SearchInput.vue
│   │   │   ├── EmptyState.vue
│   │   │   ├── ImageUploader.vue
│   │   │   └── ReminderPicker.vue
│   │   │
│   │   ├── pages/
│   │   │   ├── index/
│   │   │   ├── records/
│   │   │   ├── search/
│   │   │   ├── mine/
│   │   │   ├── tags/
│   │   │   ├── reminders/
│   │   │   ├── trash/
│   │   │   └── settings/
│   │   │
│   │   ├── stores/
│   │   │   ├── user.ts
│   │   │   └── app.ts
│   │   │
│   │   ├── types/
│   │   │   ├── user.ts
│   │   │   ├── record.ts
│   │   │   ├── tag.ts
│   │   │   └── api.ts
│   │   │
│   │   ├── utils/
│   │   │   ├── request.ts
│   │   │   ├── auth.ts
│   │   │   ├── storage.ts
│   │   │   ├── date.ts
│   │   │   └── validate.ts
│   │   │
│   │   ├── styles/
│   │   │   ├── variables.scss
│   │   │   ├── common.scss
│   │   │   └── theme.scss
│   │   │
│   │   ├── App.vue
│   │   ├── main.ts
│   │   ├── manifest.json
│   │   ├── pages.json
│   │   └── uni.scss
│   │
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
│
├── snapbox-server/
│   ├── src/main/java/com/snapbox/
│   │   ├── SnapBoxApplication.java
│   │   ├── common/
│   │   │   ├── config/
│   │   │   ├── constant/
│   │   │   ├── exception/
│   │   │   ├── response/
│   │   │   ├── utils/
│   │   │   └── interceptor/
│   │   │
│   │   ├── auth/
│   │   │   ├── controller/
│   │   │   ├── service/
│   │   │   └── dto/
│   │   │
│   │   ├── user/
│   │   │   ├── controller/
│   │   │   ├── service/
│   │   │   ├── entity/
│   │   │   ├── mapper/
│   │   │   └── dto/
│   │   │
│   │   ├── record/
│   │   │   ├── controller/
│   │   │   ├── service/
│   │   │   ├── entity/
│   │   │   ├── mapper/
│   │   │   └── dto/
│   │   │
│   │   ├── recognize/
│   │   │   ├── service/
│   │   │   ├── strategy/
│   │   │   ├── parser/
│   │   │   └── dto/
│   │   │
│   │   ├── tag/
│   │   ├── attachment/
│   │   ├── reminder/
│   │   ├── search/
│   │   └── dashboard/
│   │
│   ├── src/main/resources/
│   │   ├── mapper/
│   │   ├── db/
│   │   │   ├── migration/
│   │   │   └── seed/
│   │   └── application.yml
│   │
│   ├── pom.xml
│   └── Dockerfile
│
├── docs/
│   ├── 01-产品需求文档.md
│   ├── 02-技术架构设计.md
│   ├── 03-数据库设计.md
│   ├── 04-API接口文档.md
│   ├── 05-UI设计规范.md
│   ├── 06-开发任务清单.md
│   └── 07-部署运维文档.md
│
└── README.md
```

---

# 九、数据库设计

## 9.1 数据库规范

数据库名称：

`snapbox`

统一要求：

- MySQL 8。
- 字符集 utf8mb4。
- 表前缀 sb\_。
- 主键使用 BIGINT。
- 所有业务表包含创建时间、更新时间。
- 用户数据必须关联 user\_id。
- 软删除字段统一使用 deleted。
- 时间统一使用 DATETIME。
- 后端统一使用 UTC 存储时间，接口使用 ISO 8601 或约定格式传输，并由前端按用户时区展示。

## 9.2 数据表总览


| 表名                | 说明      |
| ----------------- | ------- |
| sb\_user          | 用户表     |
| sb\_record        | 收纳记录表   |
| sb\_tag           | 标签表     |
| sb\_record\_tag   | 记录标签关联表 |
| sb\_attachment    | 附件表     |
| sb\_reminder      | 提醒表     |
| sb\_record\_event | 记录操作事件表 |


## 9.3 用户表 sb\_user

字段：


| 字段                | 类型           | 说明         |
| ----------------- | ------------ | ---------- |
| id                | BIGINT       | 主键         |
| openid            | VARCHAR(100) | 微信 OpenID  |
| unionid           | VARCHAR(100) | UnionID，可空 |
| nickname          | VARCHAR(100) | 昵称         |
| avatar            | VARCHAR(500) | 头像         |
| status            | TINYINT      | 用户状态       |
| last\_login\_time | DATETIME     | 最近登录       |
| created\_at       | DATETIME     | 创建时间       |
| updated\_at       | DATETIME     | 更新时间       |
| deleted           | TINYINT      | 删除标记       |


约束：

- openid 唯一。
- 不保存不必要的个人敏感信息。
- 用户状态异常时禁止登录。

## 9.4 收纳记录表 sb\_record

这是整个系统最核心的数据表。


| 字段               | 类型            | 说明    |
| ---------------- | ------------- | ----- |
| id               | BIGINT        | 主键    |
| user\_id         | BIGINT        | 用户 ID |
| title            | VARCHAR(200)  | 标题    |
| content          | TEXT          | 原始内容  |
| content\_plain   | TEXT          | 纯文本内容 |
| content\_type    | TINYINT       | 内容类型  |
| source\_type     | TINYINT       | 来源类型  |
| status           | TINYINT       | 记录状态  |
| is\_favorite     | TINYINT       | 是否收藏  |
| recognized\_data | JSON          | 识别结果  |
| note             | VARCHAR(2000) | 用户备注  |
| sort             | INT           | 排序值   |
| created\_at      | DATETIME      | 创建时间  |
| updated\_at      | DATETIME      | 更新时间  |
| deleted          | TINYINT       | 软删除   |


content\_type：

```
0 普通文本
1 网页链接
2 电话号码
3 地址
4 日期事项
5 金额信息
6 图片
7 其他
```

source\_type：

```
0 小程序手动输入
1 粘贴内容
2 图片上传
3 系统分享入口（后续）
4 其他
```

status：

```
0 待处理
1 已完成
2 已归档
3 已删除
```

recognized\_data 示例：

```
{
  "url": "https://example.com",
  "phone": null,
  "address": null,
  "amount": null,
  "date": null,
  "confidence": {
    "url": 0.99
  }
}
```

注意：

JSON 只存储结构化识别结果，原始文本始终保留。

## 9.5 标签表 sb\_tag


| 字段          | 类型          | 说明    |
| ----------- | ----------- | ----- |
| id          | BIGINT      | 主键    |
| user\_id    | BIGINT      | 用户 ID |
| name        | VARCHAR(50) | 标签名称  |
| color       | VARCHAR(20) | 标签颜色  |
| created\_at | DATETIME    | 创建时间  |
| updated\_at | DATETIME    | 更新时间  |
| deleted     | TINYINT     | 删除标记  |


唯一约束：

`uk_user_tag(user_id, name)`

## 9.6 记录标签关联表 sb\_record\_tag


| 字段          | 类型       | 说明    |
| ----------- | -------- | ----- |
| id          | BIGINT   | 主键    |
| user\_id    | BIGINT   | 用户 ID |
| record\_id  | BIGINT   | 记录 ID |
| tag\_id     | BIGINT   | 标签 ID |
| created\_at | DATETIME | 创建时间  |


唯一约束：

`uk_record_tag(record_id, tag_id)`

删除记录时应同步清理关联数据，或在事务中进行逻辑删除。

## 9.7 附件表 sb\_attachment


| 字段             | 类型            | 说明       |
| -------------- | ------------- | -------- |
| id             | BIGINT        | 主键       |
| user\_id       | BIGINT        | 用户 ID    |
| record\_id     | BIGINT        | 记录 ID    |
| file\_name     | VARCHAR(255)  | 原始文件名    |
| file\_key      | VARCHAR(500)  | 对象存储 Key |
| file\_url      | VARCHAR(1000) | 访问地址     |
| file\_type     | VARCHAR(50)   | 文件类型     |
| file\_size     | BIGINT        | 文件大小     |
| mime\_type     | VARCHAR(100)  | MIME 类型  |
| ocr\_text      | TEXT          | OCR 文本   |
| upload\_status | TINYINT       | 上传状态     |
| created\_at    | DATETIME      | 创建时间     |
| deleted        | TINYINT       | 删除标记     |


upload\_status：

```
0 上传中
1 上传成功
2 上传失败
```

文件访问必须经过授权，不能仅依靠不可预测的文件名保护隐私。

## 9.8 提醒表 sb\_reminder


| 字段             | 类型           | 说明     |
| -------------- | ------------ | ------ |
| id             | BIGINT       | 主键     |
| user\_id       | BIGINT       | 用户 ID  |
| record\_id     | BIGINT       | 关联记录   |
| remind\_at     | DATETIME     | 提醒时间   |
| status         | TINYINT      | 提醒状态   |
| message        | VARCHAR(500) | 提醒内容   |
| send\_count    | INT          | 发送次数   |
| last\_send\_at | DATETIME     | 最后发送时间 |
| error\_message | VARCHAR(500) | 错误信息   |
| created\_at    | DATETIME     | 创建时间   |
| updated\_at    | DATETIME     | 更新时间   |
| deleted        | TINYINT      | 删除标记   |


status：

```
0 待提醒
1 已发送
2 已取消
3 发送失败
```

需要为提醒扫描建立组合索引：

`idx_status_remind(status, remind_at)`

## 9.9 记录事件表 sb\_record\_event

用于记录重要操作，方便以后查看信息处理过程。


| 字段          | 类型           | 说明    |
| ----------- | ------------ | ----- |
| id          | BIGINT       | 主键    |
| user\_id    | BIGINT       | 用户 ID |
| record\_id  | BIGINT       | 记录 ID |
| event\_type | TINYINT      | 事件类型  |
| description | VARCHAR(500) | 事件描述  |
| extra\_data | JSON         | 扩展数据  |
| created\_at | DATETIME     | 创建时间  |


事件类型：

```
0 创建
1 修改
2 完成
3 归档
4 恢复
5 删除
6 设置提醒
7 取消提醒
```

## 9.10 核心 SQL 示例

```
CREATE DATABASE IF NOT EXISTS snapbox
DEFAULT CHARACTER SET utf8mb4
COLLATE utf8mb4_unicode_ci;

USE snapbox;

CREATE TABLE sb_user (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    openid VARCHAR(100) NOT NULL,
    unionid VARCHAR(100) DEFAULT NULL,
    nickname VARCHAR(100) DEFAULT NULL,
    avatar VARCHAR(500) DEFAULT NULL,
    status TINYINT NOT NULL DEFAULT 1,
    last_login_time DATETIME DEFAULT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    deleted TINYINT NOT NULL DEFAULT 0,
    UNIQUE KEY uk_openid (openid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sb_record (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    title VARCHAR(200) NOT NULL,
    content TEXT,
    content_plain TEXT,
    content_type TINYINT NOT NULL DEFAULT 0,
    source_type TINYINT NOT NULL DEFAULT 0,
    status TINYINT NOT NULL DEFAULT 0,
    is_favorite TINYINT NOT NULL DEFAULT 0,
    recognized_data JSON DEFAULT NULL,
    note VARCHAR(2000) DEFAULT NULL,
    sort INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    deleted TINYINT NOT NULL DEFAULT 0,
    KEY idx_user_status_created (user_id, status, created_at),
    KEY idx_user_type_created (user_id, content_type, created_at),
    KEY idx_user_favorite (user_id, is_favorite)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sb_tag (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    name VARCHAR(50) NOT NULL,
    color VARCHAR(20) DEFAULT '#777777',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    deleted TINYINT NOT NULL DEFAULT 0,
    UNIQUE KEY uk_user_tag (user_id, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sb_record_tag (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    record_id BIGINT NOT NULL,
    tag_id BIGINT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_record_tag (record_id, tag_id),
    KEY idx_user_record (user_id, record_id),
    KEY idx_user_tag (user_id, tag_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sb_attachment (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    record_id BIGINT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_key VARCHAR(500) NOT NULL,
    file_url VARCHAR(1000) DEFAULT NULL,
    file_type VARCHAR(50) DEFAULT NULL,
    file_size BIGINT NOT NULL DEFAULT 0,
    mime_type VARCHAR(100) DEFAULT NULL,
    ocr_text TEXT,
    upload_status TINYINT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted TINYINT NOT NULL DEFAULT 0,
    KEY idx_user_record (user_id, record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sb_reminder (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    record_id BIGINT NOT NULL,
    remind_at DATETIME NOT NULL,
    status TINYINT NOT NULL DEFAULT 0,
    message VARCHAR(500) DEFAULT NULL,
    send_count INT NOT NULL DEFAULT 0,
    last_send_at DATETIME DEFAULT NULL,
    error_message VARCHAR(500) DEFAULT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    deleted TINYINT NOT NULL DEFAULT 0,
    KEY idx_status_remind (status, remind_at),
    KEY idx_user_record (user_id, record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE sb_record_event (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    user_id BIGINT NOT NULL,
    record_id BIGINT NOT NULL,
    event_type TINYINT NOT NULL,
    description VARCHAR(500) DEFAULT NULL,
    extra_data JSON DEFAULT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_user_record_created (user_id, record_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
```

正式部署前需要补充必要的外键策略、迁移版本、数据清理规则和索引验证。大规模数据清理不应依赖级联删除直接执行。

---

# 十、API 接口设计

## 10.1 统一规范

接口前缀：

`/api/v1`

统一请求格式：

```
{
  "code": 0,
  "message": "success",
  "data": {}
}
```

分页格式：

```
{
  "code": 0,
  "message": "success",
  "data": {
    "records": [],
    "total": 100,
    "page": 1,
    "size": 20
  }
}
```

业务错误码建议：


| 错误码   | 说明     |
| ----- | ------ |
| 0     | 成功     |
| 40001 | 参数错误   |
| 40100 | 未登录    |
| 40300 | 无权访问   |
| 40400 | 数据不存在  |
| 40900 | 数据冲突   |
| 42900 | 请求过于频繁 |
| 50000 | 服务器异常  |


## 10.2 登录接口

### 微信登录

`POST /api/v1/auth/wechat`

请求：

```
{
  "code": "微信登录临时code"
}
```

后端调用微信服务端登录接口换取 OpenID。

返回：

```
{
  "code": 0,
  "message": "success",
  "data": {
    "token": "登录令牌",
    "tokenType": "Bearer",
    "user": {
      "id": 10001,
      "nickname": "用户",
      "avatar": ""
    }
  }
}
```

要求：

- AppSecret 仅保存在后端。
- 登录临时 code 由微信客户端获取。
- 不允许客户端直接提交 OpenID 作为身份认证依据。
- 用户首次登录自动创建用户记录。

## 10.3 用户接口

### 获取个人信息

`GET /api/v1/user/profile`

### 修改个人信息

`PUT /api/v1/user/profile`

请求：

```
{
  "nickname": "新昵称",
  "avatar": "头像地址"
}
```

### 获取用户统计

`GET /api/v1/user/statistics`

返回：

```
{
  "totalCount": 100,
  "pendingCount": 10,
  "completedCount": 50,
  "archivedCount": 40
}
```

## 10.4 收纳记录接口

### 创建记录

`POST /api/v1/records`

请求：

```
{
  "title": "装修参考网站",
  "content": "https://example.com",
  "contentType": 1,
  "sourceType": 1,
  "note": "",
  "tagIds": []
}
```

返回：

```
{
  "id": 10001,
  "title": "装修参考网站",
  "contentType": 1,
  "status": 0,
  "createdAt": "2026-12-08T10:00:00Z"
}
```

### 获取记录列表

`GET /api/v1/records`

参数：

```
page=1
size=20
contentType=1
status=0
keyword=装修
tagId=1
startTime=
endTime=
```

### 获取详情

`GET /api/v1/records/{id}`

### 修改记录

`PUT /api/v1/records/{id}`

### 修改状态

`PUT /api/v1/records/{id}/status`

请求：

```
{
  "status": 1
}
```

### 删除记录

`DELETE /api/v1/records/{id}`

执行软删除。

### 恢复记录

`PUT /api/v1/records/{id}/restore`

### 永久删除

`DELETE /api/v1/records/{id}/permanent`

必须校验当前用户身份，并确认数据处于回收站。

### 收藏切换

`PUT /api/v1/records/{id}/favorite`

请求：

```
{
  "favorite": true
}
```

## 10.5 内容识别接口

### 识别文本

`POST /api/v1/recognize/text`

请求：

```
{
  "content": "明天下午三点去医院取报告"
}
```

返回：

```
{
  "contentType": 4,
  "suggestedTitle": "去医院取报告",
  "recognizedData": {
    "date": "2026-12-09",
    "time": "15:00"
  },
  "confidence": 0.95
}
```

说明：

- 识别接口不负责保存记录。
- 识别结果只是建议。
- 识别失败不能阻止用户保存。
- 解析日期必须使用用户时区。
- 不确定的识别结果需要降低置信度。

## 10.6 标签接口


| 方法     | 地址                        | 说明     |
| ------ | ------------------------- | ------ |
| GET    | /api/v1/tags              | 标签列表   |
| POST   | /api/v1/tags              | 创建标签   |
| PUT    | /api/v1/tags/{id}         | 修改标签   |
| DELETE | /api/v1/tags/{id}         | 删除标签   |
| PUT    | /api/v1/records/{id}/tags | 修改记录标签 |


## 10.7 附件接口

### 上传凭证

`POST /api/v1/attachments/upload`

使用 multipart/form-data。

字段：

```
file
recordId
```

### 获取附件列表

`GET /api/v1/records/{id}/attachments`

### 删除附件

`DELETE /api/v1/attachments/{id}`

要求：

- 校验文件类型。
- 校验文件大小。
- 校验用户所有权。
- 避免路径穿越。
- 不允许上传可执行文件。
- 对私有图片使用受控访问或短期签名 URL。

## 10.8 提醒接口


| 方法     | 地址                         | 说明      |
| ------ | -------------------------- | ------- |
| GET    | /api/v1/reminders          | 提醒列表    |
| POST   | /api/v1/reminders          | 创建提醒    |
| PUT    | /api/v1/reminders/{id}     | 修改提醒    |
| DELETE | /api/v1/reminders/{id}     | 取消提醒    |
| GET    | /api/v1/reminders/upcoming | 即将到来的提醒 |


创建请求：

```
{
  "recordId": 10001,
  "remindAt": "2026-12-09T07:00:00Z",
  "message": "记得处理这件事"
}
```

## 10.9 首页接口

`GET /api/v1/dashboard/summary`

返回：

```
{
  "totalCount": 100,
  "pendingCount": 10,
  "recentRecords": [],
  "upcomingReminders": []
}
```

首页接口需要避免返回过多数据。

## 10.10 搜索接口

`GET /api/v1/search`

参数：

```
keyword=物业
contentType=
status=
tagId=
page=1
size=20
```

返回符合条件的记录。

搜索结果只允许包含当前登录用户的数据。

---

# 十一、自动识别架构设计

## 11.1 设计目标

识别模块必须独立设计，避免把识别逻辑直接写进记录 Service。

推荐采用策略模式。

## 11.2 识别流程

```
flowchart TD
    A[接收原始文本] --> B[清洗内容]
    B --> C[URL识别]
    C --> D[电话号码识别]
    D --> E[日期识别]
    E --> F[金额识别]
    F --> G[地址识别]
    G --> H[结果合并]
    H --> I[计算置信度]
    I --> J[生成推荐类型]
    J --> K[返回前端]
```

## 11.3 Java 接口设计

```
public interface ContentRecognizer {

    boolean supports(String content);

    RecognitionResult recognize(String content);
}
```

实现类：

```
UrlRecognizer
PhoneRecognizer
DateRecognizer
AmountRecognizer
AddressRecognizer
TextRecognizer
```

统一返回：

```
public class RecognitionResult {

    private Integer contentType;

    private String suggestedTitle;

    private Map<String, Object> recognizedData;

    private BigDecimal confidence;

    private List<String> warnings;
}
```

## 11.4 识别优先级

建议：

1. URL。
2. 电话号码。
3. 日期事项。
4. 金额。
5. 地址。
6. 普通文本。

注意：

识别顺序不代表类型一定互斥。

例如：

`明天下午三点给张先生打电话，号码 13800000000`

可能同时识别：

- 日期。
- 电话号码。
- 待处理事项。

系统需要保留多个识别字段，但主类型只能选择一个。

## 11.5 AI 扩展

未来可以接入 AI 模型处理复杂自然语言。

但是 AI 不是第一版的必需依赖。

建议采用：

规则识别优先 → 低置信度再考虑 AI → 用户最终确认。

不要将用户所有私人内容默认发送给第三方模型。

如果接入 AI：

- 必须明确数据处理方式。
- 提供关闭 AI 识别的选项。
- 优先只发送必要文本。
- 不发送无关附件。
- 处理失败时降级到普通文本保存。

---

# 十二、安全与隐私设计

SnapBox 保存的内容可能包含用户的地址、电话号码、订单信息和私人图片，因此隐私必须作为基础能力。

## 12.1 用户身份

所有业务接口从服务端登录上下文中获取 user\_id。

禁止：

```
recordService.getRecord(id, request.getUserId());
```

推荐：

```
Long userId = StpUtil.getLoginIdAsLong();

recordService.getRecord(id, userId);
```

前端不能通过修改请求参数访问其他用户的数据。

## 12.2 数据隔离

所有查询必须包含：

```
WHERE user_id = ?
AND deleted = 0
```

更新和删除同样需要校验 user\_id。

## 12.3 文件安全

- 文件上传后使用随机存储 Key。
- 文件访问必须校验权限。
- 私有附件不能直接公开。
- 限制文件类型和文件大小。
- 避免在日志中记录图片内容。
- 删除记录后按照策略清理附件。

## 12.4 接口安全

- HTTPS。
- 登录令牌有效期。
- 请求频率限制。
- 参数校验。
- SQL 参数化。
- 异常信息脱敏。
- 上传文件安全检查。

## 12.5 隐私合规

需要提供：

- 用户协议。
- 隐私政策。
- 个人信息处理说明。
- 账号注销。
- 数据删除能力。
- 必要的授权说明。

根据微信平台当时的审核和隐私规范完成配置。

---

# 十三、性能与体验要求

## 13.1 页面性能

目标：

- 首页尽可能快速展示。
- 不等待所有统计数据加载完毕才展示输入框。
- 图片采用缩略图。
- 列表分页加载。
- 搜索请求防抖。
- 避免重复请求。

## 13.2 接口性能

建议初期目标：


| 接口   | 目标            |
| ---- | ------------- |
| 用户登录 | 正常网络下 2 秒内    |
| 首页数据 | 正常网络下 1 秒内    |
| 记录创建 | 正常网络下 1 秒内    |
| 记录详情 | 正常网络下 1 秒内    |
| 搜索   | 常规数据量下 1 秒内   |
| 文本识别 | 常规文本下 500ms 内 |


这些是初期优化目标，不是对所有网络环境的保证。

## 13.3 容错要求

- 识别失败允许保存。
- 上传失败允许重试。
- 网络断开不丢失当前输入。
- 重复点击保存应防止产生重复记录。
- 请求超时需要有明确提示。
- 图片上传与记录创建需要考虑失败后的清理机制。

---

# 十四、测试方案

## 14.1 功能测试


| 模块  | 测试内容           |
| --- | -------------- |
| 登录  | 首次登录、重复登录、失效登录 |
| 收纳  | 普通文字、链接、电话、地址  |
| 识别  | 正确识别、错误识别、无法识别 |
| 图片  | 上传、预览、删除、失败重试  |
| 分类  | 自动分类、手动修改      |
| 标签  | 创建、编辑、删除、筛选    |
| 搜索  | 标题、内容、标签搜索     |
| 状态  | 待处理、完成、归档、恢复   |
| 提醒  | 创建、修改、取消、发送失败  |
| 权限  | 不同用户之间的数据隔离    |


## 14.2 重点边界测试

必须覆盖：

1. 空内容。
2. 超长文本。
3. 多个网址。
4. 多个电话号码。
5. 日期表达不明确。
6. 内容中同时存在金额和电话。
7. 图片上传中断。
8. 重复提交。
9. 删除后再次访问。
10. 访问其他用户的记录 ID。
11. 登录令牌过期。
12. 提醒时间已经过去。
13. 用户取消订阅消息授权。
14. 记录删除后提醒是否正确取消。

## 14.3 验收标准

第一版上线前必须满足：

- 用户能够通过微信登录。
- 用户能够快速保存文字。
- 用户能够保存网页链接。
- 用户能够上传图片。
- 系统可以识别常见信息类型。
- 用户可以手动调整识别结果。
- 用户可以搜索历史记录。
- 用户可以编辑、删除和恢复记录。
- 不同用户的数据严格隔离。
- 弱网情况下不会轻易丢失输入内容。
- 核心页面没有明显布局问题。
- 不存在明显的隐私和权限漏洞。

---

# 十五、开发计划

采用分阶段开发方式，不建议一开始就把所有功能全部实现。

## 第一阶段：基础工程

目标：建立完整工程。

任务：

- 创建 UniApp 项目。
- 配置 Vue 3、TypeScript。
- 配置 uView Plus。
- 配置 Pinia。
- 建立统一 API 请求封装。
- 创建 Spring Boot 工程。
- 配置 MyBatis-Flex。
- 配置 MySQL。
- 配置 Sa-Token。
- 配置 Knife4j。
- 创建数据库。
- 创建统一异常处理。
- 创建统一响应结构。

交付物：

- 前端基础工程。
- 后端基础工程。
- 数据库初始化脚本。
- 项目 README。

## 第二阶段：首页和基础 UI

目标：完成可以实际操作的页面。

任务：

- 首页。
- 收纳列表。
- 搜索页面。
- 详情页面。
- 个人中心。
- 底部导航。
- 空状态。
- 加载状态。
- 统一设计规范。

要求：

先完成页面和交互，再逐步接入后端。

## 第三阶段：核心收纳功能

任务：

- 微信登录。
- 创建记录。
- 编辑记录。
- 删除记录。
- 记录列表。
- 记录详情。
- 状态管理。
- 搜索。
- 最近收纳。
- 首页统计。

这是第一个完整可用版本。

## 第四阶段：自动识别

任务：

- URL 识别。
- 电话号码识别。
- 日期识别。
- 金额识别。
- 地址识别。
- 识别结果展示。
- 手动修改识别结果。
- 识别失败降级处理。

## 第五阶段：图片与标签

任务：

- 图片上传。
- 图片预览。
- 附件管理。
- 标签创建。
- 标签编辑。
- 标签筛选。
- 图片 OCR（可作为本阶段后续任务）。

## 第六阶段：提醒与完善

任务：

- 创建提醒。
- 取消提醒。
- 后端定时扫描。
- 微信订阅消息。
- 提醒失败处理。
- 回收站。
- 用户数据导出。
- 账号注销。

## 第七阶段：测试与上线

任务：

- 完整功能测试。
- 数据权限测试。
- 接口安全测试。
- 页面兼容性测试。
- 性能测试。
- 微信小程序审核。
- 正式环境部署。
- 日志和异常监控。

---

# 十六、第一版范围控制

为了避免项目越做越大，第一版必须严格控制功能。

## 16.1 第一版必须实现


| 功能     | 是否必须 |
| ------ | ---- |
| 微信登录   | 是    |
| 快速收纳   | 是    |
| 文字保存   | 是    |
| 链接保存   | 是    |
| 图片保存   | 是    |
| URL 识别 | 是    |
| 电话识别   | 是    |
| 日期识别   | 是    |
| 基础分类   | 是    |
| 搜索     | 是    |
| 编辑和删除  | 是    |
| 完成和归档  | 是    |
| 基础个人中心 | 是    |
| 用户数据隔离 | 是    |


## 16.2 第一版可以暂缓


| 功能      | 原因            |
| ------- | ------------- |
| AI 智能整理 | 增加成本和隐私处理复杂度  |
| OCR     | 可在核心流程稳定后增加   |
| 家庭共享    | 需要重新设计成员和权限体系 |
| 多人协作    | 非核心需求         |
| 复杂统计    | 对核心价值帮助有限     |
| 会员系统    | 先验证产品价值       |
| 运营后台    | 初期可以使用基础运维方式  |
| 浏览器扩展   | 当前只做微信小程序     |
| 独立 App  | 当前不考虑         |


---

# 十七、后续扩展方向

在第一版得到真实使用反馈后，可以逐步增加：

## 17.1 智能整理

- 自动生成标题。
- 自动提取关键词。
- 自动推荐标签。
- 相似记录推荐。
- 重复内容检测。

## 17.2 图片智能识别

- 图片 OCR。
- 图片文字搜索。
- 图片内容分类。
- 截图信息提取。

## 17.3 家庭共享

- 创建家庭空间。
- 邀请家庭成员。
- 共享部分收纳记录。
- 成员权限控制。

## 17.4 数据导出

- 导出 Markdown。
- 导出 CSV。
- 导出 JSON。
- 图片附件打包。

## 17.5 信息生命周期

- 自动归档。
- 到期提醒。
- 长期保存。
- 重复信息提示。
- 定期清理。

---

# 十八、产品运营与商业化思路

第一阶段不建议加入付费墙。

首先观察：

- 用户每天收纳多少条信息。
- 哪些内容类型最常用。
- 搜索使用频率。
- 用户是否会再次打开。
- 用户是否经常保存图片。
- 提醒功能是否真正被使用。

未来可能的高级功能：


| 功能      | 可能的商业化方向 |
| ------- | -------- |
| 大容量附件   | 高级会员     |
| OCR 识别  | 高级会员     |
| AI 自动整理 | 按量或会员    |
| 数据导出    | 高级会员     |
| 多设备同步   | 高级会员     |
| 家庭共享    | 高级会员     |


以上只是可能的方向，需要先验证用户需求，不能仅凭功能数量决定收费。

---

# 十九、项目开发约束

所有 AI 编程工具必须遵守以下规范。

## 19.1 架构约束

1. 前后端分离。
2. 业务模块清晰。
3. 统一 API 规范。
4. 统一异常处理。
5. 统一数据响应结构。
6. 不允许将所有业务逻辑写在 Controller 中。
7. 识别逻辑必须独立。
8. 数据库变更必须提供迁移脚本。
9. 禁止无必要引入复杂中间件。

## 19.2 前端约束

1. 使用 Vue 3 Composition API。
2. 使用 TypeScript。
3. 组件必须有明确职责。
4. 不允许大量复制重复页面代码。
5. API 请求统一封装。
6. 所有页面适配微信小程序。
7. 所有表单必须有明确提示。
8. 不允许为了美观牺牲操作效率。
9. 不允许堆叠无意义的标题、副标题和说明。
10. 所有页面保持统一设计规范。

## 19.3 后端约束

1. 使用 Spring Boot 3。
2. 使用 MyBatis-Flex。
3. 使用 Sa-Token。
4. 所有用户数据操作必须校验所有权。
5. 所有接口必须校验参数。
6. 所有业务异常必须统一处理。
7. 数据库操作优先使用事务保证一致性。
8. 不允许直接拼接 SQL 参数。
9. 不允许将敏感配置提交到 Git。
10. 必须提供 API 文档。

## 19.4 数据安全约束

1. 不信任前端 user\_id。
2. 不允许通过修改记录 ID 访问其他用户数据。
3. 上传文件必须验证权限。
4. 删除操作必须有明确规则。
5. 用户注销必须考虑关联数据处理。
6. 不记录不必要的私人内容到日志。
7. 不默认将用户内容发送给第三方 AI 服务。

---

# 二十、最终产品定义

SnapBox 的第一版只围绕三个核心动作：

## 1. 收进来

用户可以快速保存：

- 文字。
- 链接。
- 图片。
- 电话。
- 地址。
- 日期事项。

## 2. 整理好

系统自动识别：

- 内容类型。
- 标题建议。
- 日期。
- 金额。
- 电话。
- URL。

用户可以修改识别结果。

## 3. 找得到

用户可以：

- 搜索。
- 分类筛选。
- 查看历史记录。
- 查看待处理内容。
- 设置提醒。
- 标记完成。

**产品最终定位：**

SnapBox 是一个让零散信息不再丢失的微信小程序。

它不要求用户学习复杂的笔记方法，也不要求用户花时间整理文件夹。

只需要把信息放进来，剩下的事情尽量交给系统。

---

# 二十一、开发启动建议

建议正式开发顺序：

1. 先完成 UI 设计和页面交互。
2. 再建立前后端基础工程。
3. 完成微信登录。
4. 完成收纳记录 CRUD。
5. 完成自动识别。
6. 完成搜索。
7. 完成图片附件。
8. 完成提醒。
9. 最后进行安全测试和微信审核。

