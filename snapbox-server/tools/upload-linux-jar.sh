#!/usr/bin/env bash
# 只用 SSH 公钥认证传 JAR 和校验文件；不替换运行文件，不执行部署命令。
set -euo pipefail
export LC_ALL=C

fail() { printf '错误：%s\n' "$*" >&2; exit 1; }
[[ $# == 1 ]] || fail '用法：bash upload-linux-jar.sh <产物目录>'
artifact=$1
version=${SNAPBOX_BUILD_VERSION:-}
host=${SNAPBOX_SSH_HOST:-}
port=${SNAPBOX_SSH_PORT:-22}
user=${SNAPBOX_SSH_USER:-}
root=${SNAPBOX_UPLOAD_DIR:-}
root=${root%/}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+-build\.[1-9][0-9]*\.[1-9][0-9]*$ ]] || fail '构建版本无效'
[[ $user =~ ^[A-Za-z_][A-Za-z0-9_-]*$ ]] || fail '请配置有效的 SNAPBOX_SSH_USER'
[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port <= 65535 )) || fail 'SNAPBOX_SSH_PORT 必须是 1–65535'
[[ $root =~ ^(/[A-Za-z0-9._-]+)+$ && $root/ != */../* && $root/ != */./* ]] || fail 'SNAPBOX_UPLOAD_DIR 必须是服务器上专用的绝对目录，不含空格、. 或 .. 路径段'
if [[ $host == *:* && $host =~ ^[A-Fa-f0-9:]+$ ]]; then
    scp_host="[$host]"
elif [[ $host =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]]; then
    scp_host=$host
else
    fail '请配置 SNAPBOX_SSH_HOST（实际 SSH IP 或域名，不含协议和端口）'
fi
[[ -n ${SNAPBOX_SSH_PRIVATE_KEY:-} && -n ${SNAPBOX_SSH_KNOWN_HOSTS:-} ]] || fail '缺少 SSH 私钥或已核验的主机公钥'

jar="snapbox-server-$version-linux-x64.jar"
checksum="$jar.sha256"
[[ -s $artifact/$jar && -s $artifact/$checksum ]] || fail '缺少本次构建的 JAR 或校验文件'
record=$(<"$artifact/$checksum")
digest=${record%% *}
[[ $digest =~ ^[a-f0-9]{64}$ && ( $record == "$digest  $jar" || $record == "$digest *$jar" ) ]] || fail '校验文件必须只包含本次 JAR 的摘要'
(cd -- "$artifact" && sha256sum --check --strict --status -- "$checksum") || fail '本地 JAR SHA-256 不匹配，未上传'

umask 077
key_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/snapbox-ssh.XXXXXXXX")
stage=
options=(
    -F /dev/null -o "Port=$port" -o BatchMode=yes -o PreferredAuthentications=publickey
    -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no -o IdentitiesOnly=yes -o IdentityAgent=none
    -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o "UserKnownHostsFile=$key_dir/known_hosts" -o GlobalKnownHostsFile=/dev/null
    -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 -i "$key_dir/key"
)
remote() { ssh -T "${options[@]}" "$user@$host" "$@"; }
cleanup() {
    if [[ -n $stage ]]; then
        # 只清理本次临时目录中的两个文件，绝不递归删除。
        remote "sh -s -- '$stage' '$jar'" >/dev/null 2>&1 <<'REMOTE' || true
rm -f -- "$1/$2" "$1/$2.sha256"
rmdir -- "$1"
REMOTE
    fi
    rm -f -- "$key_dir/key" "$key_dir/known_hosts"
    rmdir -- "$key_dir"
}
trap cleanup EXIT
printf '%s\n' "${SNAPBOX_SSH_PRIVATE_KEY//$'\r'/}" > "$key_dir/key"
printf '%s\n' "${SNAPBOX_SSH_KNOWN_HOSTS//$'\r'/}" > "$key_dir/known_hosts"
unset SNAPBOX_SSH_PRIVATE_KEY SNAPBOX_SSH_KNOWN_HOSTS

# 在目标目录所在的文件系统内收包，校验通过后再用一次重命名公开完整版本。
final="$root/$version"
candidate=$(remote "sh -s -- '$root' '$version'" <<'REMOTE'
set -eu
if [ ! -d "$1" ] || [ ! -w "$1" ]; then
    printf '%s\n' '上传目录必须已存在，且 SSH 账号可以写入。' >&2
    exit 1
fi
if [ -e "$1/$2" ] || [ -L "$1/$2" ]; then
    printf '%s\n' '该版本已经存在，不覆盖旧文件。' >&2
    exit 1
fi
umask 077
mktemp -d -- "$1/.upload-$2.XXXXXXXX"
REMOTE
)
prefix="$root/.upload-$version."
[[ $candidate == "$prefix"* && ${candidate#"$prefix"} =~ ^[A-Za-z0-9]{8}$ ]] || fail '服务器没有返回有效的临时目录'
stage=$candidate

scp "${options[@]}" -- "$artifact/$jar" "$artifact/$checksum" "$user@$scp_host:$stage/"
remote "sh -s -- '$stage' '$final' '$jar'" <<'REMOTE'
set -eu
if ! (cd "$1" && sha256sum --check --strict --status -- "$3.sha256"); then
    printf '%s\n' '服务器端 JAR SHA-256 不匹配，不保留为待发布版本。' >&2
    exit 1
fi
# -T 不允许把临时目录移动到旧版本里面；-n 防止覆盖并发任务已完成的同名版本。
mv -T -n -- "$1" "$2"
if [ -e "$1" ] || [ -L "$1" ]; then
    printf '%s\n' '该版本已经存在，不覆盖旧文件。' >&2
    exit 1
fi
REMOTE
stage=
printf '已上传并校验：%s/%s（未切换或重启服务）\n' "$version" "$jar"
