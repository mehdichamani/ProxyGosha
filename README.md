# ProxyGosha — Easy Deploy Fork

A private Telegram **WEB** proxy on Cloudflare Workers with a one-command, zero-dependency deploy script.

<p>
  <a href="docs/README.fa.md"><b>فارسی</b></a> •
  <a href="https://github.com/amirmarandidev/ProxyGosha"><b>Original project</b></a>
</p>

## Credits and fork notice

This repository is a fork of **[amirmarandidev/ProxyGosha](https://github.com/amirmarandidev/ProxyGosha)**.

- Original project, `worker.js`, architecture, and documentation: **Amir Marandi** and the ProxyGosha contributors.
- All original credit and copyright belong to the upstream project. Licensed under the [MIT License](LICENSE).
- Changes in this fork: a zero-dependency HTTP deployer (`deploy/deploy.mjs`) and simplified deployment docs. `worker.js` is kept unchanged.

For the original manual setup, advanced settings, TunnelGosha, diagnostics, and other languages, see the [upstream repository](https://github.com/amirmarandidev/ProxyGosha).

## What this fork adds

[`deploy/deploy.mjs`](deploy/deploy.mjs) deploys [`worker.js`](worker.js) directly through the Cloudflare REST API using only Node.js:

- No Wrangler, no workerd, and no npm dependencies.
- Works on Termux/Android, Linux, macOS, and Windows (Node.js 18+).
- Automatically provisions `SETTINGS_KV`, binds `PROXY_DO`, stores the `ADMIN_KEY` and `SECRET` Worker secrets, enables the `workers.dev` route, checks the deployment, and exports all Telegram links.
- Generates `tg://webproxy` links and saves them to `links.txt`.

## Requirements

- A free [Cloudflare account](https://dash.cloudflare.com/).
- [Node.js](https://nodejs.org/) 18 or newer.
- A Telegram app that supports the **WEB** proxy type.
- **A domain is strongly recommended.** `workers.dev` addresses are often filtered in Iran (and blocked in some other countries). Any domain added to Cloudflare can be attached to the Worker as a Custom Domain.

## Deploy

### 1. Get the repository

```bash
git clone https://github.com/mehdichamani/ProxyGosha.git
cd ProxyGosha
```

### 2. Create a Cloudflare API token

Use the pre-filled link below:

**[Create a WebDeploy API token](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22user_details%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_kv_storage%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=WebDeploy)**

Required permissions: `Workers Scripts: Edit`, `Workers KV Storage: Edit`, `Workers Routes: Edit`, `Zone: Read`, `Account Settings: Read`, `User Details: Read`.

### 3. Run the deployer

From the repository root:

```bash
node deploy/deploy.mjs
```

On the first run the script asks for the API token (hidden input) and saves it to `.cf_token` with mode `600`. Later runs reuse it automatically. You can also place the token in `.cf_token` yourself or set `CLOUDFLARE_API_TOKEN`.

### 4. Get your links

The script prints:

- The Worker URL
- The admin panel URL
- The Cloudflare → Telegram datacenter probe result
- All `tg://webproxy` links

All links are also saved to `links.txt` (mode `600`).

## What gets created on Cloudflare

| Resource | Name | Notes |
| --- | --- | --- |
| Worker | `tg-web` (or `--name`) | Uploads `worker.js` as an ES module |
| KV namespace | `settings-<worker-name>` | Bound as `SETTINGS_KV` |
| Durable Object | `ProxySessionDO` | Required class name in `worker.js`, bound as `PROXY_DO` |
| Secrets | `ADMIN_KEY`, `SECRET` | Generated once and reused from `.deploy-state/state.json` |
| Route | `<worker>.<subdomain>.workers.dev` | Enabled automatically |

## Re-running and updates

- Re-run `node deploy/deploy.mjs` to update the Worker with the current `worker.js`.
- Saved `ADMIN_KEY`, `SECRET`, KV namespace, and URL are reused, so previously shared links keep working.
- If the Worker already exists on the account but no local state exists, the script stops instead of silently breaking links. Use `--admin-key` and `--secret` to reuse the old values, or `--rotate-secrets` to replace them.

## Custom domain

For reliable access in Iran, attach a domain to the Worker:

1. Open Cloudflare Dashboard → your Worker → **Settings → Domains & Routes → Add → Custom Domain**.
2. Enter the domain/subdomain (its zone must be on Cloudflare).
3. Open the panel at `https://your-domain/<ADMIN_KEY>` and export links for that hostname.

Re-running the deployer keeps the custom domain.

## Options summary

```text
-n, --name <worker>       Worker name (default: tg-web)
    --account <id>        Cloudflare account ID (default: auto-detect)
    --subdomain <name>    workers.dev subdomain to register if missing
    --no-kv               Do not provision or bind SETTINGS_KV
    --no-do               Do not bind the ProxySessionDO Durable Object
    --rotate-secrets      Generate new ADMIN_KEY/SECRET (breaks old links)
    --admin-key <value>   Reuse a specific ADMIN_KEY
    --secret <value>      Reuse a specific 32-hex SECRET
    --links-file <path>   Where to write links (default: links.txt)
-h, --help                Show help
```

Full details, environment variables, and troubleshooting are in [`DEPLOY.md`](DEPLOY.md).

## Troubleshooting

- **`HTTP 404` / `error code: 1042` right after deploy:** the new `workers.dev` route is still propagating. Wait up to a couple of minutes; the script retries automatically.
- **`HTTP 500` / `error code: 1101` before the Worker runs, even for a minimal Worker:** this is an account-level Cloudflare Workers restriction or onboarding issue, not a problem with `worker.js`. Check Cloudflare account notifications/email or request an account review.
- **`Worker "…" already exists on this account, but no local secrets state was found`:** use `--admin-key` and `--secret` to keep old links, or `--rotate-secrets` to overwrite.

## Security and privacy

- Keep `.cf_token`, `.deploy-state/state.json`, and `links.txt` private. They are listed in `.gitignore` and must never be committed.
- API tokens and exported proxy links are credentials. Revoke the API token in Cloudflare when you no longer need it.
- Cloudflare Workers free-tier quotas are intended for personal or small-circle use. You are responsible for how you use this project.

## License

[MIT](LICENSE) — original work © 2026 Amir Marandi; fork additions under the same license.
