# DigitalOcean build and deployment

The site remains an Express/Node application. It does not require Netlify.
Use Node.js 26.13.1 LTS, pinned for DigitalOcean buildpack compatibility.
Run `nvm install` and `nvm use` to select this version using `.nvmrc`.

## Commands

- `npm ci` installs the locked build and runtime dependencies.
- `npm test` builds the production application and runs the regression tests.
- `npm start` runs `server.js`, serving `dist/public` when built, otherwise `public`.
- `npm run dev` runs the source server with Node's file watcher, explicitly ignoring old `dist` output.
- `npm run build` creates `dist/public`, `dist/server.min.js`, and production package/lock files.
- `npm run start:prod` starts the built server from the repository root.
- `npm run build:prod` is a legacy run-command alias for `start:prod`; run `npm run build` first.
- A standalone `dist` deployment can run `npm ci --omit=dev` then `npm start` inside `dist`.

For DigitalOcean App Platform, keep a **Web Service** component. Build with
`npm ci && npm run build` and run `npm start` from the repository root, or retain
`npm run build:prod` if that is the existing run command. Building happens only
in the build phase: DigitalOcean removes development dependencies before runtime,
so the legacy run command now starts the artifact without rebuilding. Ensure the configured
Node version matches the pin above. As of December 13, 2026, DigitalOcean's
[published buildpack support](https://docs.digitalocean.com/products/app-platform/reference/buildpacks/nodejs/)
lists Node 26 through 26.13.1 on Ubuntu 22. The production app uses this buildpack,
source directory `/`, branch `main`, custom build command `npm install`, and run
command `npm run build:prod`. The buildpack runs the package's `build` script
by default; confirm that step succeeds in the next deployment log.

**Outstanding runtime security updates:** 26.13.1 predates the
[December security fixes](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases)
in 26.15.0. This compatibility pin does not meet the goal of resolving all runtime
vulnerabilities; a clean npm audit only covers dependencies. Upgrade the pin when
the buildpack supports a patched release, or use a container with a patched runtime.
No hosting configuration is changed here, and a live deployment is still unverified.

The server binds `0.0.0.0` and uses
DigitalOcean's `PORT` environment variable (default 3000).

Configure `EMAIL_USER` and `EMAIL_PASS` as runtime secrets, retaining the existing
Gmail account/app-password setup. `EMAIL_USER` must be a single plain address.
Missing credentials leave the pages available but make the form return 503.
Credentials are never copied into build output. Do not configure `dist` as a
static-site document root: it contains the server and manifests. Express serves
only `dist/public`.

## Contact form security

`POST /send-email` supports JSON and ordinary URL-encoded forms. It validates
field types and lengths on the server, rejects additional fields, limits bodies
to 8 KB, disables compressed bodies, and discards honeypot submissions.

Every message uses the configured owner address for the SMTP envelope, From,
and To, and a fixed subject. Visitor input is plain-text body content only:
no visitor-controlled Reply-To, HTML, attachments, recipients, or automatic
confirmation email. To reply, copy the visitor's address after reviewing it.
Do not add mailbox forwarding or autoresponder rules that send form content to
unverified addresses.

Limits are 5 requests per 15 minutes per client and 20 requests per hour across
all clients, including invalid requests that pass the per-client limit. Requests
already blocked by the per-client limit do not consume the shared quota. They are in memory, per Node process,
and reset on restart. Multiple replicas need a shared rate-limit store for a
single deployment-wide quota. These controls limit inbox abuse; they cannot
guarantee that every spam submission is blocked.

Forwarded client-IP headers are untrusted by default. Behind DigitalOcean's
proxy, this conservatively groups visitors sharing the proxy address under one
limit. Set `TRUSTED_PROXIES` to a comma-separated list of actual proxy IPs/CIDRs
only after verifying the deployment topology; never use an unrestricted trust
setting or assume a hop count. The global quota applies regardless of proxy
configuration.

## Verification

Tests mock email delivery and cover recipient/header injection, malformed and
oversized fields, body limits, duplicate fields, spam traps, rate limits,
SMTP failures, browser submission behavior, page rendering, and packaged server
startup. They do not send real mail.

Run `npm audit` for both production and development dependencies. GitHub alerts
update after the patched lockfile reaches the default branch. Deployment has
not been performed by these local changes; verify the configured Node version,
build/run commands, and one submission using your own address after deployment.
