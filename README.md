# AMTY Global — Lead Follow-Up & WhatsApp Desk

Cloud-synced lead follow-up app with editable WhatsApp templates, Focus Queue mode, data cleanup checks, live multi-device sync, and activity logging.

## Architecture
- **Frontend:** Static HTML/CSS/JS hosted on **GitHub Pages** (zero customer data stored in this repo!)
- **Backend:** **Supabase** (`ap-south-1` Mumbai, project `vosszzejmtmliwwlyojo`)
  - Postgres tables: `leads` (155 migrated leads), `wa_templates` (8 templates), `wa_sent_log`, `lead_activity`, `app_settings`
  - **Security:** `anon` role revoked on all tables; strict Row Level Security (RLS) allows access **only** to signed-in team accounts.

---

## Step 1: Create Your Shared Team Login in Supabase (Required Once)
1. Open your Supabase Auth Users page:
   https://supabase.com/dashboard/project/vosszzejmtmliwwlyojo/auth/users
2. Click **Add user → Create new user**.
3. Enter your team email & a strong password, check **Auto Confirm User**, and click **Create user**.
4. **Disable public sign-ups** so nobody else can create an account:
   - Go to **Authentication → Sign In / Providers → Email** (or **Authentication → Settings**).
   - Turn **OFF** **"Allow new users to sign up"** and verify **"Allow anonymous sign-ins"** is **OFF**.
   - Click **Save**.

---

## Step 2: Publish to GitHub Pages (Free Hosting, Accessible Anywhere)
1. Sign in to [GitHub](https://github.com) and click **New repository**.
2. Name it e.g. `amty-lead-followup`, set visibility to **Public** *(required for free GitHub Pages — safe because `data.js` was removed and all data is locked behind Supabase login)*, and click **Create repository**.
3. Click **uploading an existing file** and drag-drop ALL files from this folder:
   - `index.html`
   - `styles.css`
   - `app.js`
   - `config.js`
   - `manifest.webmanifest`
   - `.nojekyll`
   - `README.md`
4. Click **Commit changes**.
5. Go to **Settings → Pages**:
   - Under **Source**, choose **Deploy from a branch**.
   - Branch: `main` / `/ (root)` → click **Save**.
6. Wait ~1–2 minutes. Your live HTTPS URL will appear at the top (e.g. `https://<your-username>.github.io/amty-lead-followup/`).

---

## Step 3: Use on Any Device
- **Desktop / Laptop:** Open the GitHub Pages URL, sign in with your team account, and switch the top toggle to **Desktop App** (`whatsapp://send`) or **WhatsApp Web** (`https://wa.me/...`).
- **Phone (Android / iPhone):** Open the URL in Chrome/Safari → tap **Add to Home Screen**. When you click **Open in WhatsApp**, it opens the mobile WhatsApp app directly!

---

## Security Notes
- Never commit a `service_role` or secret key to `config.js`. Only the **publishable key** (`sb_publishable_...`) belongs in frontend code.
- Never upload `data.js` or CSV lead backups into a public GitHub repository.
- Use **Export** inside the app anytime to download a private CSV or JSON backup.
