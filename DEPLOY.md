# Automated deploy (Cloudflare API)

`deploy/deploy.mjs` deploys `worker.js` to a Cloudflare account using only Node.js (18+) and the Cloudflare REST API. It does **not** need Wrangler, workerd, or any npm dependencies, so it works on Termux/Android as well as Linux, macOS, and Windows.

It provisions `SETTINGS_KV` and `PROXY_DO`, stores `ADMIN_KEY` and `SECRET` as Worker secrets, enables the `workers.dev` route, runs the health check and DC probe, and exports all Telegram `tg://webproxy` links.

## Quick start

1. Create an API token with the required permissions using this pre-filled link:

   **[Create a WebDeploy API token](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22user_details%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_kv_storage%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=WebDeploy)**

   Required permissions: `Workers Scripts: Edit`, `Workers KV Storage: Edit`, `Workers Routes: Edit`, `Zone: Read`, `Account Settings: Read`, `User Details: Read`.

2. From the repository root, run:

   ```bash
   node deploy/deploy.mjs
   ```

   On the first run there is no `.cf_token` yet, so the script asks for the token interactively (input is hidden), saves it to `.cf_token` with mode `600`, and reuses it on later runs. You can also place the token in `.cf_token` yourself or export `CLOUDFLARE_API_TOKEN`.

3. The script prints the Worker URL, the admin panel URL, the DC probe result, and all proxy links. The full link list is also saved to `links.txt` (mode `600`).

## What gets created

| Resource | Name | Notes |
| --- | --- | --- |
| Worker | `tg-web` (or `--name`) | Uploads `worker.js` as an ES module with `compatibility_date = 2026-01-01` |
| KV namespace | `settings-<worker-name>` | Bound as `SETTINGS_KV` |
| Durable Object | `ProxySessionDO` | Required class name in `worker.js`, bound as `PROXY_DO`, SQLite migration tag `v1` |
| Secrets | `ADMIN_KEY`, `SECRET` | Generated once and reused from `.deploy-state/state.json` |
| Route | `<worker>.<subdomain>.workers.dev` | Enabled automatically |

All local secrets and state are ignored by Git:

- `.cf_token` — Cloudflare API token (mode `600`)
- `.deploy-state/state.json` — per-account/worker `ADMIN_KEY`, `SECRET`, KV ID, and URL (mode `600`)
- `links.txt` — exported Telegram links (mode `600`)

## Re-running and idempotency

- Re-running `node deploy/deploy.mjs` updates the Worker code, keeps the saved `ADMIN_KEY` and `SECRET`, and reuses the existing KV namespace, so previously shared links keep working.
- If the Worker already exists on the account but this clone has no saved state, the script stops instead of silently breaking old links. Reuse the old values with `--admin-key` and `--secret`, or overwrite them explicitly with `--rotate-secrets`.
- If an account has no `workers.dev` subdomain yet, the script registers one (override with `--subdomain`).

## Options

```text
-n, --name <worker>       Worker name (default: tg-web)
    --account <id>        Cloudflare account ID (default: auto-detect)
    --subdomain <name>    workers.dev subdomain to register if missing
    --no-kv               Do not provision or bind SETTINGS_KV
    --no-do               Do not bind the ProxySessionDO Durable Object
    --rotate-secrets      Generate new ADMIN_KEY/SECRET (breaks old links)
    --admin-key <value>   Reuse a specific ADMIN_KEY
    --secret <value>      Reuse a specific 32-hex SECRET (or dd + 32-hex)
    --links-file <path>   Where to write exported links (default: links.txt)
-h, --help                Show help
```

Environment variables: `CLOUDFLARE_API_TOKEN` (fallback when `.cf_token` is empty), `CLOUDFLARE_ACCOUNT_ID`, `PROXY_WORKER_NAME`, `PROXY_ADMIN_KEY`, `PROXY_SECRET`.

## Troubleshooting

- **HTTP 404 with `error code: 1042` right after deploy:** the new `workers.dev` route is still propagating. Wait up to a couple of minutes; the script polls for this automatically.
- **HTTP 500 with `error code: 1101` before the handler runs, even for a minimal Hello World Worker:** the upload succeeded, but Cloudflare is failing the account's Workers before execution (zero invocations in Logs / `wrangler tail`). This is an account-level restriction or Workers onboarding issue, not a problem with `worker.js` or the deploy script. Check the Cloudflare dashboard notifications and account email for a Trust & Safety or abuse notice, or ask for an account review through Cloudflare community/support. The script saves `.deploy-state/state.json` before this check, so a plain re-run after the account is cleared keeps the same keys.
- **`Worker "…" already exists on this account, but no local secrets state was found`:** you are deploying over an existing Worker from another machine/clone. Pass `--admin-key` and `--secret` to preserve its links, or `--rotate-secrets` to replace them.

## Custom domain

`workers.dev` addresses are often filtered in Iran. After the first deploy, attach a custom domain to the Worker in the Cloudflare dashboard (**Worker → Settings → Domains & Routes → Add → Custom Domain**) and share links that use that hostname. If you later re-run the script, the Worker keeps its custom domain.

## Security notes

- The script never prints or logs the API token.
- API tokens and proxy links are credentials: keep `.cf_token`, `.deploy-state/state.json`, and `links.txt` private and out of Git.
- Revoke the API token in the Cloudflare dashboard when you no longer need it.
- Cloudflare Workers free-tier quotas are intended for personal or small-circle use. Running proxy services on Workers may conflict with Cloudflare's Terms of Service; you are responsible for how you use it.
