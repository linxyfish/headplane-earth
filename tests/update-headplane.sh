#!/usr/bin/env bash
# Exercise the updater without contacting a Docker daemon or registry.
set -euo pipefail
cd "$(dirname "$0")/.."
export HEADPLANE_CONTAINER=headplane
export image_ref=docker-hk.aab.icu/headplane:latest

docker() {
    case "$*" in
        'container inspect -f {{.Id}} headplane') echo original ;;
        *com.docker.compose.service*) echo headplane ;;
        *com.docker.compose.project.working_dir*) echo "$PWD" ;;
        *com.docker.compose.project.config_files*) echo "$PWD/tests/update-headplane.sh" ;;
        *com.docker.compose.project*) echo headscale ;;
        *' config --format json') printf '{"services":{"headplane":{"image":"%s"}}}\n' "$image_ref" ;;
        *'{{.Config.Image}} original') echo "$image_ref" ;;
        *' ps -aq headplane') echo original ;;
        *'{{.State.Status}} original') echo "$status" ;;
        *'{{.Image}} original') echo old ;;
        *' pull --policy always headplane') echo PULL >&2 ;;
        'image inspect -f {{.Id}} '*) echo "$target" ;;
        *' up -d --no-deps '*' headplane') echo RECREATE >&2 ;;
        *' ps -q headplane') echo updated ;;
        *'State.Health'*' updated') echo "$target running healthy" ;;
        *'RestartCount'*) echo 'restarts=3' ;;
        *) echo "Unexpected Docker call: $*" >&2; return 99 ;;
    esac
}
export -f docker

run_case() {
    export status=$1 target=$2
    local output rc=0 pulled=no recreated=no
    output=$(bash docs/app/update-headplane.sh --apply 2>&1) || rc=$?
    if [[ $output == *PULL* ]]; then pulled=yes; fi
    if [[ $output == *RECREATE* ]]; then recreated=yes; fi
    if [[ "$rc $pulled $recreated" != "$3" ]]; then
        printf '%s %s: expected rc/pull/recreate %s, got %s %s %s\n%s\n' \
            "$status" "$target" "$3" "$rc" "$pulled" "$recreated" "$output" >&2
        exit 1
    fi
}

run_case restarting new '0 yes yes'
run_case restarting old '1 yes no'
run_case exited new '1 no no'
run_case paused new '1 no no'
run_case running old '0 yes no'
