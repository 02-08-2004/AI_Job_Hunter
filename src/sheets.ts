import { google, type sheets_v4 } from 'googleapis';
import type { JobSheetStore, ScoredJob } from './types.js';

export const DEFAULT_SHEET_COLUMNS: ReadonlyArray<string> = [
  'job_id',
  'company',
  'role',
  'location',
  'job_type',
  'posted_date',
  'job_url',
  'description',
  'match_score',
  'matched_skills',
  'skill_gaps',
  'eligibility',
  'summary',
  'status',
  'discovered_at',
  'tags',
  'salary',
  'source',
  'scored',
  'recommended_action',
  'shortlisted',
];

export function quoteSheetRange(sheetName: string, range: string): string {
  const escaped = sheetName.replace(/'/g, "''");
  return `'${escaped}'!${range}`;
}

export function extractSavedJobIdsFromRows(rows: unknown[][]): Set<string> {
  const saved = new Set<string>();
  const headerRow = rows[0];
  if (!headerRow || headerRow.length === 0) {
    return saved;
  }

  const jobIdIndexes: number[] = [];
  for (let c = 0; c < headerRow.length; c++) {
    if (String(headerRow[c] ?? '').trim().toLowerCase() === 'job_id') {
      jobIdIndexes.push(c);
    }
  }
  if (jobIdIndexes.length === 0) {
    return saved;
  }

  for (let r = 1; r < rows.length; r++) {
    for (const colIdx of jobIdIndexes) {
      const value = String(rows[r]?.[colIdx] ?? '').trim();
      if (value) {
        saved.add(value);
      }
    }
  }

  return saved;
}

export function mapJobToSheetRow(
  job: ScoredJob,
  headers: ReadonlyArray<string>,
): Array<string | number | boolean> {
  const record: Record<string, string | number | boolean> = {
    job_id: job.job_id,
    company: job.company,
    role: job.role,
    location: job.location,
    job_type: job.job_type,
    posted_date: job.posted_date,
    job_url: job.job_url,
    description: job.description,
    match_score: job.match_score,
    matched_skills: job.matched_skills,
    skill_gaps: job.skill_gaps,
    eligibility: job.eligibility,
    summary: job.summary,
    status: job.status,
    discovered_at: job.discovered_at,
    tags: job.tags,
    salary: job.salary,
    source: job.source,
    scored: job.scored,
    recommended_action: job.recommended_action,
    shortlisted: job.shortlisted,
  };

  return headers.map((header) => {
    const trimmed = header.trim();
    if (trimmed in record) {
      return record[trimmed] ?? '';
    }
    const lower = trimmed.toLowerCase();
    if (lower in record) {
      return record[lower] ?? '';
    }
    return '';
  });
}

export interface GoogleSheetsStoreOptions {
  spreadsheetId: string;
  sheetName: string;
  keyFile?: string;
  serviceAccountJson?: string;
}

export class GoogleSheetsJobStore implements JobSheetStore {
  private readonly spreadsheetId: string;
  private readonly sheetName: string;
  private readonly sheets: sheets_v4.Sheets;

  constructor(options: GoogleSheetsStoreOptions) {
    this.spreadsheetId = options.spreadsheetId;
    this.sheetName = options.sheetName;

    const scopes = ['https://www.googleapis.com/auth/spreadsheets'];
    const auth = options.serviceAccountJson
      ? new google.auth.GoogleAuth({
          credentials: JSON.parse(options.serviceAccountJson) as Record<string, unknown>,
          scopes,
        })
      : new google.auth.GoogleAuth({
          keyFile: options.keyFile,
          scopes,
        });

    this.sheets = google.sheets({ version: 'v4', auth });
  }

  async getSavedJobIds(): Promise<Set<string>> {
    const response = await this.sheets.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range: quoteSheetRange(this.sheetName, 'A1:Z'),
    });

    const rows = response.data.values ?? [];
    return extractSavedJobIdsFromRows(rows);
  }

  async appendJobs(jobs: ScoredJob[]): Promise<void> {
    if (jobs.length === 0) return;

    const headerResp = await this.sheets.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range: quoteSheetRange(this.sheetName, '1:1'),
    });

    let headers = (headerResp.data.values?.[0] ?? []).map((cell) => String(cell ?? '').trim());

    if (headers.length === 0 || headers.every((h) => !h)) {
      headers = [...DEFAULT_SHEET_COLUMNS];
      await this.sheets.spreadsheets.values.update({
        spreadsheetId: this.spreadsheetId,
        range: quoteSheetRange(this.sheetName, 'A1'),
        valueInputOption: 'RAW',
        requestBody: { values: [headers] },
      });
    }

    const values = jobs.map((job) => mapJobToSheetRow(job, headers));

    await this.sheets.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: quoteSheetRange(this.sheetName, 'A1'),
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values },
    });
  }
}
