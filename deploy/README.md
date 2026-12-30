# Private deployment

Two containers on a server with Docker: `web` (nginx, loopback port 3200) and `collector` (runs at start, then every hour at two minutes past). Nothing is reachable from outside the server.

- Update the site: `deploy/push.sh user@host`. It builds locally, sends the files over SSH and restarts both containers.
- Open it: `ssh -N -L 3200:127.0.0.1:3200 user@host`, then http://localhost:3200
- Collector log: `ssh user@host 'cd real-monitor && docker compose logs --tail 20 collector'`
- Stop: `ssh user@host 'cd real-monitor && docker compose down'` (the history stays in `real-monitor/cache` and `real-monitor/data`).

On a new server the first collection downloads the whole history. To skip that, copy `.cache/collector/` to `real-monitor/cache/` and `public/data/` to `real-monitor/data/` before the first `push.sh`.

The containers run as user 1000, which must own `real-monitor/`.
