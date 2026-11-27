import type { AppConfig } from './types.js';

const DEFAULT_SHEET_ID = '1bbshq6EXch97aMJmip7fP7IC1Yn-7jT6y4DHvi_lK6c';
const DEFAULT_EMAIL = 'makkasowjanya@gmail.com';
const DEFAULT_JOB_SOURCES = 'remotive,jobicy,himalayas,remoteok,greenhouse';
const DEFAULT_GREENHOUSE_BOARDS =
  'canonical,gitlab,stripe,databricks,groww,elastic,vercel,anthropic';

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw || !raw.trim()) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer (got "${raw}")`);
  }
  return n;
}

function parseBool(raw: string | undefined): boolean {
  return raw?.trim().toLowerCase() === 'true' || raw?.trim() === '1';
}

function parseCsvList(raw: string | undefined, fallback: string): string[] {
  const source = raw?.trim() || fallback;
  return source
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv.slice(2),
): AppConfig {
  const dryRun = argv.includes('--dry-run') || parseBool(env.DRY_RUN);
  const skipSheets = argv.includes('--skip-sheets') || parseBool(env.SKIP_SHEETS);

  const geminiApiKey = env.GEMINI_API_KEY?.trim() ?? '';
  if (!geminiApiKey) {
    throw new Error('Missing GEMINI_API_KEY. Set it in .env or environment variables.');
  }

  const googleServiceAccountKeyFile = env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE?.trim() || undefined;
  const googleServiceAccountJson = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() || undefined;
  if (!skipSheets && !googleServiceAccountKeyFile && !googleServiceAccountJson) {
    throw new Error(
      'Missing Google Sheets credentials. Set GOOGLE_SERVICE_ACCOUNT_KEY_FILE or GOOGLE_SERVICE_ACCOUNT_JSON (or pass --skip-sheets during --dry-run).',
    );
  }

  const gmailUser = env.GMAIL_USER?.trim() || undefined;
  const gmailAppPassword = env.GMAIL_APP_PASSWORD?.trim() || undefined;
  if (!dryRun && (!gmailUser || !gmailAppPassword)) {
    throw new Error(
      'Missing Gmail SMTP credentials. Set GMAIL_USER and GMAIL_APP_PASSWORD (or run with --dry-run).',
    );
  }

  const rawModel = env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const geminiModel = rawModel.replace(/^models\//, '');

  const emailTo = env.EMAIL_TO?.trim() || DEFAULT_EMAIL;
  const alertEmailTo = env.ALERT_EMAIL_TO?.trim() || emailTo;

  return {
    dryRun,
    skipSheets,
    geminiApiKey,
    geminiModel,
    googleSheetId: env.GOOGLE_SHEET_ID?.trim() || DEFAULT_SHEET_ID,
    googleSheetName: env.GOOGLE_SHEET_NAME?.trim() || 'Jobs',
    googleServiceAccountKeyFile,
    googleServiceAccountJson,
    gmailUser,
    gmailAppPassword,
    emailTo,
    alertEmailTo,
    jobSources: parseCsvList(env.JOB_SOURCES, DEFAULT_JOB_SOURCES),
    greenhouseBoards: parseCsvList(env.GREENHOUSE_BOARDS, DEFAULT_GREENHOUSE_BOARDS),
    remotiveCategory: env.REMOTIVE_CATEGORY?.trim() || 'software-dev',
    remotiveLimit: parsePositiveInt(env.REMOTIVE_LIMIT, 50, 'REMOTIVE_LIMIT'),
    maxJobsPerRun: parsePositiveInt(env.MAX_JOBS_PER_RUN, 25, 'MAX_JOBS_PER_RUN'),
    shortlistMinScore: parsePositiveInt(env.SHORTLIST_MIN_SCORE, 70, 'SHORTLIST_MIN_SCORE'),
    timezone: env.TIMEZONE?.trim() || 'Asia/Kolkata',
  };
}
