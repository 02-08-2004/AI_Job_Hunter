import type { NormalizedJob, RemotiveJobRaw } from './types.js';

export function cleanDescription(rawHtml: string | undefined): string {
  return (rawHtml ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3000);
}

export function normalizeRemotiveJob(raw: RemotiveJobRaw): NormalizedJob {
  return {
    job_id: `remotive_${raw.id}`,
    company: (raw.company_name ?? '').trim(),
    role: raw.title ?? '',
    location: raw.candidate_required_location ?? '',
    job_type: raw.job_type ?? '',
    posted_date: raw.publication_date ?? '',
    job_url: raw.url ?? '',
    description: cleanDescription(raw.description),
    tags: Array.isArray(raw.tags) ? raw.tags.join(', ') : '',
    salary: raw.salary ?? '',
    source: 'Remotive',
  };
}

export function deduplicateByJobId(jobs: NormalizedJob[]): NormalizedJob[] {
  const seen = new Set<string>();
  const unique: NormalizedJob[] = [];

  for (const job of jobs) {
    const id = job.job_id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(job);
  }

  return unique;
}

export function filterNewJobs(jobs: NormalizedJob[], savedJobIds: Set<string>): NormalizedJob[] {
  return jobs.filter((job) => !savedJobIds.has(job.job_id.trim()));
}

export function formatIsoInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  }).formatToParts(date);

  const lookup = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '';

  const ms = String(date.getMilliseconds()).padStart(3, '0');
  const rawOffset = lookup('timeZoneName');
  const offset = rawOffset === 'GMT' ? '+00:00' : rawOffset.replace(/^GMT/, '') || '+00:00';

  return `${lookup('year')}-${lookup('month')}-${lookup('day')}T${lookup('hour')}:${lookup('minute')}:${lookup('second')}.${ms}${offset}`;
}
