# ProxyGosha — فورک نصب آسان

پروکسی خصوصی **WEB** تلگرام روی Cloudflare Workers، همراه با یک اسکریپت نصب یک‌دستوری و بدون وابستگی.

<p>
  <a href="../README.md"><b>English</b></a> •
  <a href="https://github.com/amirmarandidev/ProxyGosha"><b>پروژهٔ اصلی</b></a>
</p>

## اعتبار و توضیح فورک

این مخزن یک فورک از پروژهٔ **[amirmarandidev/ProxyGosha](https://github.com/amirmarandidev/ProxyGosha)** است.

- پروژهٔ اصلی، فایل `worker.js`، معماری و مستندات اصلی متعلق به **امیر مرندی (Amir Marandi)** و مشارکت‌کنندگان ProxyGosha است.
- تمام اعتبار و حق نشر اصلی متعلق به پروژهٔ upstream است. لایسنس: [MIT](../LICENSE).
- تغییرات این فورک: اسکریپت دیپلوی بدون وابستگی (`deploy/deploy.mjs`) و مستندات ساده‌شده. فایل `worker.js` تغییری نکرده است.

برای راه‌اندازی دستی نسخهٔ اصلی، تنظیمات پیشرفته، TunnelGosha، عیب‌یابی و زبان‌های دیگر به [مخزن اصلی](https://github.com/amirmarandidev/ProxyGosha) مراجعه کنید.

## این فورک چه چیزی اضافه می‌کند؟

فایل [`deploy/deploy.mjs`](../deploy/deploy.mjs) فایل [`worker.js`](../worker.js) را مستقیم از طریق Cloudflare REST API و فقط با Node.js دیپلوی می‌کند:

- بدون Wrangler، بدون workerd و بدون هیچ پکیج npm.
- روی Termux/اندروید، لینوکس، macOS و ویندوز کار می‌کند (Node.js نسخهٔ ۱۸ به بالا).
- به‌صورت خودکار `SETTINGS_KV` را می‌سازد، `PROXY_DO` را متصل می‌کند، سکرت‌های `ADMIN_KEY` و `SECRET` را ذخیره می‌کند، مسیر `workers.dev` را فعال می‌کند، سلامت Worker را بررسی می‌کند و همهٔ لینک‌های تلگرام را خروجی می‌گیرد.
- لینک‌های `tg://webproxy` را تولید و در فایل `links.txt` ذخیره می‌کند.

## پیش‌نیازها

- یک [حساب رایگان Cloudflare](https://dash.cloudflare.com/).
- [Node.js](https://nodejs.org/) نسخهٔ ۱۸ یا جدیدتر.
- اپلیکیشن تلگرامی که از پروکسی نوع **WEB** پشتیبانی کند.
- **دامنهٔ اختصاصی اکیداً توصیه می‌شود.** آدرس‌های `workers.dev` در ایران معمولاً فیلتر هستند (و در برخی کشورهای دیگر هم مسدودند). هر دامنه‌ای که به Cloudflare وصل باشد را می‌توان به‌عنوان Custom Domain به Worker متصل کرد.

## دیپلوی

### ۱. دریافت مخزن

```bash
git clone https://github.com/mehdichamani/ProxyGosha.git
cd ProxyGosha
```

### ۲. ساخت توکن Cloudflare

از لینک آمادهٔ زیر استفاده کنید:

**[ساخت توکن WebDeploy](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22user_details%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_kv_storage%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=WebDeploy)**

دسترسی‌های لازم: `Workers Scripts: Edit`، `Workers KV Storage: Edit`، `Workers Routes: Edit`، `Zone: Read`، `Account Settings: Read`، `User Details: Read`.

### ۳. اجرای دیپلوی

از ریشهٔ مخزن:

```bash
node deploy/deploy.mjs
```

در اجرای اول، اسکریپت توکن را به‌صورت پنهان می‌پرسد و در `.cf_token` با دسترسی `600` ذخیره می‌کند. اجراهای بعدی از همان استفاده می‌کنند. می‌توانید توکن را خودتان در `.cf_token` بگذارید یا از متغیر `CLOUDFLARE_API_TOKEN` استفاده کنید.

### ۴. دریافت لینک‌ها

خروجی اسکریپت شامل این موارد است:

- آدرس Worker
- آدرس پنل مدیریت
- نتیجهٔ تست اتصال Cloudflare به دیتاسنترهای تلگرام
- همهٔ لینک‌های `tg://webproxy`

همهٔ لینک‌ها در `links.txt` (با دسترسی `600`) ذخیره می‌شوند.

## چه چیزهایی روی Cloudflare ساخته می‌شود؟

| منبع | نام | توضیح |
| --- | --- | --- |
| Worker | `tg-web` (یا `--name`) | فایل `worker.js` را به‌صورت ES module آپلود می‌کند |
| KV namespace | `settings-<worker-name>` | با نام `SETTINGS_KV` متصل می‌شود |
| Durable Object | `ProxySessionDO` | نام کلاس در `worker.js` ثابت است و با نام `PROXY_DO` متصل می‌شود |
| Secrets | `ADMIN_KEY`، `SECRET` | یک بار ساخته و در `.deploy-state/state.json` نگه‌داری می‌شوند |
| مسیر | `<worker>.<subdomain>.workers.dev` | به‌صورت خودکار فعال می‌شود |

## اجرای مجدد و به‌روزرسانی

- برای به‌روزرسانی Worker با نسخهٔ فعلی `worker.js` کافی است دوباره `node deploy/deploy.mjs` را اجرا کنید.
- `ADMIN_KEY`، `SECRET`، KV و آدرس ذخیره‌شده دوباره استفاده می‌شوند تا لینک‌های قبلی از کار نیفتند.
- اگر Worker روی اکانت وجود داشته باشد ولی state محلی پیدا نشود، اسکریپت متوقف می‌شود تا لینک‌ها خراب نشوند. با `--admin-key` و `--secret` مقادیر قبلی را وارد کنید یا با `--rotate-secrets` آن‌ها را بازنشانی کنید.

## دامنهٔ اختصاصی

برای اتصال پایدار در ایران، یک دامنه به Worker وصل کنید:

1. در داشبورد Cloudflare وارد Worker خود شوید → **Settings → Domains & Routes → Add → Custom Domain**.
2. دامنه یا زیردامنه را وارد کنید (zone آن باید روی Cloudflare باشد).
3. پنل را از `https://your-domain/<ADMIN_KEY>` باز کنید و لینک‌ها را برای همان دامنه خروجی بگیرید.

اجرای مجدد اسکریپت دامنهٔ اختصاصی را حفظ می‌کند.

## خلاصهٔ گزینه‌ها

```text
-n, --name <worker>       نام Worker (پیش‌فرض: tg-web)
    --account <id>        شناسهٔ اکانت Cloudflare (پیش‌فرض: تشخیص خودکار)
    --subdomain <name>    زیردامنهٔ workers.dev برای ثبت در صورت نبودن
    --no-kv               ساخت/اتصال SETTINGS_KV را انجام نده
    --no-do               اتصال Durable Object را انجام نده
    --rotate-secrets      ساخت ADMIN_KEY/SECRET جدید (لینک‌های قبلی از کار می‌افتند)
    --admin-key <value>   استفاده از ADMIN_KEY مشخص
    --secret <value>      استفاده از SECRET مشخص (۳۲ کاراکتر hex)
    --links-file <path>   مسیر ذخیرهٔ لینک‌ها (پیش‌فرض: links.txt)
-h, --help                نمایش راهنما
```

جزئیات کامل، متغیرهای محیطی و عیب‌یابی در [`DEPLOY.md`](../DEPLOY.md) آمده است.

## عیب‌یابی

- **خطای `HTTP 404` / `error code: 1042` بلافاصله بعد از دیپلوی:** مسیر جدید `workers.dev` هنوز منتشر نشده است. تا دو دقیقه صبر کنید؛ اسکریپت خودش دوباره تلاش می‌کند.
- **خطای `HTTP 500` / `error code: 1101` قبل از اجرای Worker، حتی برای یک Worker حداقلی:** این یک محدودیت سطح اکانت Cloudflare یا مشکل onboarding ورکرهاست، نه ایراد `worker.js`. اعلان‌ها/ایمیل اکانت Cloudflare را بررسی کنید یا درخواست بررسی اکانت بدهید.
- **خطای `Worker "…" already exists on this account, but no local secrets state was found`:** برای حفظ لینک‌های قبلی از `--admin-key` و `--secret` استفاده کنید یا با `--rotate-secrets` مقادیر جدید بسازید.

## امنیت و حریم خصوصی

- فایل‌های `.cf_token`، `.deploy-state/state.json` و `links.txt` را خصوصی نگه دارید. این‌ها در `.gitignore` هستند و نباید در گیت کامیت شوند.
- توکن API و لینک‌های خروجی پروکسی در حکم رمز هستند. پس از اتمام کار، توکن را در Cloudflare لغو کنید.
- سهمیهٔ رایگان Cloudflare Workers برای استفادهٔ شخصی یا حلقه‌های کوچک است. مسئولیت نحوهٔ استفاده از این پروژه با شماست.

## لایسنس

[MIT](../LICENSE) — اثر اصلی © 2026 Amir Marandi؛ تغییرات فورک با همان لایسنس.
