# Deployment

## Cloudflare

Connect the GitHub repository and its `main` branch to a Worker named `meloday`. Set the root directory to the repository root, the build command to `npm run cf:build`, and the deploy command to `npm run cf:deploy`. Use the Node.js version pinned in `.node-version` for builds. Wrangler creates the SQLite-backed Durable Object on the first deployment. The Worker runs the existing application routes, stores media with its SQLite records, schedules generation with Durable Object alarms, and cleans up transient data once per day.

Set `TOKENHUB_API_KEY` as a Worker runtime secret. Configure the existing provider model settings and `TOKENHUB_ALLOWED_DOWNLOAD_HOSTS` to match the provider configuration on the original server. You can set those runtime variables in the Worker settings. Wrangler preserves them on subsequent deploys. Keep the API key in the secret store.

After deploying the Worker, create a Cloudflare Pages project from the same GitHub repository using the `main` branch. Use the root directory `cloudflare/pages`, build output directory `public`, and leave the build command empty. Use the Pages project name `meloday-web`, or update the name in its Wrangler configuration to the name allocated by Cloudflare. The Pages entry point forwards requests, including cookies and media responses, to the `meloday` Worker through the `APP` service binding.

Add `meloday.finjix.top` under the Pages project's custom domains. In Tencent Cloud DNSPod, create a CNAME for the host `meloday` pointing to the project's assigned `pages.dev` hostname. Verify the custom domain is active and test `/health`, login, and a saved entry using HTTPS.

For a local deployment test, run `npm ci`, `npm run cf:build`, then `npm run cf:dev -- --var MELODAY_PROVIDER_MODE:fake`. Run `npm run cf:deploy -- --dry-run` to check the deployment bundle and bindings.

## Debian deployment

The application is designed for a single Node process on the specified Debian server. Build on Linux with `npm ci && npm run build` so native SQLite modules match the production OS. Copy `.next/standalone` into the release directory, then copy `public` and `.next/static` into that directory as `public` and `.next/static` before starting `server.js`.

Recommended directories:

- application: `/srv/meloday/app`
- database: `/srv/meloday/data/meloday.sqlite`
- media: `/srv/meloday/data/media`

Set the production environment before starting:

```ini
NODE_ENV=production
MELODAY_PROVIDER_MODE=real
MELODAY_DATABASE_PATH=/srv/meloday/data/meloday.sqlite
MELODAY_MEDIA_DIR=/srv/meloday/data/media
MELODAY_GENERATION_MAX_CONCURRENT=2
MELODAY_GENERATION_QUEUE_LIMIT=20
TOKENHUB_API_KEY=...
TOKENHUB_BASE_URL=https://tokenhub.tencentmaas.com/v1
TOKENHUB_TEXT_MODEL=deepseek/deepseek-flash
TOKENHUB_MUSIC_MODEL=minimax-music-v3.0
TOKENHUB_IMAGE_MODEL=seedream-image-v5.0-flash
```

Run `npm run db:migrate` once before starting. Bind the Node process to `127.0.0.1:3000` with systemd. In the Nginx example, replace `diary.example.com` with the public hostname and provision its TLS certificate and private key before reloading. Port 80 redirects page visits and rejects writes. Provider downloads use HTTPS on the default port with response type and size checks. Example unit and reverse-proxy files are in [meloday.service.example](./meloday.service.example) and [nginx.conf.example](./nginx.conf.example).

Schedule `npm run cleanup` daily. Back up SQLite using its backup-aware command while the service is running, then copy the media directory alongside it:

```bash
sqlite3 /srv/meloday/data/meloday.sqlite ".backup '/srv/meloday/backups/meloday-$(date +%F).sqlite'"
rsync -a --delete /srv/meloday/data/media/ /srv/meloday/backups/media/
```

Check `curl -fsS http://127.0.0.1:3000/health` after restarts. Do not put API keys in client-side `NEXT_PUBLIC_*` variables.

Keep `client_max_body_size 11m` in Nginx to accommodate a 10 MB photo plus multipart overhead. The server also bounds streamed uploads. Production authentication cookies require HTTPS. The reverse proxy must overwrite `X-Forwarded-Proto` and `X-Forwarded-Host`.

`TOKENHUB_IMAGE_MODEL` defaults to `seedream-image-v5.0-flash`. Music requests use inline audio. On Workers the synchronous Guangzhou music POST uses a verified TLS connection to the configured Tencent music endpoint so it can wait beyond the HTTP proxy read timeout. Only an explicit rate-limit response can automatically resubmit a music job. When the model returns a download URL, its exact CDN hostname must be in `TOKENHUB_ALLOWED_DOWNLOAD_HOSTS`.

All MiniMax music attempts use the configured `TOKENHUB_BASE_URL`. Tencent documents the Guangzhou `.com` endpoint for music. The regional `.cn` endpoint returned HTTP 404 on the music route during production testing. [Tencent MiniMax music API](https://cloud.tencent.com/document/product/1823/135323)

The Node server restores queued stages on startup. The Worker restores its queue alarm when its Durable Object starts and during daily cleanup. Both runtimes retain completed stages when an interrupted provider call needs a manual retry. Maintenance commands can open the database while generation runs. Orphaned media have a five-minute attachment grace period. Historical revisions retain their referenced files.
