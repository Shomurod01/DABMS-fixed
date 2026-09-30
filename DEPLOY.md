# Deploying DABMS to Render

The app runs as **one web service**: Express serves the API (`/api/*`) *and* the built React
app, so there is no CORS setup, no separate static site, and deep links (`/doctors/123`) work.

## Settings

| Setting        | Value |
| -------------- | ----- |
| Runtime        | Node |
| Root directory | *(leave empty — repo root)* |
| Build command  | `npm --prefix dabms/frontend ci --include=dev && npm --prefix dabms/frontend run build && npm --prefix dabms/backend ci` |
| Start command  | `node dabms/backend/server.js` |
| Health check   | `/api/health` |

`--include=dev` matters: Render sets `NODE_ENV=production`, which would otherwise skip Vite
(a devDependency) and the frontend build would fail. `render.yaml` in the repo root has all of
this, so **New → Blueprint** will fill it in for you.

> The two earlier services failed with `Running build command 'npm'…` — the build command
> was just `npm` with no sub-command.

## Environment variables

| Key | Required | Notes |
| --- | --- | --- |
| `MONGODB_URI` | yes | Atlas connection string, with your real password |
| `JWT_SECRET` | yes | 32+ random characters (production refuses to start with less) |
| `NODE_ENV` | yes | `production` |
| `NODE_VERSION` | recommended | `22` |
| `APP_TIMEZONE` | no | Clinic timezone for "is this slot in the past?" (default `Europe/Warsaw`) |
| `FRONTEND_URL` | no | Only if the site is served from a custom domain. Defaults to Render's own URL |
| `CLOUDINARY_*` | recommended | Without it, uploaded photos are saved on the server's disk, which is **wiped on every deploy** |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_MODE`, `PAYPAL_CURRENCY` | no | Without them the Pay button explains that online payment isn't available |
| `EMAIL_*` | no | See the SMTP note below |

## MongoDB Atlas

Atlas → **Network Access** must allow Render. Render's free instances don't have a fixed IP, so
add `0.0.0.0/0` (and rely on a strong database password), or use Render's published outbound IP
ranges. A blocked connection shows up in the logs as *"Could not connect to MongoDB"*.

## First admin account

Run once from your own machine (it talks to Atlas directly):

```bash
cd dabms/backend
MONGODB_URI='mongodb+srv://…' ADMIN_EMAIL='you@example.com' ADMIN_PASSWORD='a-long-password' NODE_ENV=production node seed.js
```

In production only the admin is created — demo doctors use a well-known password and are skipped
(set `SEED_DEMO_DOCTORS=true` to create them anyway).

## Things to know about Render's free plan

* **Email:** free web services block outbound SMTP (ports 25, 465, 587), so Gmail/SMTP emails
  (welcome, booking, password reset) can't be sent. The app keeps working — emails are sent in the
  background and failures are only logged — but nothing arrives. Use a paid instance, or an
  email provider's HTTPS API / an SMTP port outside that list (some providers offer 2525).
* **Cold starts:** a free service sleeps after ~15 minutes idle; the first request takes ~30–60 s.
* **Disk:** ephemeral, see Cloudinary above.
