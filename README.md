# Meloday

Meloday is a warm, mobile-first music diary. A temporary conversation helps a user turn a day's fragments into a diary entry, then generates a title, summary, cover and instrumental music card.

## Quick start

```powershell
npm install
Copy-Item .env.example .env.local
npm run db:migrate
npm run dev
```

The default development provider mode is `fake`, so the complete UI flow can be exercised without paid API calls. Set `MELODAY_PROVIDER_MODE=real` and configure `TOKENHUB_API_KEY` before live generation.

## Commands

- `npm run dev` starts the development server.
- `npm run lint` runs ESLint.
- `npm test` runs unit and integration tests.
- `npm run build` creates the standalone production build.
- `npm run db:migrate` initializes or upgrades SQLite.
- `npm run cleanup` removes expired temporary sessions and orphaned media.
- `npm run capacity:grant -- alice 10` grants capacity using `MELODAY_ADMIN_TOKEN`.

## Production

The live site runs on a Cloudflare Worker backed by a SQLite Durable Object. Cloudflare Pages forwards requests from the public domain to the Worker. Pushes to `main` trigger both deployments. See the [deployment guide](deploy/README.md#cloudflare) for build commands, runtime secrets and local Worker testing.

### Standalone Node deployment

Run one standalone Node process behind Nginx, keep `MELODAY_DATABASE_PATH` and `MELODAY_MEDIA_DIR` on a persistent disk, enable SQLite WAL, and back up both paths. The generation runner resumes queued stages on startup. Temporary text and cover failures can retry once. Music retries automatically only on an explicit rate-limit response. A provider call interrupted by a restart can be retried from the task list, preserving the outputs of earlier stages. The default media request timeout is five minutes.

See [`deploy/README.md`](deploy/README.md) for Debian/systemd/Nginx setup.
