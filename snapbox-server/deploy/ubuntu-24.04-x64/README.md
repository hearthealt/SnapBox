# Ubuntu x64：Actions 打包后自动上传

构建完成后，GitHub 保留产物，独立的上传任务再通过 SSH 将 **JAR 和 `.sha256`** 传到服务器。整个过程不经过开发电脑，不会上传 `.env`，也**不替换运行中的 JAR、不执行重启、不清理历史版本**。

CI 版本格式是 **`基础版本-build.运行编号.尝试次数`**。例如第 52 次工作流首次打包输出 `1.0.0-build.52.1`；重新打包则为 `1.0.0-build.52.2`。版本写入本次 Maven 构建、JAR 文件名和 GitHub 产物名，不修改仓库 `pom.xml` 或本地默认版本。

## 1. 准备服务器接收目录和 SSH 密钥

- 用可以 SSH 登录的**普通账号**，建议为 CI 单独创建 `snapbox-upload`，不要给它 `sudo` 权限。SSH 密钥认证仍需要登录用户名，但不用开启密码认证，也不需要修改已有的 `sshd` 密码策略。
- 建立与应用运行目录分开的接收目录，例如用管理员权限执行：

  ```bash
  sudo install -d -m 0750 -o snapbox-upload -g snapbox-upload /opt/snapbox-incoming
  ```

  目录须已存在，并允许该账号写入。使用不含空格的绝对路径，保留版本需要额外磁盘空间。
- 建议生成一对仅供此工作流使用的 Ed25519 密钥。可在本机 PowerShell 执行 `ssh-keygen -t ed25519 -f "$HOME/.ssh/snapbox-actions-upload" -C snapbox-actions-upload`。工作流无法交互输入密钥口令，请使用专用的无口令密钥，不要把日常登录私钥交给工作流。
- 将 `.pub` 文件中的公钥整行加入服务器该账号的 `~/.ssh/authorized_keys`。可以给这条公钥加 `restrict ` 前缀来关闭转发和终端分配，但不要禁止命令和 SFTP。`.ssh` 和 `authorized_keys` 分别应为 `700` 和 `600`，且归该账号所有。
- 在可信的服务器终端核对 SSH **主机公钥**，例如 `/etc/ssh/ssh_host_ed25519_key.pub`。把地址和公钥组装成一条 `known_hosts` 记录（公钥部分不带末尾注释）。默认 22 端口用 `服务器地址 ssh-ed25519 公钥`；如端口为 2222，用 `[服务器地址]:2222 ssh-ed25519 公钥`。该地址要与下方 `SNAPBOX_SSH_HOST` 一致。连接时严格验证主机身份，主机密钥变更需重新核对并更新。

> GitHub 的 Ubuntu runner 必须能访问服务器的 SSH 地址和端口。网站 HTTPS 正常不代表 SSH 可达；如果网站域名只指向 CDN 或反向代理，请填真实 SSH 主机地址。

## 2. 在 GitHub 配置上传任务

在仓库 **Settings → Environments** 创建 `snapbox-upload` 环境。建议设为只允许 `main`，然后在该环境的 **Environment secrets** 添加：

| Secret | 填什么 |
|---|---|
| `SNAPBOX_SSH_HOST` | SSH 的 IP 或域名。不带 `https://`、端口或 IPv6 方括号 |
| `SNAPBOX_SSH_PORT` | SSH 端口。不设置则默认 `22` |
| `SNAPBOX_SSH_USER` | 服务器上的 SSH 用户名，例如 `snapbox-upload` |
| `SNAPBOX_SSH_PRIVATE_KEY` | 专用私钥的完整多行内容，包括首尾标记。不是 `.pub` 文件 |
| `SNAPBOX_SSH_KNOWN_HOSTS` | 上一步核验的 `known_hosts` 记录，非主机私钥 |
| `SNAPBOX_UPLOAD_DIR` | 上传根目录，例如 `/opt/snapbox-incoming` |

配置齐全后，在 **Settings → Secrets and variables → Actions → Variables** 新建**仓库变量** `SNAPBOX_UPLOAD_ENABLED`，值填 `true`。不设置此开关时，只打包并保留 GitHub 产物，不连接服务器。私钥不要写进仓库、应用的 `.env` 或聊天消息。

## 3. 验证

1. 在 GitHub **Actions → 打包 Ubuntu x64 内置识别 JAR → Run workflow**，选择 `main`。之后满足原工作流触发条件的 `main` 构建也会自动上传。
2. 打包成功后，查看 **SSH 上传到 Ubuntu（不部署）** 是否成功。服务器先使用隐藏临时目录接收，验证 SHA-256 后才把完整版本放到以下位置（示例）：

   ```text
   /opt/snapbox-incoming/1.0.0-build.52.1/
     snapbox-server-1.0.0-build.52.1-linux-x64.jar
     snapbox-server-1.0.0-build.52.1-linux-x64.jar.sha256
   ```

3. 如需手工复核，在该版本目录执行 `sha256sum -c snapbox-server-1.0.0-build.52.1-linux-x64.jar.sha256`。如果上传或校验失败，查看该任务日志；同名版本不会被覆盖，GitHub 上的构建产物仍可用。上传成功后由管理员自行选择何时切换运行版本。
