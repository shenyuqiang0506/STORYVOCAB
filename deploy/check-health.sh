#!/bin/sh
set -eu
umask 077

url=${1:?Health URL required}
state_dir=${2:?State directory required}
api_container=${3:-}
mkdir -p "$state_dir"
state_file=$state_dir/health
previous=ok
if [ -f "$state_file" ]; then previous=$(cat "$state_file"); fi

state=ok
if ! payload=$(curl -fsS --max-time 10 "$url" 2>/dev/null) ||
    ! printf '%s\n' "$payload" | grep -Eq '"mongo"[[:space:]]*:[[:space:]]*"ok"'; then
    state=unreachable
elif [ -n "$api_container" ]; then
    if ! logs=$(docker logs --since 5m "$api_container" 2>&1); then
        state=logs_unavailable
    elif printf '%s\n' "$logs" | grep -q '^Request failed:'; then
        state=api_errors
    fi
fi

if [ "$state" != "$previous" ]; then
    if [ "$state" = ok ]; then
        printf 'RECOVERY StoryVocab is healthy again\n'
    else
        printf 'ALERT StoryVocab health state: %s\n' "$state" >&2
    fi
fi
temp=$(mktemp "$state_dir/.health.XXXXXX")
trap 'rm -f "$temp"' EXIT
printf '%s\n' "$state" > "$temp"
mv "$temp" "$state_file"
test "$state" = ok
