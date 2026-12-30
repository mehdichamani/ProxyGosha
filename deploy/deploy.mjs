#!/usr/bin/env node
/**
 * ProxyGosha zero-dependency deployer.
 *
 * Reads worker.js from the repository root, deploys it to Cloudflare Workers
 * through the Cloudflare REST API (no Wrangler / workerd required), stores
 * secrets as Worker secrets, provisions SETTINGS_KV and PROXY_DO bindings,
 * verifies the deployment, and exports the Telegram proxy links.
 *
 * Usage: node deploy/deploy.mjs [options]
 * Run with --help for the option list.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import process from "node:process";
import { fileURLToPath } from "node:url";
import * as readline from "node:readline/promises";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API_BASE = "https://api.cloudflare.com/client/v4";
const COMPATIBILITY_DATE = "2026-01-01";
const DO_CLASS = "ProxySessionDO";
const DO_MIGRATION_TAG = "v1";
const DEFAULT_WORKER_NAME = "tg-web";
const TOKEN_PATH = path.join(ROOT, ".cf_token");
const STATE_PATH = path.join(ROOT, ".deploy-state", "state.json");
const LINKS_PATH = path.join(ROOT, "links.txt");
const WORKER_PATH = path.join(ROOT, "worker.js");

const TOKEN_URL =
  "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=" +
  "%5B%7B%22key%22%3A%22user_details%22%2C%22type%22%3A%22read%22%7D%2C" +
  "%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%2C" +
  "%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C" +
  "%7B%22key%22%3A%22workers_kv_storage%22%2C%22type%22%3A%22edit%22%7D%2C" +
  "%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C" +
  "%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%5D" +
  "&accountId=%2A&zoneId=all&name=WebDeploy";

const HELP = `ProxyGosha deployer — deploy worker.js with a Cloudflare API token.

Usage:
  node deploy/deploy.mjs [options]

Options:
  -n, --name <worker>       Worker name (default: tg-web)
      --account <id>        Cloudflare account ID (default: auto-detect)
      --subdomain <name>    workers.dev subdomain to register if missing
      --no-kv               Do not provision or bind SETTINGS_KV
      --no-do               Do not bind the ProxySessionDO Durable Object
      --rotate-secrets      Generate new ADMIN_KEY/SECRET (breaks old links)
      --admin-key <value>   Reuse a specific ADMIN_KEY
      --secret <value>      Reuse a specific 32-hex SECRET (or dd + 32-hex)
      --links-file <path>   Where to write exported links (default: links.txt)
  -h, --help                Show this help

Token lookup order:
  1. .cf_token in the repository root
  2. CLOUDFLARE_API_TOKEN environment variable
  3. interactive prompt (saved to .cf_token, mode 600)

Create a token with the required permissions here:
  ${TOKEN_URL}
`;

const ADMIN_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

function parseArgs(argv) {
  const opts = {
    worker: process.env.PROXY_WORKER_NAME || DEFAULT_WORKER_NAME,
    account: process.env.CLOUDFLARE_ACCOUNT_ID || "",
    subdomain: "",
    kv: true,
    doBinding: true,
    rotate: false,
    adminKey: process.env.PROXY_ADMIN_KEY || "",
    secret: process.env.PROXY_SECRET || "",
    linksPath: LINKS_PATH,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const key = eq === -1 ? arg : arg.slice(0, eq);
    const value = () => {
      if (eq !== -1) return arg.slice(eq + 1);
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${key}`);
      return argv[++i];
    };
    switch (key) {
      case "-n":
      case "--name":
        opts.worker = value();
        break;
      case "--account":
        opts.account = value();
        break;
      case "--subdomain":
        opts.subdomain = value();
        break;
      case "--no-kv":
        opts.kv = false;
        break;
      case "--no-do":
        opts.doBinding = false;
        break;
      case "--rotate-secrets":
        opts.rotate = true;
        break;
      case "--admin-key":
        opts.adminKey = value();
        break;
      case "--secret":
        opts.secret = value();
        break;
      case "--links-file":
        opts.linksPath = path.resolve(value());
        break;
      case "-h":
      case "--help":
        opts.help = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg} (use --help)`);
    }
  }
  opts.account = String(opts.account || "").trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(opts.worker)) {
    throw new Error(`Invalid Worker name "${opts.worker}": use lowercase letters, digits and hyphens.`);
  }
  if (opts.subdomain && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(opts.subdomain)) {
    throw new Error(`Invalid workers.dev subdomain "${opts.subdomain}".`);
  }
  if (opts.adminKey && opts.adminKey.length < 16) {
    throw new Error("ADMIN_KEY must be at least 16 characters.");
  }
  if (opts.secret && !/^(?:dd)?[0-9a-fA-F]{32}$/.test(opts.secret)) {
    throw new Error("SECRET must be 32 hex characters, optionally prefixed with dd.");
  }
  return opts;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function promptHidden(label) {
  if (!process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    for await (const line of rl) {
      rl.close();
      return line.trim();
    }
    return "";
  }
  return await new Promise((resolve) => {
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    let value = "";
    process.stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(value.trim());
          return;
        }
        if (ch === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
        } else if (ch >= " " && ch !== "\u001b") {
          value += ch;
          process.stdout.write("*");
        }
      }
    };
    stdin.on("data", onData);
  });
}

function readTokenFile() {
  try {
    return fs.readFileSync(TOKEN_PATH, "utf8").trim();
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

async function resolveToken() {
  const fromFile = readTokenFile();
  if (fromFile) return fromFile;
  const fromEnv = String(process.env.CLOUDFLARE_API_TOKEN || "").trim();
  if (fromEnv) {
    console.log("Using CLOUDFLARE_API_TOKEN from the environment.");
    return fromEnv;
  }
  console.log("No Cloudflare API token found in .cf_token.");
  console.log("Create an API token with the required permissions here:");
  console.log(TOKEN_URL);
  const token = await promptHidden("Paste Cloudflare API token (hidden): ");
  if (!token) throw new Error("No API token provided.");
  fs.writeFileSync(TOKEN_PATH, token + "\n", { mode: 0o600 });
  fs.chmodSync(TOKEN_PATH, 0o600);
  console.log(`Saved token to ${path.relative(ROOT, TOKEN_PATH)} (mode 600).`);
  return token;
}

function createApi(token) {
  return async function api(method, route, { json, form, headers = {} } = {}) {
    const requestHeaders = { Authorization: `Bearer ${token}`, ...headers };
    let body;
    if (json !== undefined) {
      requestHeaders["Content-Type"] = "application/json";
      body = JSON.stringify(json);
    } else if (form !== undefined) {
      body = form;
    }
    const res = await fetch(API_BASE + route, { method, headers: requestHeaders, body });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok || (parsed && parsed.success === false)) {
      const details = parsed?.errors?.length
        ? parsed.errors.map((e) => `${e.code ?? ""}${e.code ? " " : ""}${e.message || "Unknown error"}`).join("; ")
        : text || `HTTP ${res.status}`;
      const error = new Error(`${method} ${route.split("?")[0]} failed (HTTP ${res.status}): ${details}`);
      error.status = res.status;
      error.code = parsed?.errors?.[0]?.code;
      throw error;
    }
    return parsed;
  };
}

async function resolveAccount(api, opts) {
  const res = await api("GET", "/accounts?per_page=50");
  const accounts = res.result || [];
  if (!accounts.length) throw new Error("This token has no accessible Cloudflare accounts.");
  if (opts.account) {
    const found = accounts.find((account) => account.id === opts.account);
    if (!found) throw new Error(`Account ${opts.account} was not found for this token.`);
    return found;
  }
  if (accounts.length === 1) return accounts[0];
  console.log("Multiple Cloudflare accounts are available:");
  accounts.forEach((account, index) => {
    console.log(`  ${index + 1}) ${account.name} (${account.id})`);
  });
  const answer = await ask(`Select an account [1-${accounts.length}]: `);
  const index = Number.parseInt(answer, 10) - 1;
  if (!Number.isInteger(index) || index < 0 || index >= accounts.length) {
    throw new Error("Invalid account selection.");
  }
  return accounts[index];
}

async function ensureWorkersDevSubdomain(api, accountId, opts) {
  try {
    const res = await api("GET", `/accounts/${accountId}/workers/subdomain`);
    if (res.result?.subdomain) return res.result.subdomain;
  } catch (error) {
    if (error.status !== 404 && error.code !== 10007 && error.code !== 1004) throw error;
  }
  const suggested = opts.subdomain || `web-${crypto.randomBytes(4).toString("hex")}`;
  console.log(`This account has no workers.dev subdomain yet; registering "${suggested}"...`);
  try {
    const res = await api("PUT", `/accounts/${accountId}/workers/subdomain`, { json: { subdomain: suggested } });
    if (!res.result?.subdomain) throw new Error("Cloudflare did not return a workers.dev subdomain.");
    return res.result.subdomain;
  } catch (error) {
    throw new Error(
      `${error.message}. If the subdomain is unavailable, register one at ` +
        `https://dash.cloudflare.com/${accountId}/workers/onboarding and re-run.`
    );
  }
}

async function listKvNamespaces(api, accountId) {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const res = await api("GET", `/accounts/${accountId}/storage/kv/namespaces?per_page=100&page=${page}`);
    const items = res.result || [];
    all.push(...items);
    const totalPages = res.result_info?.total_pages;
    if (totalPages ? page >= totalPages : items.length < 100) break;
  }
  return all;
}

async function ensureKvNamespace(api, accountId, workerName, savedId) {
  const title = `settings-${workerName}`;
  const namespaces = await listKvNamespaces(api, accountId);
  if (savedId) {
    const byId = namespaces.find((namespace) => namespace.id === savedId);
    if (byId) return byId;
  }
  const byTitle = namespaces.find((namespace) => namespace.title === title);
  if (byTitle) return byTitle;
  const created = await api("POST", `/accounts/${accountId}/storage/kv/namespaces`, { json: { title } });
  return created.result;
}

async function getExistingService(api, accountId, workerName) {
  try {
    const res = await api("GET", `/accounts/${accountId}/workers/services/${encodeURIComponent(workerName)}`);
    const script = res.result?.default_environment?.script || {};
    const migrationTag = script.migration_tag || res.result?.migration_tag || "";
    return { exists: true, migrationTag };
  } catch (error) {
    if (error.status === 404 || error.code === 10007) return { exists: false, migrationTag: "" };
    // A token may be allowed to deploy but not read the service endpoint.
    // In that case we still try the upload; Cloudflare rejects bad migrations.
    if (error.status === 403) return { exists: false, migrationTag: "" };
    throw error;
  }
}

function makeAdminKey() {
  return Array.from(crypto.randomBytes(64))
    .map((byte) => ADMIN_ALPHABET[byte % ADMIN_ALPHABET.length])
    .join("")
    .slice(0, 32);
}

function makeSecret() {
  return crypto.randomBytes(16).toString("hex");
}

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    return {
      version: 1,
      deployments: parsed && typeof parsed.deployments === "object" && parsed.deployments ? parsed.deployments : {},
    };
  } catch (error) {
    if (error.code === "ENOENT") return { version: 1, deployments: {} };
    throw new Error(`Cannot read ${path.relative(ROOT, STATE_PATH)}: ${error.message}`);
  }
}

function saveState(state) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true, mode: 0o700 });
  const tmp = `${STATE_PATH}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, STATE_PATH);
  fs.chmodSync(STATE_PATH, 0o600);
}

async function uploadWorker(api, accountId, workerName, workerCode, kvId, doBinding, migrationTag) {
  const bindings = [];
  if (kvId) bindings.push({ name: "SETTINGS_KV", type: "kv_namespace", namespace_id: kvId });
  if (doBinding) {
    bindings.push({ name: "PROXY_DO", type: "durable_object_namespace", class_name: DO_CLASS });
  }
  const metadata = {
    main_module: "worker.js",
    compatibility_date: COMPATIBILITY_DATE,
    bindings,
    keep_bindings: ["secret_text", "secret_key"],
  };
  if (doBinding) {
    if (!migrationTag) {
      metadata.migrations = {
        new_tag: DO_MIGRATION_TAG,
        steps: [{ new_sqlite_classes: [DO_CLASS] }],
      };
    } else if (migrationTag !== DO_MIGRATION_TAG) {
      metadata.migrations = {
        old_tag: migrationTag,
        new_tag: DO_MIGRATION_TAG,
        steps: [{ new_sqlite_classes: [DO_CLASS] }],
      };
    }
  }
  const form = new FormData();
  form.set("metadata", JSON.stringify(metadata));
  form.set("worker.js", new Blob([workerCode], { type: "application/javascript+module" }), "worker.js");
  return await api(
    "PUT",
    `/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}?excludeScript=true&bindings_inherit=strict`,
    { form }
  );
}

async function putSecret(api, accountId, workerName, name, text) {
  await api("PUT", `/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}/secrets`, {
    json: { name, text, type: "secret_text" },
  });
}

async function enableWorkersDev(api, accountId, workerName) {
  await api("POST", `/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}/subdomain`, {
    json: { enabled: true, previews_enabled: false },
    headers: { "Cloudflare-Workers-Script-Api-Date": "2025-08-01" },
  });
}

async function waitForHealth(origin, attempts = 45) {
  let last = { status: 0, body: "" };
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(origin, { redirect: "manual" });
      if (res.status === 200) return { status: 200, body: "" };
      const body = (await res.text()).trim().slice(0, 200);
      last = { status: res.status, body };
      // 404 / 1042 is normal while a new workers.dev route propagates.
      // Keep polling on 5xx too so transient startup errors can settle.
    } catch {
      // DNS / certificate may still be provisioning.
    }
    if (attempt < attempts) await sleep(2000);
  }
  return last;
}

async function exportLinks(origin, adminKey, attempts = 30) {
  const panelUrl = `${origin}/${encodeURIComponent(adminKey)}`;
  let cookie = "";
  let lastStatus = 0;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const panelRes = await fetch(panelUrl, { headers: { Accept: "text/html" } });
      lastStatus = panelRes.status;
      if (panelRes.ok) {
        const setCookies =
          typeof panelRes.headers.getSetCookie === "function"
            ? panelRes.headers.getSetCookie()
            : [panelRes.headers.get("set-cookie") || ""];
        for (const raw of setCookies) {
          const match = /__Host-pg-panel=([^;]+)/.exec(raw);
          if (match) cookie = `__Host-pg-panel=${match[1]}`;
        }
        if (!cookie) throw new Error("Panel did not return a session cookie; the ADMIN_KEY may be wrong.");
        break;
      }
      // A newly stored secret can take a few seconds to reach all edges.
      await panelRes.arrayBuffer();
    } catch (error) {
      if (error?.message?.includes("session cookie")) throw error;
    }
    if (attempt < attempts) await sleep(2000);
  }
  if (!cookie) {
    throw new Error(`Panel request failed (last HTTP ${lastStatus}); the Worker is not ready to serve the panel yet.`);
  }

  let exportRes;
  let text = "";
  for (let attempt = 1; attempt <= 10; attempt++) {
    exportRes = await fetch(`${panelUrl}?action=export`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: origin,
        Cookie: cookie,
      },
      body: "format=links",
    });
    text = await exportRes.text();
    if (exportRes.ok && text.includes("tg://webproxy?")) return text;
    if (attempt < 10) await sleep(2000);
  }
  if (!exportRes.ok) throw new Error(`Link export failed (HTTP ${exportRes.status}).`);
  throw new Error("Link export did not contain any tg://webproxy links.");
}

async function summarizeProbe(origin, adminKey) {
  try {
    const res = await fetch(`${origin}/${encodeURIComponent(adminKey)}/status?probe=1`);
    if (!res.ok) return null;
    const html = await res.text();
    const ok = (html.match(/DC\d+:443:ok/g) || []).length;
    const fail = (html.match(/DC\d+:443:fail/g) || []).length;
    return { ok, fail };
  } catch {
    return null;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP);
    return;
  }

  const workerCode = fs.readFileSync(WORKER_PATH, "utf8");
  const token = await resolveToken();
  const api = createApi(token);

  const verify = await api("GET", "/user/tokens/verify");
  if (verify.result?.status !== "active") {
    throw new Error(`The API token is not active (status: ${verify.result?.status || "unknown"}).`);
  }
  console.log("✓ API token is active");

  const account = await resolveAccount(api, opts);
  const accountId = account.id;
  console.log(`✓ Account: ${account.name} (${accountId})`);

  const service = await getExistingService(api, accountId, opts.worker);
  const state = loadState();
  const stateKey = `${accountId}/${opts.worker}`;
  const record = { ...(state.deployments[stateKey] || {}) };
  const hadSavedKeys = Boolean(record.adminKey && record.secret);

  if (opts.rotate) {
    record.adminKey = "";
    record.secret = "";
  }
  if (opts.adminKey) record.adminKey = opts.adminKey;
  if (opts.secret) record.secret = opts.secret;

  if (service.exists && !hadSavedKeys && !opts.rotate && !opts.adminKey && !opts.secret) {
    throw new Error(
      `Worker "${opts.worker}" already exists on this account, but no local secrets state was found.\n` +
        "Deploying would generate new keys and break existing proxy links.\n" +
        "Re-run with --admin-key and --secret to reuse the old values, or --rotate-secrets to overwrite anyway."
    );
  }

  if (!record.adminKey) record.adminKey = makeAdminKey();
  if (!record.secret) record.secret = makeSecret();
  if (record.adminKey.length < 16) throw new Error("ADMIN_KEY must be at least 16 characters.");
  if (!/^(?:dd)?[0-9a-fA-F]{32}$/.test(record.secret)) {
    throw new Error("SECRET must be 32 hex characters, optionally prefixed with dd.");
  }

  let kvId = "";
  if (opts.kv) {
    const namespace = await ensureKvNamespace(api, accountId, opts.worker, record.kvNamespaceId);
    if (!namespace?.id) throw new Error("Could not provision the SETTINGS_KV namespace.");
    kvId = namespace.id;
    record.kvNamespaceId = kvId;
    console.log(`✓ KV namespace SETTINGS_KV: ${namespace.title} (${kvId})`);
  } else {
    console.log("- Skipping KV namespace (--no-kv)");
  }

  const workersDevSubdomain = await ensureWorkersDevSubdomain(api, accountId, opts);
  console.log(`✓ workers.dev subdomain: ${workersDevSubdomain}.workers.dev`);

  console.log("→ Uploading worker.js ...");
  await uploadWorker(api, accountId, opts.worker, workerCode, kvId, opts.doBinding, service.migrationTag);
  console.log(`✓ Worker uploaded: ${opts.worker}${opts.doBinding ? " (with PROXY_DO)" : ""}`);

  await putSecret(api, accountId, opts.worker, "ADMIN_KEY", record.adminKey);
  await putSecret(api, accountId, opts.worker, "SECRET", record.secret);
  console.log("✓ Secrets ADMIN_KEY and SECRET stored");

  await enableWorkersDev(api, accountId, opts.worker);
  console.log("✓ workers.dev route enabled");

  const origin = `https://${opts.worker}.${workersDevSubdomain}.workers.dev`;
  record.accountId = accountId;
  record.workerName = opts.worker;
  record.url = origin;
  record.updatedAt = new Date().toISOString();
  state.deployments[stateKey] = record;
  saveState(state);
  console.log(`✓ State saved to ${path.relative(ROOT, STATE_PATH)}`);

  const health = await waitForHealth(origin);
  if (health.status !== 200) {
    const detail = health.status ? `last status HTTP ${health.status}${health.body ? `: ${health.body}` : ""}` : "no HTTP response";
    const hint = health.body.includes("1101")
      ? "\nCloudflare returned error 1101 before the Worker handler ran. Minimal scripts fail the same way when a Workers account has an account-level execution restriction or unfinished Workers onboarding. Check the Cloudflare dashboard notifications and support/community review options for this account."
      : "";
    throw new Error(
      `Worker deployed at ${origin}, but it did not respond with HTTP 200 (${detail}).\n` +
        `The Worker, secrets, and state were saved; re-run to retry without changing the keys.${hint}`
    );
  }
  console.log(`✓ Health check: HTTP 200 at ${origin}`);

  const links = await exportLinks(origin, record.adminKey);
  fs.writeFileSync(opts.linksPath, links, { mode: 0o600 });
  fs.chmodSync(opts.linksPath, 0o600);

  const probe = await summarizeProbe(origin, record.adminKey);

  console.log("");
  console.log("==================== ProxyGosha deployed ====================");
  console.log(`Worker:  ${origin}`);
  console.log(`Panel:   ${origin}/${encodeURIComponent(record.adminKey)}`);
  console.log(`Bindings: ${opts.kv ? "SETTINGS_KV " : ""}${opts.doBinding ? "PROXY_DO" : ""}`.trim());
  if (probe) console.log(`DC probe: ${probe.ok} ok, ${probe.fail} failed`);
  console.log(`Links saved to: ${opts.linksPath}`);
  console.log("-------------------------------------------------------------");
  console.log(links.trim());
  console.log("-------------------------------------------------------------");
  console.log("Note: workers.dev addresses are often filtered in Iran.");
  console.log("For reliable access attach a custom domain to this Worker in Cloudflare.");
  console.log("Keep .cf_token, .deploy-state/state.json, and links.txt private.");
  console.log("=============================================================");
}

main().catch((error) => {
  console.error(`Error: ${error?.message || error}`);
  process.exitCode = 1;
});
