# 打包开发机准备好的 Windows x64 运行时，不访问网络或读取 .env。
[CmdletBinding()]
param([string]$Maven = 'mvn', [string[]]$MavenOptions = @(), [switch]$SkipTests)

$ErrorActionPreference = 'Stop'
$backend = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$runtime = Join-Path $backend 'recognition-runtime'
$stage = Join-Path $backend 'target/bundled/staged-resources'
$paths = ConvertFrom-StringData -StringData (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $runtime 'paths.properties'))

function Get-EngineFile([string]$Relative, [string]$ExpectedName) {
    if (-not $Relative -or [IO.Path]::IsPathRooted($Relative)) { throw "运行路径必须使用相对路径：$ExpectedName" }
    $full = [IO.Path]::GetFullPath((Join-Path $backend $Relative))
    $prefix = $runtime.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or
        [IO.Path]::GetFileName($full) -ne $ExpectedName -or -not (Test-Path -LiteralPath $full -PathType Leaf)) {
        throw "缺少运行文件 $ExpectedName，请先按 recognition-runtime/README.md 准备。"
    }
    $full
}

$ocr = Get-EngineFile 'recognition-runtime/windows-x64/tesseract/tesseract.exe' 'tesseract.exe'
$ffmpeg = Get-EngineFile $paths.SNAPBOX_FFMPEG_EXECUTABLE 'ffmpeg.exe'
$whisper = Get-EngineFile $paths.SNAPBOX_WHISPER_EXECUTABLE 'whisper-cli.exe'
$model = Get-EngineFile $paths.SNAPBOX_WHISPER_MODEL 'ggml-base.bin'
$ocrDir = Split-Path -Parent $ocr
$ffmpegDir = Split-Path -Parent $ffmpeg
$whisperDir = Split-Path -Parent $whisper
$zh = Join-Path $ocrDir 'tessdata/chi_sim.traineddata'
$en = Join-Path $ocrDir 'tessdata/eng.traineddata'
foreach ($language in @($zh, $en)) {
    if (-not (Test-Path -LiteralPath $language -PathType Leaf)) { throw "缺少 OCR 语言包：$language" }
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Directory]::CreateDirectory($stage) | Out-Null
$temp = Join-Path $stage ('runtime-' + [guid]::NewGuid().ToString('N') + '.tmp')
$zipPath = Join-Path $stage 'windows-x64.zip'

function Add-Entry($Zip, [string]$File, [string]$Name) {
    if ((Get-Item -LiteralPath $File).Length -eq 0) { throw "运行文件为空：$Name" }
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($Zip, $File, $Name, [IO.Compression.CompressionLevel]::Fastest) | Out-Null
}

try {
    $zip = [IO.Compression.ZipFile]::Open($temp, [IO.Compression.ZipArchiveMode]::Create)
    try {
        Add-Entry $zip $ocr 'tesseract/tesseract.exe'
        Add-Entry $zip $zh 'tesseract/tessdata/chi_sim.traineddata'
        Add-Entry $zip $en 'tesseract/tessdata/eng.traineddata'
        Add-Entry $zip $ffmpeg 'ffmpeg/ffmpeg.exe'
        Add-Entry $zip $whisper 'whisper/whisper-cli.exe'
        Add-Entry $zip $model 'models/ggml-base.bin'
        Add-Entry $zip (Join-Path $runtime 'THIRD-PARTY-NOTICES.md') 'notices/THIRD-PARTY-NOTICES.md'
        foreach ($engine in @(@{Dir=$ocrDir; Name='tesseract'}, @{Dir=$ffmpegDir; Name='ffmpeg'}, @{Dir=$whisperDir; Name='whisper'})) {
            foreach ($dll in (Get-ChildItem -File -LiteralPath $engine.Dir -Filter '*.dll' | Sort-Object Name)) {
                Add-Entry $zip $dll.FullName ($engine.Name + '/' + $dll.Name)
            }
        }
        $docs = Join-Path $ocrDir 'doc'
        if (Test-Path -LiteralPath $docs -PathType Container) {
            foreach ($notice in (Get-ChildItem -File -LiteralPath $docs | Where-Object {$_.Name -match '^(LICENSE|NOTICE|AUTHORS|COPYING|README)'} | Sort-Object Name)) {
                Add-Entry $zip $notice.FullName ('tesseract/doc/' + $notice.Name)
            }
        }
        foreach ($kind in @(@{Dir=(Split-Path -Parent $ffmpegDir); Name='ffmpeg'}, @{Dir=$whisperDir; Name='whisper'})) {
            foreach ($notice in (Get-ChildItem -File -LiteralPath $kind.Dir | Where-Object {$_.Name -match '^(LICENSE|NOTICE|COPYING|README)'} | Sort-Object Name)) {
                Add-Entry $zip $notice.FullName ('notices/' + $kind.Name + '/' + $notice.Name)
            }
        }
    } finally { $zip.Dispose() }
    $sha = (Get-FileHash -LiteralPath $temp -Algorithm SHA256).Hash.ToLowerInvariant()
    Move-Item -LiteralPath $temp -Destination $zipPath -Force
    [IO.File]::WriteAllText($zipPath + '.sha256', ($sha + "`n"), [Text.Encoding]::ASCII)
} finally {
    if (Test-Path -LiteralPath $temp -PathType Leaf) { Remove-Item -LiteralPath $temp -Force }
}

Push-Location -LiteralPath $backend
try {
    $arguments = @($MavenOptions) + @('-Pbundle-recognition')
    if ($SkipTests) { $arguments += '-DskipTests' }
    & $Maven @arguments 'package'
    if ($LASTEXITCODE -ne 0) { throw "后端打包失败（Maven $LASTEXITCODE）" }
} finally { Pop-Location }

# 直接检查成品内的资源，避免误把瘦 JAR 当作可移植包交付。
$jar = Get-Item -LiteralPath (Join-Path $backend 'target/bundled/snapbox-server-1.0.0-windows-x64.jar')
$bundle = [IO.Compression.ZipFile]::OpenRead($jar.FullName)
try {
    $payload=$bundle.GetEntry('BOOT-INF/classes/snapbox-recognition/windows-x64.zip')
    $digest=$bundle.GetEntry('BOOT-INF/classes/snapbox-recognition/windows-x64.zip.sha256')
    if (-not $payload -or -not $digest -or $payload.Length -ne (Get-Item -LiteralPath $zipPath).Length) { throw 'JAR 中缺少完整的识别资源' }
} finally { $bundle.Dispose() }
Write-Host ('内置识别 JAR：' + $jar.FullName + '（' + [Math]::Round($jar.Length / 1MB, 1) + ' MiB）')
