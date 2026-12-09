#!/usr/bin/env bash
# 在 Ubuntu 24.04 x64 构建并验收内置识别包；不读 .env，不操作部署服务。
set -euo pipefail
export LC_ALL=C

fail() { printf '错误：%s\n' "$*" >&2; exit 1; }
if [[ ${1:-} == --help ]]; then
    printf '%s\n' '用法：bash snapbox-server/tools/package-recognition-linux.sh [--prepare-only | Maven 选项]' \
        '--prepare-only 只生成 Linux 识别资源 ZIP 和校验文件，不构建 JAR。'
    exit 0
fi
prepare_only=false
if [[ ${1:-} == --prepare-only ]]; then
    prepare_only=true
    shift
    [[ $# == 0 ]] || fail '--prepare-only 不接收 Maven 选项'
fi
[[ $(uname -s) == Linux && $(uname -m) == x86_64 && -r /etc/os-release ]] || fail '请在 Ubuntu 24.04 x64 构建环境运行'
# shellcheck source=/dev/null
. /etc/os-release
[[ ${ID:-} == ubuntu && ${VERSION_ID:-} == 24.04 ]] || fail '当前构建仅支持 Ubuntu 24.04 x64'

backend=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
output="$backend/target/bundled-linux-x64"
stage="$output/staged-resources"
runtime="$backend/recognition-runtime"
model="$runtime/models/ggml-base.bin"
model_sha=60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe
whisper_ref=b5907
maven=${MAVEN:-mvn}
for tool in cmake git curl cc c++ make readelf ldd sha256sum zip unzip python3; do
    command -v "$tool" >/dev/null || fail "缺少构建工具 $tool，见 recognition-runtime/README.md"
done
if ! $prepare_only; then
    command -v "$maven" >/dev/null || fail '缺少 Maven'
fi
for program in /usr/bin/tesseract /usr/bin/ffmpeg; do
    [[ -x "$program" ]] || fail "缺少 Ubuntu 原生程序 $program，请先安装文档中的依赖"
done
for lang in chi_sim eng; do
    [[ -s /usr/share/tesseract-ocr/5/tessdata/$lang.traineddata ]] || fail "缺少 OCR 语言包 $lang"
done

scratch=$(mktemp -d "${TMPDIR:-/tmp}/snapbox-linux-x64.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
layout="$scratch/runtime"
mkdir -p "$layout"/{tesseract/tessdata,ffmpeg,whisper,models,lib,notices/ubuntu}

printf '%s\n' '准备多语言模型（已有文件先核对 SHA-256）'
if [[ ! -f "$model" ]]; then
    curl --proto '=https' --proto-redir '=https' --location --fail --silent --show-error --retry 2 \
        --connect-timeout 15 --max-time 900 --max-filesize 147951465 --output "$scratch/ggml-base.bin" \
        'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin?download=true'
    printf '%s  %s\n' "$model_sha" "$scratch/ggml-base.bin" | sha256sum --check --status || fail '下载的模型校验失败'
    install -D -m 0644 -- "$scratch/ggml-base.bin" "$model"
fi
printf '%s  %s\n' "$model_sha" "$model" | sha256sum --check --status || fail '已有模型校验失败；未覆盖该文件'
cp -- "$model" "$layout/models/ggml-base.bin"

printf '%s\n' "构建 whisper.cpp $whisper_ref：通用 x64 CPU，不用 GPU 或构建机专用指令集"
git -c advice.detachedHead=false clone --depth 1 --single-branch --branch "$whisper_ref" \
    https://github.com/ggml-org/whisper.cpp.git "$scratch/whisper-source"
cmake -S "$scratch/whisper-source" -B "$scratch/whisper-build" -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DWHISPER_BUILD_TESTS=OFF \
    -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_SSE42=OFF -DGGML_AVX=OFF -DGGML_AVX2=OFF \
    -DGGML_AVX512=OFF -DGGML_FMA=OFF -DGGML_F16C=OFF -DGGML_BMI2=OFF \
    -DCMAKE_C_FLAGS=-march=x86-64 -DCMAKE_CXX_FLAGS=-march=x86-64
cmake --build "$scratch/whisper-build" --config Release --target whisper-cli --parallel 2

install -m 0755 -- /usr/bin/tesseract "$layout/tesseract/tesseract"
install -m 0755 -- /usr/bin/ffmpeg "$layout/ffmpeg/ffmpeg"
install -m 0755 -- "$scratch/whisper-build/bin/whisper-cli" "$layout/whisper/whisper-cli"
cp -- /usr/share/tesseract-ocr/5/tessdata/{chi_sim,eng}.traineddata "$layout/tesseract/tessdata/"
cp -- "$runtime/THIRD-PARTY-NOTICES.md" "$layout/notices/THIRD-PARTY-NOTICES.md"
cp -- "$scratch/whisper-source/LICENSE" "$layout/notices/whisper-LICENSE"

# 通过 Ubuntu 的包清单识别 glibc 运行库。glibc 和系统动态加载器留给目标 Ubuntu。
declare -A glibc=() packages=([ffmpeg]=1 [tesseract-ocr]=1 [tesseract-ocr-eng]=1 [tesseract-ocr-chi-sim]=1)
glibc_files=$(dpkg-query -L libc6:amd64)
while IFS= read -r file; do
    [[ ${file##*/} == *.so* ]] && glibc["${file##*/}"]=1
done <<< "$glibc_files"

record_owner() {
    local original=$1 owner package
    owner=$(dpkg-query -S -- "$original" 2>/dev/null || dpkg-query -S -- "$(readlink -f -- "$original")" 2>/dev/null || true)
    owner=${owner%%$'\n'*}
    package=${owner%%: /*}
    package=${package%%:*}
    if [[ $package =~ ^[a-z0-9][a-z0-9+.-]*$ ]]; then packages["$package"]=1; fi
}

collect_libraries() {
    local program=$1 links name arrow source
    links=$(env -u LD_PRELOAD -u LD_LIBRARY_PATH ldd "$program") || fail "无法解析动态库：$program"
    while read -r name arrow source _; do
        [[ $arrow == '=>' ]] || continue
        [[ $source == /* && -f "$source" ]] || fail "缺少动态依赖：$name"
        [[ $name =~ ^[A-Za-z0-9_+.-]+\.so(\.[A-Za-z0-9_+.-]+)?$ ]] || fail "不支持的动态库文件名：$name"
        [[ -z ${glibc[$name]+present} ]] || continue
        if [[ -f "$layout/lib/$name" ]]; then
            cmp -s -- "$source" "$layout/lib/$name" || fail "存在两个不同版本的动态库：$name"
        else
            cp -L -- "$source" "$layout/lib/$name"
            record_owner "$source"
        fi
    done <<< "$links"
}

programs=("$layout/tesseract/tesseract" "$layout/ffmpeg/ffmpeg" "$layout/whisper/whisper-cli")
for program in "${programs[@]}"; do
    elf=$(readelf --file-header "$program")
    [[ $elf == *ELF64* && $elf == *X86-64* ]] || fail "不是 Linux x64 ELF 文件：$program"
    collect_libraries "$program"
done
[[ -s "$layout/lib/libtesseract.so.5" ]] || fail '缺少 Tesseract 动态库'

# 再按部署时的加载顺序检查，除 glibc 外不能意外使用构建机的系统库。
for program in "${programs[@]}"; do
    links=$(env -u LD_PRELOAD LD_LIBRARY_PATH="$layout/lib" ldd "$program") || fail "随包库检查失败：$program"
    while read -r name arrow source _; do
        [[ $arrow == '=>' && -z ${glibc[$name]+present} ]] || continue
        [[ $source == "$layout/lib/"* ]] || fail "随包缺少动态库：$name"
    done <<< "$links"
done

{
    printf 'Platform: Ubuntu 24.04 x86_64\nwhisper.cpp ref: %s\nwhisper.cpp commit: ' "$whisper_ref"
    git -C "$scratch/whisper-source" rev-parse HEAD
    printf 'ggml-base.bin SHA-256: %s\nUbuntu packages:\n' "$model_sha"
    dpkg-query -W -f '${binary:Package}=${Version}\n' "${!packages[@]}" | sort
} > "$layout/notices/build-info.txt"
for package in "${!packages[@]}"; do
    if [[ -r /usr/share/doc/$package/copyright ]]; then
        cp -L -- "/usr/share/doc/$package/copyright" "$layout/notices/ubuntu/$package.copyright"
    fi
done

(cd -- "$layout" && zip -q -r "$scratch/linux-x64.zip" tesseract ffmpeg whisper models lib notices)
checksum=$(sha256sum "$scratch/linux-x64.zip")
checksum=${checksum%% *}
printf '%s\n' "$checksum" > "$scratch/linux-x64.zip.sha256"
mkdir -p -- "$stage"
install -m 0644 -- "$scratch/linux-x64.zip" "$stage/linux-x64.zip"
install -m 0644 -- "$scratch/linux-x64.zip.sha256" "$stage/linux-x64.zip.sha256"
printf 'Linux 识别资源：%s/linux-x64.zip\n' "$stage"
if $prepare_only; then exit 0; fi

# 实际跑内置引擎：构建资源进入测试 classpath，样本文件不会被打进 JAR。
/usr/bin/ffmpeg -hide_banner -loglevel error -nostdin -y -i "$scratch/whisper-source/samples/jfk.wav" \
    -map 0:a:0 -ar 16000 -ac 1 -c:a libmp3lame "$scratch/sample.mp3"
(
    cd -- "$backend"
    # 外层保持 C locale 供 readelf/ldd 解析；Maven 和测试 JVM 需要 UTF-8 处理中文路径。
    export LC_ALL=C.UTF-8
    [[ $(locale charmap) == UTF-8 ]] || fail 'Maven 构建需要 C.UTF-8 locale'
    export SNAPBOX_IT_BUNDLED_VOICE_FIXTURE="$scratch/sample.mp3"
    "$maven" -B "$@" -Pbundle-recognition -Drecognition.platform=linux-x64 -Drecognition.output=bundled-linux-x64 package
)
jar_name=$(python3 - "$backend/pom.xml" <<'PY'
from xml.etree import ElementTree
import sys
root = ElementTree.parse(sys.argv[1]).getroot()
ns = {'m': 'http://maven.apache.org/POM/4.0.0'}
print(f'{root.findtext("m:artifactId", namespaces=ns)}-{root.findtext("m:version", namespaces=ns)}-linux-x64.jar')
PY
)
jar="$output/$jar_name"
[[ -s "$jar" ]] || fail '未生成 Linux JAR'
embedded_sha=$(unzip -p "$jar" BOOT-INF/classes/snapbox-recognition/linux-x64.zip | sha256sum)
[[ ${embedded_sha%% *} == "$checksum" ]] || fail 'JAR 内识别 ZIP 不完整'
[[ $(unzip -p "$jar" BOOT-INF/classes/snapbox-recognition/linux-x64.zip.sha256) == "$checksum" ]] || fail 'JAR 内校验值不匹配'
(cd -- "$output" && sha256sum "$jar_name" > "$jar_name.sha256")
printf 'Ubuntu 24.04 x64 内置识别 JAR：%s\n' "$jar"
