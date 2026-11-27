# AI Job Hunter (TypeScript)

TypeScript replacement for the n8n workflows in `aiworkflowplatform-workflows/`:
- `AI Job Hunter - Daily Discovery` (Remotive fetch → normalize & deduplicate → compare with Google Sheets → Gemini scoring → append to sheet → Gmail HTML digest)
- `AI Job Hunter - Errors` (automatic failure alert email if any step crashes)

## Setup

1. **Install dependencies**
   ```powershell
   pnpm install
   ```
   *(or `npm install`)*

2. **Create `.env`** from `.env.example`:
   - `GEMINI_API_KEY` — Get a key from Google AI Studio.
   - `GOOGLE_SERVICE_ACCOUNT_KEY_FILE` (or `GOOGLE_SERVICE_ACCOUNT_JSON`) — Create a Service Account in Google Cloud Console with **Google Sheets API** enabled, download its JSON key, and **share** your `AI Job Hunter` spreadsheet (`1bbshq6EXch97aMJmip7fP7IC1Yn-7jT6y4DHvi_lK6c`) as **Editor** with the service account's `client_email`.
   - `GMAIL_USER` & `GMAIL_APP_PASSWORD` — Enable 2-Step Verification on your Google Account and generate a 16-character **App Password** for Mail.

## Running

- **Run unit & integration tests (no credentials needed):**
  ```powershell
  pnpm test
  ```
- **Dry run (fetches Remotive + scores with Gemini, skips Sheet writes and Email):**
  ```powershell
  pnpm run dry-run
  ```
  *(Tip: pass `-- --skip-sheets` if you want to test Gemini scoring before setting up Google Sheets credentials.)*
- **Full production run (reads/writes Google Sheets and sends Gmail digest):**
  ```powershell
  pnpm start
  ```

## Free Daily Cloud Scheduling (GitHub Actions)

Included at `.github/workflows/daily-discovery.yml` (runs daily at **8:00 AM IST** / `02:30 UTC`, plus manual **Run workflow** button):
1. Push this repo to a **private** GitHub repository.
2. Under **Settings → Secrets and variables → Actions → Secrets**, add:
   - `GEMINI_API_KEY`
   - `GOOGLE_SERVICE_ACCOUNT_JSON` (paste the full contents of `service-account.json`)
   - `GMAIL_USER`
   - `GMAIL_APP_PASSWORD`
