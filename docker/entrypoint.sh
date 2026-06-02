#!/bin/sh
# Container init wrapper: chown mounted volume paths to the audioscratch user
# (UID 1001) on first start, then exec the original CMD as that user.
# Fresh named volumes from compose are root-owned and would otherwise cause
# permission errors on upload/cache writes.
set -e

chown_volume_paths() {
  for path in /data /models /models/huggingface /models/torch; do
    if [ -d "$path" ]; then
      chown -R audioscratch:audioscratch "$path"
    fi
  done
}

if [ "$(id -u)" = "0" ]; then
  chown_volume_paths
  exec gosu audioscratch "$@"
else
  exec "$@"
fi
