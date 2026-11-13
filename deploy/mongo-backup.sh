#!/bin/sh
set -eu
umask 077

container=${1:?MongoDB container required}
database=${2:?Database name required}
directory=${3:?Backup directory required}
mkdir -p "$directory"
archive="$directory/$database-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
test ! -e "$archive"
temp=$(mktemp "$directory/.mongo-backup.XXXXXX")
trap 'rm -f "$temp"' EXIT
trap 'exit 1' HUP INT TERM

docker exec "$container" sh -eu -c '
    if [ -n "${PREVIEW_MONGO_APP_PASSWORD:-}" ]; then
        set -- "$@" --username storyvocab --authenticationDatabase storyvocab --password "$PREVIEW_MONGO_APP_PASSWORD"
    fi
    exec mongodump --db "$@"
' sh "$database" --archive --gzip > "$temp"
test -s "$temp"
gzip -t "$temp"
mv "$temp" "$archive"
find "$directory" -type f -name "$database-*.archive.gz" -mtime +14 -exec rm -f {} +
printf '%s\n' "$archive"
