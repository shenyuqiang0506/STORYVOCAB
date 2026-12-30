#!/bin/sh
set -eu
site=http://127.0.0.1
for entry in index admin; do
    path=/
    if [ "$entry" = admin ]; then path=/admin; fi
    page=$(wget -q -T 2 -O - "$site$path")
    printf '%s\n' "$page" | grep -q "src=\"/assets/$entry-"
    assets=$(printf '%s\n' "$page" | grep -Eo '/assets/[-_a-zA-Z0-9.]+\.(js|css)' | sort -u)
    for asset in $assets; do
        wget -q -T 2 -O - "$site$asset" | cmp - "/usr/share/nginx/html$asset"
    done
done
