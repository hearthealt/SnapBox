# SnapBox 附件识别运行文件

后端引擎、语言包和模型集中放在这里。开发时可直接从本目录使用；交付时可以分别构建 **Windows x64** 和 **Ubuntu 24.04 x64** 的内置识别 JAR，不用在目标机器再复制本目录。引擎、模型及下载缓存不进 Git，不进小程序；普通 JAR 也不包含它们。

```text
recognition-runtime/
├─ windows-x64/
│  ├─ tesseract/          OCR 可执行文件、DLL、tessdata/chi_sim 和 eng
│  ├─ ffmpeg/             解码器及发布包 DLL
│  └─ whisper/            CPU 版 whisper-cli 及发布包 DLL
├─ models/
│  └─ ggml-base.bin        多语言语音模型，中文不要用 ggml-base.en.bin
├─ paths.properties       脚本生成的相对路径
└─ .downloads/            原始发布包和下载临时文件
```

## 在 Windows x64 准备文件

- **OCR**：可从已有 Tesseract 安装目录复制 `tesseract.exe`、同级 DLL、`tessdata/chi_sim.traineddata`、`tessdata/eng.traineddata` 和随附许可说明。在本目录执行 `& .\windows-x64\tesseract\tesseract.exe --list-langs`，确认输出的语言目录是这里，并包含 `chi_sim`、`eng`。
- **语音转写**：从仓库根目录在能访问 GitHub、Hugging Face 的 PowerShell 运行下方命令。脚本下载并校验 Whisper 的 [Windows x64 CPU 包（b5907）](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907)、[FFmpeg Windows x64 8.1 LGPL shared ZIP](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/latest) 和 [ggml-base 多语言模型](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-base.bin)，然后解压到上述目录。遇到网络或校验失败会报错，不会用不完整文件替换可用文件。

```powershell
& .\snapbox-server\recognition-runtime\download-voice.ps1
```

如果报 `curl: (28) Connection timed out`，先等当前脚本结束。如果本机已开启 HTTP 或混合代理，可只对这次下载指定代理（按实际端口修改）：

```powershell
& .\snapbox-server\recognition-runtime\download-voice.ps1 -Proxy 'http://127.0.0.1:7890'
```

代理参数不改系统、Git 或 `.env`。文件下载的连接超时为 30 秒，遇到临时错误最多额外重试两次。若只在下载模型时失败，也可用浏览器从上述模型发布页下载，把 `ggml-base.bin` 放到本目录的 `models/` 下，再运行脚本；SHA-256 校验通过会直接复用。

引擎下载使用发布附件直链，不访问 `api.github.com`。如果附件直链也返回 403，可以去掉 `-Proxy` 重试；已验证的文件不会重复下载。如果仍受网络限制，可在浏览器打开上面的 FFmpeg 发布页，从**同一发布**的附件中取 `ffmpeg-n8.1-latest-win64-lgpl-shared-8.1.zip` 和 `checksums.sha256`，原名放到本目录的 `.downloads/`。重新运行脚本，它会校验 ZIP 并解压，无需再联网取这两项。

脚本成功后会生成 `paths.properties`，不需要将盘符或完整路径写入 `.env`。从仓库根目录或 `snapbox-server/` 启动，后端都会自动读取；便携 OCR 默认使用这里的 `tesseract.exe` 和 `tessdata/`。之前如果在 `.env` 填过引擎、模型路径（包括空值），请删除这些旧覆盖项或改成相对路径。实际使用设置项与验证步骤见[引擎配置](../../docs/06-内容识别与搜索.md#5-附件识别和本机引擎)。

**换另一台 Windows x64 电脑**时，复制 `windows-x64/`、`models/` 和 `paths.properties` 到新项目的同一位置即可；`.downloads/` 只用于重装，可不复制。单独 Git 克隆不会带上程序或模型，需要另行复制或准备。不要只复制 `.exe`，同级 DLL 和 `tessdata/` 要一起保留。其他平台需准备本机版本的程序。

## 构建和运行内置 JAR

1. **构建机**按上文准备完整文件，使用 Java 21 和 Maven，从仓库根目录执行：

   ```powershell
   & .\snapbox-server\tools\package-recognition.ps1
   ```

   脚本只打包准备好的 Tesseract、`chi_sim`/`eng`、FFmpeg、whisper-cli、同目录 DLL、`ggml-base.bin` 及通知文件，不读 `.env`，也不下载引擎。Maven 依赖若未缓存，仍需要可用的 Maven 仓库。成品为 `snapbox-server/target/bundled/snapbox-server-1.0.0-windows-x64.jar`；普通构建仍输出不含识别文件的 `target/snapbox-server-1.0.0.jar`。
2. **目标 Windows x64** 只需复制该 JAR（不带 `recognition-runtime/`），安装 Java 21 x64，按[后端说明](../README.md)单独配置 MySQL 和 `.env`，并指向实际要用的私有媒体目录。跨机搬迁既有数据仍需迁移 MySQL 和用户媒体。操作系统和 CPU 须能运行所选的 Windows x64 本机发行包。不要把 `.env` 或媒体目录和公开发布包一起发出。
3. 在目标运行目录执行 `java -jar .\snapbox-server-1.0.0-windows-x64.jar`。第一次启动会校验 SHA-256、解包到当前工作目录的 `.snapbox-recognition/windows-x64-<SHA256>/`；同版本重启复用缓存。当前成品约 317 MiB，展开另加约 527 MiB；建议至少留 1 GiB 给 JAR 与对应缓存，媒体、临时文件和并行保留的旧版另计。
4. 可用 `SNAPBOX_RECOGNITION_CACHE_DIR` 指定服务账号专用的可写本地目录，避免网页静态目录或多用户共写。外部引擎显式路径仍优先；想走内置默认，请移除旧覆盖行并从没有外部 `recognition-runtime/paths.properties` 的目标目录启动。缓存受损时先停用共享该目录的进程，再删除日志对应的 `windows-x64-<SHA256>` 子目录，下一次启动会重新解包。换版本以后可按同样方式清理不再使用的旧缓存。
5. 单包验收：在干净目录启动 → 日志出现「内置识别引擎已就绪」且 `/healthz` 为 `UP` → 上传含已知文字的合成图片、合成普通话 MP3，并请求两种附件识别 → 均应返回 `READY` 且命中预期文字 → 停止后重启，确认对应版本的 `.ready` 未重建。`UP` 只说明后端连接和表结构正常，不替代实际识别请求。

Windows 资源不能在 Linux 上运行；Ubuntu 部署使用下节的包。对外发布前按实际版本核对 [第三方通知](THIRD-PARTY-NOTICES.md)及各二进制的许可证和相应源码交付要求。

## 构建 Ubuntu 24.04 x64 内置 JAR

**入口一：GitHub Actions。** 将后端或打包配置的改动推送到 `main` 时，[Linux 打包工作流](../../.github/workflows/package-linux-x64.yml)自动触发；也可从 **Actions → 打包 Ubuntu x64 内置识别 JAR → Run workflow** 手动重跑。工作流在 Ubuntu 24.04 x64 安装构建依赖、准备并校验模型，执行真实 OCR／转写测试后保留 `snapbox-ubuntu-24.04-x64-<版本>` 产物；每次打包版本不同（如 `1.0.0-build.52.1`）。构建不需要生产服务器的 `.env`、MySQL 或 SSH 凭据。可另外开启 [打包成功后通过 SSH 自动上传](../deploy/ubuntu-24.04-x64/README.md)，不影响运行中的服务。

**入口二：自己的 Ubuntu 24.04 x64 构建机**（包括符合条件的 WSL）。建议用构建机，不在生产服务器安装编译器。从仓库根目录执行：

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends openjdk-21-jdk-headless maven git build-essential cmake curl ca-certificates ffmpeg tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng zip unzip python3 fonts-dejavu-core
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
bash snapbox-server/tools/package-recognition-linux.sh
```

- 只在构建阶段准备文件。`recognition-runtime/models/ggml-base.bin` 已存在且校验正确就复用，否则文件缺失时下载固定版本；校验失败不会覆盖已有文件。Linux 用 Ubuntu 原生 Tesseract、FFmpeg 和库，以及编译的 CPU 版 Whisper；**不会使用 Windows 的 `.exe` 或 DLL**。
- JAR 位于 `snapbox-server/target/bundled-linux-x64/snapbox-server-1.0.0-linux-x64.jar`，同目录有 `.jar.sha256`；脚本会核对 JAR 内 ZIP 的 SHA-256。若只想输出 Linux 资源，给脚本加 `--prepare-only`，将 `snapbox-server/target/bundled-linux-x64/staged-resources/` 的 `linux-x64.zip` 和 `linux-x64.zip.sha256` 一起带回 Windows，再在仓库根目录执行：

  ```powershell
  & .\snapbox-server\tools\package-recognition-linux.ps1 -RuntimeZip 'D:/Downloads/linux-x64.zip'
  ```

  该命令在 Windows 校验 Linux ELF、模型和归档摘要、打成 JAR，不在 Windows 运行 Linux 程序。首次实跑需在目标 Ubuntu 上按下一节验收。

## 部署 Ubuntu 24.04 x64 内置 JAR

1. 目标服务器准备 Java 21 x64、可访问的 MySQL 和私有媒体目录。将选定的 `snapbox-server-<版本>-linux-x64.jar` 与服务器自己的 `.env` 放在同一运行目录；不要复制 Windows 的 `recognition-runtime/` 或 `.env` 中的旧引擎路径。若启用 `prod`，按[后端说明](../README.md)配置 `SNAPBOX_CURSOR_SECRET`。
2. 在此目录运行 `java -jar snapbox-server-1.0.0-linux-x64.jar`（将示例文件名替换为实际版本）。`systemd` 要把 `WorkingDirectory` 指向这里。引擎首次自动解包到 `.snapbox-recognition/linux-x64-<SHA256>/`；服务器不下载引擎，也不用另外安装 Tesseract、FFmpeg 或 Whisper。应用账号必须有缓存目录写入、执行权限，缓存不要放在 `noexec` 文件系统或公开媒体目录。
3. 启动日志应出现 `platform=linux-x64` 的「内置识别引擎已就绪」。`/healthz` 为 `UP` 后，用测试图片和录音验证两种附件识别；仅健康检查不验证识别。该包以 Ubuntu 24.04 x64 构建，依赖目标系统 glibc，不用于 ARM64 或承诺兼容其他发行版。

macOS、其他 Linux 发行版或其他架构可以运行普通 JAR，使用各自的本机引擎和同一个兼容模型。
