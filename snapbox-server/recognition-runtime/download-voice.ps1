#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidatePattern('^(?:https?|socks5h?)://\S+$')]
    [string] $Proxy
)

$ErrorActionPreference = 'Stop'
$curl = (Get-Command curl.exe -CommandType Application -ErrorAction Stop).Source
$https = @('--fail', '--show-error', '--location', '--max-redirs', '8', '--proto', '=https', '--proto-redir', '=https', '--connect-timeout', '30')
# 显式指定时只传给本次下载的 curl，不写入系统或 Git 的代理配置。
if ($Proxy) { $https += @('--proxy', $Proxy) }
$cache = Join-Path $PSScriptRoot '.downloads'
$models = Join-Path $PSScriptRoot 'models'
New-Item -ItemType Directory -Force -Path $cache, $models | Out-Null

function Receive-VerifiedFile([string] $Url, [string] $Digest, [string] $Destination, [long] $MaxBytes) {
    $name = [IO.Path]::GetFileName($Destination)
    if ((Test-Path -LiteralPath $Destination -PathType Leaf) -and
        (Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash -eq $Digest) {
        Write-Host "已校验本地文件，跳过下载：$name"
        return
    }

    # 临时文件校验成功后再改名，避免 Java 把未下完的模型当成可用文件。
    Write-Host "正在下载：$name"
    $partial = $Destination + '.' + [guid]::NewGuid().ToString('N') + '.partial'
    try {
        # curl 重试时直接写临时文件，校验通过前不替换目标。
        & $curl @https --progress-bar --retry 2 --retry-delay 2 --retry-max-time 120 --max-time 900 --max-filesize $MaxBytes --output $partial $Url
        if ($LASTEXITCODE -ne 0) { throw "下载失败（curl $LASTEXITCODE）: $name" }
        if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $Digest) {
            throw "SHA-256 不匹配: $name"
        }
        Move-Item -LiteralPath $partial -Destination $Destination -Force
    } finally {
        if (Test-Path -LiteralPath $partial -PathType Leaf) { Remove-Item -LiteralPath $partial }
    }
}

function Expand-VerifiedEngine([string] $Archive, [string] $Digest, [string] $Folder, [string] $Executable) {
    # 只传入已校验的压缩包。保留发布包的目录结构和 DLL，避免混用不同版本。
    $revision = $Digest.Substring(0, 12).ToLowerInvariant()
    $target = Join-Path $PSScriptRoot "windows-x64/$Folder/$revision"
    Expand-Archive -LiteralPath $Archive -DestinationPath $target -Force
    $found = @(Get-ChildItem -LiteralPath $target -Recurse -File -Filter $Executable)
    if ($found.Count -ne 1) { throw "压缩包中未找到唯一的 $Executable" }
    return $found[0].FullName.Replace('\', '/')
}

function Get-PublishedDigest([string[]] $Lines, [string] $FileName) {
    $pattern = '^([0-9a-f]{64})[ \t]+\*?' + [regex]::Escape($FileName) + '$'
    $digests = @(foreach ($line in $Lines) {
        if ($line.Trim() -match $pattern) { $Matches[1] }
    })
    if ($digests.Count -ne 1) { throw "发布校验列表中没有唯一的 SHA-256：$FileName" }
    return $digests[0]
}

function Install-Ffmpeg {
    $releaseUrl = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest'
    $fileName = 'ffmpeg-n8.1-latest-win64-lgpl-shared-8.1.zip'
    $archive = Join-Path $cache $fileName
    $checksumFile = Join-Path $cache 'checksums.sha256'

    # 优先复用已验证的下载，也支持手动放入同一发布版的 ZIP 和校验文件。
    if ((Test-Path -LiteralPath $archive -PathType Leaf) -and
        (Test-Path -LiteralPath $checksumFile -PathType Leaf) -and
        (Get-Item -LiteralPath $archive).Length -le 250MB -and
        (Get-Item -LiteralPath $checksumFile).Length -le 64KB) {
        $digest = $null
        try { $digest = Get-PublishedDigest (Get-Content -LiteralPath $checksumFile) $fileName }
        catch { Write-Warning $_.Exception.Message }
        if ($digest -and (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -eq $digest) {
            Write-Host "已校验本地文件，跳过下载：$fileName"
            return (Expand-VerifiedEngine $archive $digest 'ffmpeg' 'ffmpeg.exe')
        }
        Write-Warning 'FFmpeg 本地 ZIP 或校验文件不匹配，将重新下载。'
    }

    # 公开发布附件不需要 api.github.com。校验列表在 ZIP 校验成功后才保存为缓存。
    Write-Host '正在下载 FFmpeg 发布校验文件：checksums.sha256'
    [string[]] $lines = & $curl @https --silent --max-time 45 --max-filesize 65536 "$releaseUrl/checksums.sha256"
    if ($LASTEXITCODE -ne 0) { throw "无法下载 FFmpeg 发布校验文件（curl $LASTEXITCODE）" }
    $digest = Get-PublishedDigest $lines $fileName
    Receive-VerifiedFile "$releaseUrl/$fileName" $digest $archive 250MB
    [IO.File]::WriteAllLines($checksumFile, $lines, [Text.Encoding]::ASCII)
    return (Expand-VerifiedEngine $archive $digest 'ffmpeg' 'ffmpeg.exe')
}

$failed = @()
$model = Join-Path $models 'ggml-base.bin'
try {
    # 固定多语言模型的版本与校验值，不误用只支持英文的 .en 权重。
    Receive-VerifiedFile 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin?download=true' `
        '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe' $model 147951465
    Write-Host "模型已就绪：$model"
} catch { $failed += 'ggml-base.bin'; Write-Warning $_.Exception.Message }
try {
    # 固定 b5907 发布包的 SHA-256，沿用已通过上游校验的缓存文件名。
    $digest = 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b'
    $archive = Join-Path $cache 'ecca07b277d9-whisper-bin-x64.zip'
    Receive-VerifiedFile 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip' `
        $digest $archive 9168428
    $whisper = Expand-VerifiedEngine $archive $digest 'whisper' 'whisper-cli.exe'
    Write-Host "Whisper 已就绪：$whisper"
} catch { $failed += 'whisper.cpp'; Write-Warning $_.Exception.Message }
try {
    $ffmpeg = Install-Ffmpeg
    Write-Host "FFmpeg 已就绪：$ffmpeg"
} catch { $failed += 'FFmpeg'; Write-Warning $_.Exception.Message }

if ($failed.Count) { throw ('以下文件尚未准备好：' + ($failed -join '、')) }

function ConvertTo-PortablePath([string] $Path) {
    $root = $PSScriptRoot.Replace('\', '/').TrimEnd('/') + '/'
    $absolute = $Path.Replace('\', '/')
    if (-not $absolute.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
        throw '识别文件不在 recognition-runtime 目录下'
    }
    return 'recognition-runtime/' + $absolute.Substring($root.Length)
}

# 只记录相对于后端目录的位置。全部文件通过校验后才更新，不改已有 .env 或运行程序。
$paths = Join-Path $PSScriptRoot 'paths.properties'
$partial = $paths + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
try {
    [IO.File]::WriteAllLines($partial, [string[]] @(
        '# Generated by download-voice.ps1. Relative to snapbox-server.'
        "SNAPBOX_FFMPEG_EXECUTABLE=$(ConvertTo-PortablePath $ffmpeg)"
        "SNAPBOX_WHISPER_EXECUTABLE=$(ConvertTo-PortablePath $whisper)"
        "SNAPBOX_WHISPER_MODEL=$(ConvertTo-PortablePath $model)"
    ), [Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $partial -Destination $paths -Force
} finally {
    if (Test-Path -LiteralPath $partial -PathType Leaf) { Remove-Item -LiteralPath $partial }
}
Write-Host '已生成 recognition-runtime/paths.properties。重启后端即可读取，不必在 .env 写入绝对路径。'
