#!/bin/sh
set -eu
site=http://127.0.0.1
page=$(wget -q -T 2 -O - "$site/")
script=$(printf '%s\n' "$page" | sed -n 's|.*src="\(/assets/index-[-_a-zA-Z0-9]*\.js\)".*|\1|p')
style=$(printf '%s\n' "$page" | sed -n 's|.*href="\(/assets/index-[-_a-zA-Z0-9]*\.css\)".*|\1|p')
for asset in "$script" "$style"; do
    test -n "$asset"
    wget -q -T 2 -O - "$site$asset" | cmp - "/usr/share/nginx/html$asset"
done
