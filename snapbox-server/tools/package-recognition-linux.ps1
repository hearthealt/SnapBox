# 接收 Ubuntu 构建脚本生成的资源包，在 Windows 上交叉打出 Linux JAR。
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$RuntimeZip, [string]$Maven='mvn', [string[]]$MavenOptions=@())

$ErrorActionPreference='Stop'
$backend=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$inputZip=Get-Item -LiteralPath $RuntimeZip
$inputSha=Get-Item -LiteralPath ($inputZip.FullName + '.sha256')
if ($inputZip.PSIsContainer -or $inputSha.PSIsContainer -or $inputSha.Length -gt 128) { throw '识别资源或校验文件无效' }
$checksum=[IO.File]::ReadAllText($inputSha.FullName).Trim()
if ($checksum -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $inputZip.FullName -Algorithm SHA256).Hash -ine $checksum) {
    throw 'Linux 识别资源 SHA-256 校验不匹配'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($inputZip.FullName)
try {
    $programs=@('tesseract/tesseract','ffmpeg/ffmpeg','whisper/whisper-cli')
    $expanded=($zip.Entries | Measure-Object -Property Length -Sum).Sum
    if ($expanded -gt 1GB -or $zip.Entries.Count -gt 2000) { throw 'Linux 识别资源超过解包限制' }
    $names=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($entry in $zip.Entries) {
        $name=$entry.FullName.TrimEnd('/')
        if ($name -cnotmatch '^[A-Za-z0-9_+./-]{1,220}$' -or $name.Split('/') -ccontains '.' -or
            $name.Split('/') -ccontains '..' -or $name.Split('/') -ccontains '' -or !$names.Add($name)) {
            throw 'Linux 识别归档含无效或重复路径'
        }
    }
    foreach ($name in ($programs + @('lib/libtesseract.so.5','models/ggml-base.bin','tesseract/tessdata/chi_sim.traineddata','tesseract/tessdata/eng.traineddata'))) {
        $entry=$zip.GetEntry($name)
        if (!$entry -or $entry.Length -le 0) { throw "Linux 识别资源缺少 $name" }
        if ($name -eq 'models/ggml-base.bin') {
            $stream=$entry.Open()
            try { $modelHash=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
            finally { $stream.Dispose() }
            if ($modelHash -ine '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe') { throw '语音模型不匹配' }
        }
        if ($programs -ccontains $name) {
            $reader=[IO.BinaryReader]::new($entry.Open())
            try { $header=$reader.ReadBytes(20) } finally { $reader.Dispose() }
            if ($header.Length -lt 20 -or [BitConverter]::ToString($header,0,6) -ne '7F-45-4C-46-02-01' -or
                [BitConverter]::ToString($header,18,2) -ne '3E-00') { throw "$name 不是 Linux x64 ELF 文件" }
        }
    }
} finally { $zip.Dispose() }

$output=Join-Path $backend 'target/bundled-linux-x64'
$stage=Join-Path $output 'staged-resources'
[IO.Directory]::CreateDirectory($stage) | Out-Null
$zipPath=Join-Path $stage 'linux-x64.zip'
if ($inputZip.FullName -ine $zipPath) { Copy-Item -LiteralPath $inputZip.FullName -Destination $zipPath -Force }
[IO.File]::WriteAllText($zipPath + '.sha256', ($checksum + "`n"), [Text.Encoding]::ASCII)

Push-Location -LiteralPath $backend
try {
    & $Maven @MavenOptions '-Pbundle-recognition' '-Drecognition.platform=linux-x64' '-Drecognition.output=bundled-linux-x64' 'package'
    if ($LASTEXITCODE -ne 0) { throw "Maven 打包失败（$LASTEXITCODE）" }
} finally { Pop-Location }

[xml]$pom=[IO.File]::ReadAllText((Join-Path $backend 'pom.xml'))
$version=$pom.SelectSingleNode("/*[local-name()='project']/*[local-name()='version']").InnerText
$jar=Get-Item -LiteralPath (Join-Path $output "snapbox-server-$version-linux-x64.jar")
$bundle=[IO.Compression.ZipFile]::OpenRead($jar.FullName)
try {
    $entry=$bundle.GetEntry('BOOT-INF/classes/snapbox-recognition/linux-x64.zip')
    $digest=$bundle.GetEntry('BOOT-INF/classes/snapbox-recognition/linux-x64.zip.sha256')
    if (!$entry -or !$digest -or $bundle.GetEntry('BOOT-INF/classes/snapbox-recognition/windows-x64.zip')) { throw 'JAR 内识别资源不正确' }
    $stream=$entry.Open()
    try { $actual=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash } finally { $stream.Dispose() }
    $reader=[IO.StreamReader]::new($digest.Open(),[Text.Encoding]::ASCII)
    try { $actualDigest=$reader.ReadToEnd().Trim() } finally { $reader.Dispose() }
    if ($actual -ine $checksum -or $actualDigest -cne $checksum) { throw 'JAR 内 Linux 识别资源损坏' }
} finally { $bundle.Dispose() }
$hash=(Get-FileHash -LiteralPath $jar.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($jar.FullName + '.sha256', "$hash  $($jar.Name)`n", [Text.Encoding]::ASCII)
Write-Host ('内置 Linux x64 识别 JAR：' + $jar.FullName)
