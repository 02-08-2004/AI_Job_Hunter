import { cleanDescription, normalizeRemotiveJob } from './normalize.js';
import { fetchRemotiveJobs } from './remotive.js';
import type { AppConfig, NormalizedJob } from './types.js';

const USER_AGENT = 'AI-Job-Hunter/1.0';

async function fetchJson<T>(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

interface RemoteOkRawJob {
  id?: number | string;
  slug?: string;
  company?: string;
  position?: string;
  location?: string;
  date?: string;
  url?: string;
  apply_url?: string;
  description?: string;
  tags?: string[];
  salary_min?: number;
  salary_max?: number;
}

export async function fetchRemoteOkNormalized(
  fetchImpl: typeof fetch = fetch,
): Promise<NormalizedJob[]> {
  const payload = await fetchJson<RemoteOkRawJob[]>(
    'https://remoteok.com/api',
    fetchImpl,
  );
  if (!Array.isArray(payload)) return [];

  return payload
    .filter((item) => item && item.id && item.position)
    .map((item) => ({
      job_id: `remoteok_${item.id}`,
      company: (item.company ?? '').trim(),
      role: (item.position ?? '').trim(),
      location: (item.location ?? '').trim() || 'Remote',
      job_type: '',
      posted_date: item.date ?? '',
      job_url: item.apply_url || item.url || '',
      description: cleanDescription(item.description),
      tags: Array.isArray(item.tags) ? item.tags.join(', ') : '',
      salary:
        item.salary_min || item.salary_max
          ? `${item.salary_min ?? ''}-${item.salary_max ?? ''}`
          : '',
      source: 'RemoteOK',
    }));
}

interface HimalayasJobRaw {
  guid?: string;
  companySlug?: string;
  companyName?: string;
  title?: string;
  employmentType?: string;
  seniority?: string[];
  locationRestrictions?: string[];
  categories?: string[];
  description?: string;
  excerpt?: string;
  pubDate?: number;
  applicationLink?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string | null;
}

interface HimalayasApiResponse {
  jobs?: HimalayasJobRaw[];
}

export async function fetchHimalayasNormalized(
  fetchImpl: typeof fetch = fetch,
  offsets: number[] = [0, 20, 40, 60, 80],
): Promise<NormalizedJob[]> {
  const pages = await Promise.allSettled(
    offsets.map((offset) =>
      fetchJson<HimalayasApiResponse>(
        `https://himalayas.app/jobs/api?limit=20&offset=${offset}`,
        fetchImpl,
      ),
    ),
  );

  const jobs: NormalizedJob[] = [];
  for (const page of pages) {
    if (page.status !== 'fulfilled' || !Array.isArray(page.value.jobs)) continue;
    for (const item of page.value.jobs) {
      const idBase = item.guid || item.applicationLink || `${item.companySlug}_${item.title}`;
      const slug = idBase.split('/').filter(Boolean).pop() ?? idBase;
      const locs = Array.isArray(item.locationRestrictions)
        ? item.locationRestrictions.filter(Boolean)
        : [];
      const seniority = Array.isArray(item.seniority) ? item.seniority.join(', ') : '';
      const cats = Array.isArray(item.categories) ? item.categories : [];
      const tags = [...cats, ...(seniority ? [seniority] : [])].join(', ');
      const postedDate =
        typeof item.pubDate === 'number'
          ? new Date(item.pubDate * 1000).toISOString()
          : '';
      const salary =
        item.minSalary || item.maxSalary
          ? `${item.currency ?? ''} ${item.minSalary ?? ''}-${item.maxSalary ?? ''}`.trim()
          : '';

      jobs.push({
        job_id: `himalayas_${slug.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        company: (item.companyName ?? '').trim(),
        role: (item.title ?? '').trim(),
        location: locs.length > 0 ? locs.join(', ') : 'Worldwide',
        job_type: (item.employmentType ?? '').trim(),
        posted_date: postedDate,
        job_url: item.applicationLink ?? item.guid ?? '',
        description: cleanDescription(item.description || item.excerpt),
        tags,
        salary,
        source: 'Himalayas',
      });
    }
  }

  return jobs;
}

interface JobicyJobRaw {
  id?: number | string;
  url?: string;
  jobTitle?: string;
  companyName?: string;
  jobIndustry?: string[];
  jobType?: string[];
  jobGeo?: string;
  jobLevel?: string;
  jobExcerpt?: string;
  jobDescription?: string;
  pubDate?: string;
  salaryMin?: number | string;
  salaryMax?: number | string;
  salaryCurrency?: string;
}

interface JobicyApiResponse {
  jobs?: JobicyJobRaw[];
}

export async function fetchJobicyNormalized(
  fetchImpl: typeof fetch = fetch,
): Promise<NormalizedJob[]> {
  const endpoints = [
    'https://jobicy.com/api/v2/remote-jobs?count=50&geo=anywhere',
    'https://jobicy.com/api/v2/remote-jobs?count=50&geo=india',
  ];

  const responses = await Promise.allSettled(
    endpoints.map((url) => fetchJson<JobicyApiResponse>(url, fetchImpl)),
  );

  const jobs: NormalizedJob[] = [];
  for (const res of responses) {
    if (res.status !== 'fulfilled' || !Array.isArray(res.value.jobs)) continue;
    for (const item of res.value.jobs) {
      if (!item.id || !item.jobTitle) continue;
      const industries = Array.isArray(item.jobIndustry) ? item.jobIndustry : [];
      const level = item.jobLevel ? [item.jobLevel] : [];
      const jobType = Array.isArray(item.jobType) ? item.jobType.join(', ') : '';
      const salary =
        item.salaryMin || item.salaryMax
          ? `${item.salaryCurrency ?? ''} ${item.salaryMin ?? ''}-${item.salaryMax ?? ''}`.trim()
          : '';

      jobs.push({
        job_id: `jobicy_${item.id}`,
        company: (item.companyName ?? '').trim(),
        role: item.jobTitle.trim(),
        location: (item.jobGeo ?? '').trim() || 'Anywhere',
        job_type: jobType,
        posted_date: item.pubDate ?? '',
        job_url: item.url ?? '',
        description: cleanDescription(item.jobDescription || item.jobExcerpt),
        tags: [...industries, ...level].join(', '),
        salary,
        source: 'Jobicy',
      });
    }
  }

  return jobs;
}

interface GreenhouseJobRaw {
  id?: number | string;
  title?: string;
  absolute_url?: string;
  updated_at?: string;
  location?: { name?: string };
  content?: string;
  departments?: Array<{ name?: string }>;
}

interface GreenhouseBoardResponse {
  jobs?: GreenhouseJobRaw[];
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function formatCompanyName(slug: string): string {
  return slug.charAt(0).toUpperCase() + slug.slice(1);
}

export async function fetchGreenhouseNormalized(
  boards: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<NormalizedJob[]> {
  const results = await Promise.allSettled(
    boards.map(async (slug) => {
      const data = await fetchJson<GreenhouseBoardResponse>(
        `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`,
        fetchImpl,
      );
      return { slug, jobs: data.jobs ?? [] };
    }),
  );

  const jobs: NormalizedJob[] = [];
  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    const { slug, jobs: boardJobs } = res.value;
    for (const item of boardJobs) {
      if (!item.id || !item.title) continue;
      const depts = Array.isArray(item.departments)
        ? item.departments.map((d) => d.name ?? '').filter(Boolean).join(', ')
        : '';

      jobs.push({
        job_id: `gh_${slug}_${item.id}`,
        company: formatCompanyName(slug),
        role: item.title.trim(),
        location: (item.location?.name ?? '').trim(),
        job_type: /intern/i.test(item.title) ? 'internship' : 'full_time',
        posted_date: item.updated_at ?? '',
        job_url: item.absolute_url ?? '',
        description: cleanDescription(decodeBasicHtmlEntities(item.content ?? '')),
        tags: depts,
        salary: '',
        source: `Greenhouse (${formatCompanyName(slug)})`,
      });
    }
  }

  return jobs;
}

export async function fetchAllJobSources(
  config: Pick<AppConfig, 'jobSources' | 'greenhouseBoards' | 'remotiveCategory' | 'remotiveLimit'>,
  logger: Pick<Console, 'log' | 'warn'> = console,
  fetchImpl: typeof fetch = fetch,
): Promise<NormalizedJob[]> {
  const tasks: Array<{ name: string; run: () => Promise<NormalizedJob[]> }> = [];

  for (const source of config.jobSources) {
    switch (source) {
      case 'remotive':
        tasks.push({
          name: 'Remotive',
          run: async () => {
            const raw = await fetchRemotiveJobs({
              category: config.remotiveCategory,
              limit: config.remotiveLimit,
              fetchImpl,
            });
            return raw.map(normalizeRemotiveJob);
          },
        });
        break;
      case 'jobicy':
        tasks.push({
          name: 'Jobicy',
          run: () => fetchJobicyNormalized(fetchImpl),
        });
        break;
      case 'himalayas':
        tasks.push({
          name: 'Himalayas',
          run: () => fetchHimalayasNormalized(fetchImpl),
        });
        break;
      case 'remoteok':
        tasks.push({
          name: 'RemoteOK',
          run: () => fetchRemoteOkNormalized(fetchImpl),
        });
        break;
      case 'greenhouse':
        if (config.greenhouseBoards.length > 0) {
          tasks.push({
            name: 'Greenhouse',
            run: () => fetchGreenhouseNormalized(config.greenhouseBoards, fetchImpl),
          });
        }
        break;
      default:
        logger.warn(`Unknown job source "${source}" ignored.`);
    }
  }

  if (tasks.length === 0) {
    throw new Error('No valid JOB_SOURCES configured.');
  }

  const settled = await Promise.allSettled(tasks.map((t) => t.run()));
  const allJobs: NormalizedJob[] = [];
  let succeededCount = 0;

  settled.forEach((result, i) => {
    const name = tasks[i]?.name ?? 'unknown';
    if (result.status === 'fulfilled') {
      succeededCount++;
      logger.log(`  • ${name}: fetched ${result.value.length} job(s)`);
      allJobs.push(...result.value);
    } else {
      const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
      logger.warn(`  • ${name}: failed (${msg})`);
    }
  });

  if (succeededCount === 0) {
    throw new Error('All configured job sources failed to fetch.');
  }

  return allJobs;
}
