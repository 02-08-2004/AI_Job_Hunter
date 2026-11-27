import type { RemotiveApiResponse, RemotiveJobRaw } from './types.js';

export interface FetchRemotiveOptions {
  category: string;
  limit: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function fetchRemotiveJobs(
  options: FetchRemotiveOptions,
): Promise<RemotiveJobRaw[]> {
  const fetchFn = options.fetchImpl ?? fetch;
  const url = new URL('https://remotive.com/api/remote-jobs');
  url.searchParams.set('category', options.category);
  url.searchParams.set('limit', String(options.limit));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);

  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Remotive API failed with HTTP ${response.status} ${response.statusText}`);
    }

    const payload = (await response.json()) as RemotiveApiResponse;
    if (!Array.isArray(payload.jobs)) {
      throw new Error('Remotive API response did not include a jobs array');
    }

    return payload.jobs;
  } finally {
    clearTimeout(timeout);
  }
}
