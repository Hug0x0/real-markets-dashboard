#!/bin/sh
# Builds here and sends the result over SSH: deploy/push.sh user@host
# Never sends public/data or the raw cache: the server's collector owns its own copies.
set -eu
host=${1:?usage: deploy/push.sh user@host}
cd "$(dirname "$0")/.."
npm run build
ssh "$host" 'mkdir -p real-monitor/app/src real-monitor/cache real-monitor/data'
rsync -az --exclude '/data' dist/ "$host:real-monitor/dist/"
rsync -az --exclude '*.test.ts' collector "$host:real-monitor/app/"
rsync -az src/history-types.ts "$host:real-monitor/app/src/"
rsync -az package.json deploy/collect-hourly.sh "$host:real-monitor/app/"
rsync -az deploy/compose.yml deploy/nginx.conf "$host:real-monitor/"
ssh "$host" 'cd real-monitor && docker compose up -d && docker compose restart web collector'
