#!/bin/sh
# Collects at start, then every hour at two minutes past. A failed run is tried again after 15 minutes.
while true; do
  if node collector/cli.ts; then
    now=$(date -u +%s)
    wait=$(( 3600 - (now - 120) % 3600 ))
    echo "next collection in ${wait}s"
  else
    wait=900
    echo "collection failed, next try in ${wait}s"
  fi
  sleep "$wait"
done
