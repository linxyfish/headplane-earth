#!/usr/bin/env bash
# 使用已登录私有仓库的系统用户执行。需要 Bash、Compose v2+、Python 3 和 flock。
# bash update-headplane.sh          只核对本机部署，不访问仓库
# bash update-headplane.sh --apply  拉取并按需更新
# 多个项目都使用 headplane 服务时，设置 HEADPLANE_CONTAINER 为目标容器名。
set -euo pipefail

fail() { printf '错误：%s\n' "$*" >&2; exit 1; }
[[ $# == 0 || ( $# == 1 && $1 == --apply ) ]] || fail '用法：bash update-headplane.sh [--apply]'
for tool in docker python3 flock; do
    command -v "$tool" >/dev/null || fail "缺少命令 $tool"
done

# 只匹配生产模板中的 Compose 服务，不按容器名做模糊匹配。
if [[ -n ${HEADPLANE_CONTAINER:-} ]]; then
    id=$(docker container inspect -f '{{.Id}}' "$HEADPLANE_CONTAINER")
else
    id=$(docker ps -aq --no-trunc --filter label=com.docker.compose.service=headplane \
        --filter label=com.docker.compose.oneoff=False)
fi
[[ -n $id ]] || fail '没有找到已部署的 headplane 服务，请在实际部署主机上执行。'
[[ $id != *$'\n'* ]] || fail '找到多个实例，请设置 HEADPLANE_CONTAINER 指定容器名。'

label() {
    docker container inspect -f "{{index .Config.Labels \"com.docker.compose.$1\"}}" "$id"
}
[[ $(label service) == headplane ]] || fail '目标容器不属于 headplane 服务。'
project=$(label project)
workdir=$(label project.working_dir)
files=$(label project.config_files)
[[ -n $project && $workdir == /* && -n $files ]] || fail '缺少 Compose 项目名、目录或配置文件标签。'
cd -- "$workdir" || fail "无法进入目录 $workdir"
exec 9<.
flock -n 9 || fail '已有更新任务正在执行。'
compose=(docker compose -p "$project" --project-directory "$workdir")
IFS=, read -ra paths <<< "$files"
for path in "${paths[@]}"; do
    [[ -f $path ]] || fail "找不到配置文件 $path"
    compose+=(-f "$path")
done

# config --images headplane 可能列出依赖的 Headscale，只读取指定服务的 image。
image=$("${compose[@]}" config --format json | python3 -c '
import json, sys
print(json.load(sys.stdin)["services"]["headplane"].get("image", ""))
') || fail '无法解析 Compose，请核对项目配置和环境变量。'
current=$(docker container inspect -f '{{.Config.Image}}' "$id")
printf '项目 %s | 目录 %s | 容器 %s\n当前镜像 %s | Compose 镜像 %s\n' \
    "$project" "$workdir" "${id:0:12}" "$current" "$image"
[[ -n $image && $image == "$current" ]] || fail '镜像引用不一致，请核对 DOCKER_REGISTRY_URL 和标签。定时任务不会切换仓库或版本标签。'
show_restart_details() {
    docker container inspect -f '重启次数 {{.RestartCount}} | 上次退出码 {{.State.ExitCode}} | OOMKilled={{.State.OOMKilled}}' "$id" >&2 || true
    printf '查看启动日志：docker logs --tail 80 %s\n' "${id:0:12}" >&2
}

check_target() {
    local actual
    actual=$("${compose[@]}" ps -aq headplane)
    [[ $actual == "$id" ]] || fail 'Compose 未唯一匹配原容器，请核对项目或并发部署。'
    target_state=$(docker container inspect -f '{{.State.Status}}' "$id")
    case "$target_state" in
        running|restarting) ;;
        *) fail "原容器状态为 $target_state，跳过更新以保留当前状态。" ;;
    esac
}
check_target
if [[ $target_state == restarting ]]; then
    echo 'Headplane 正在重启，允许检查新镜像。' >&2
    show_restart_details
fi
old=$(docker container inspect -f '{{.Image}}' "$id")
printf '运行镜像 ID %s\n' "$old"
if [[ $# == 0 ]]; then
    echo '匹配成功。未检查远端版本，未修改容器。'
    exit 0
fi

"${compose[@]}" pull --policy always headplane || fail '拉取失败，请检查仓库登录状态、标签与 CPU 架构。'
new=$(docker image inspect -f '{{.Id}}' "$image")
[[ -n $new && -n $old ]] || fail '无法获取镜像 ID。'
check_target
if [[ $old == "$new" ]]; then
    if [[ $target_state == restarting ]]; then
        show_restart_details
        fail '镜像 ID 未变化，Headplane 仍在重启。跳过重建，请排查启动日志。'
    fi
    echo '镜像 ID 未变化，跳过重建。'
else
    printf '新镜像 ID %s，正在更新 Headplane。\n' "$new"
    "${compose[@]}" up -d --no-deps --no-build --pull never --force-recreate \
        --wait --wait-timeout 120 headplane || fail '更新或健康检查失败，请查看 Headplane 日志。未自动回滚。'
fi

active=$("${compose[@]}" ps -q headplane)
[[ -n $active && $active != *$'\n'* ]] || fail '未找到唯一运行实例。'
result=$(docker container inspect -f '{{.Image}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' "$active")
[[ $result == "$new running healthy" ]] || fail "镜像或健康状态异常：$result"
echo 'Headplane 已运行目标镜像，健康检查通过。'
