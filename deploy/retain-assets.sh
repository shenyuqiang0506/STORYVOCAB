#!/bin/sh
set -eu

# The volume belongs to one Compose environment. Never copy HTML or user data.
src=${1:-/usr/share/nginx/html}
store=${2:-/var/lib/storyvocab-web}
for page in index admin; do
    test -s "$src/$page.html"
    for ext in js css; do
        set -- "$src"/assets/"$page"-*."$ext"
        test -s "$1"
    done
done
mkdir -p "$store"
cd "$store"
version=$(cat "$src/index.html" "$src/admin.html" | sha256sum)
if [ -f current/version ] && [ "$(cat current/version)" = "$version" ]; then
    complete=yes
    for file in "$src"/assets/*; do
        if [ ! -s "current/assets/${file##*/}" ]; then complete=no; break; fi
    done
    if [ "$complete" = yes ]; then exit 0; fi
fi

# Finish the copy before rotating. A failed copy leaves all good builds intact.
rm -rf staging
mkdir staging
cp -R "$src/assets" staging/assets
printf '%s\n' "$version" > staging/version
rm -rf older
if [ -d previous ]; then mv previous older; fi
if [ -d current ]; then mv current previous; fi
mv staging current
