# SnapBox 附件识别运行文件

后端的引擎和模型集中放在这里。本目录暂用于本地联调和准备 JAR 内置资源，**目前不会打包进 JAR**。引擎、模型及下载缓存已排除在 Git 外，小程序也不会携带这些文件。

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

## 准备内置到 JAR 时

确认服务器系统和 CPU 架构后，再准备对应的可执行文件和运行库；Windows 的 `.exe` 不是 Linux 服务器的运行文件，模型可以共用。后端运行时需要先从 JAR 释放匹配平台的资源到本机目录，再调用引擎。目前没有修改 Maven 打包，运行文件仍放在 JAR 外。直接从发布目录运行时可将 `recognition-runtime/` 放在该目录并从该目录启动。
