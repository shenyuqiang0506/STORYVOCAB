#!/bin/sh
set -eu

# The volume belongs to one Compose environment. Never copy HTML or user data.
src=${1:-/usr/share/nginx/html}
store=${2:-/var/lib/storyvocab-web}
test -s "$src/index.html"
set -- "$src"/assets/index-*.js
test -s "$1"
entry=${1##*/}
set -- "$src"/assets/index-*.css
test -s "$1"
style=${1##*/}
mkdir -p "$store"
cd "$store"
version=$(sha256sum < "$src/index.html")
if [ -f current/version ] && [ "$(cat current/version)" = "$version" ] &&
    [ -s "current/assets/$entry" ] && [ -s "current/assets/$style" ]; then
    exit 0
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
