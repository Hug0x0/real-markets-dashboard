#!/bin/sh
# Collects at start, then every day at 00:02 UTC. A failed run is tried again after 15 minutes.
while true; do
  if node collector/cli.ts; then
    now=$(date -u +%s)
    wait=$(( 86400 - (now - 120) % 86400 ))
    echo "next collection in ${wait}s"
  else
    wait=900
    echo "collection failed, next try in ${wait}s"
  fi
  sleep "$wait"
done
