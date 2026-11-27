import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { buildDigest, escapeHtml } from '../src/digest.js';
import {
  cleanDescription,
  deduplicateByJobId,
  filterNewJobs,
  formatIsoInTimeZone,
  normalizeRemotiveJob,
} from '../src/normalize.js';
import {
  computeHeuristicPriority,
  isLocationEligibleForIndia,
  isRelevantEntryOrTechJob,
  preFilterAndRankJobs,
} from '../src/prefilter.js';
import { runDailyDiscovery } from '../src/runner.js';
import { GeminiJobScorer, parseAiScoringResponse } from '../src/scorer.js';
import { extractSavedJobIdsFromRows, mapJobToSheetRow } from '../src/sheets.js';
import type { EmailMessage, JobSheetStore, RemotiveJobRaw, ScoredJob } from '../src/types.js';

function makeBaseEnv(): NodeJS.ProcessEnv {
  return {
    GEMINI_API_KEY: 'test-gemini-key',
    GOOGLE_SERVICE_ACCOUNT_KEY_FILE: './service-account.json',
    GMAIL_USER: 'sender@example.com',
    GMAIL_APP_PASSWORD: 'app-password',
  };
}

test('normalizeRemotiveJob strips HTML, entities, whitespace, and caps description at 3000 chars', () => {
  const longText = 'A'.repeat(3500);
  const raw: RemotiveJobRaw = {
    id: 12345,
    company_name: '  Acme Corp  ',
    title: 'Software Engineer Intern',
    candidate_required_location: 'Worldwide',
    job_type: 'internship',
    publication_date: '2026-11-27T00:00:00',
    url: 'https://remotive.com/job/12345',
    description: `<p>React&nbsp;&amp;&nbsp;Node.js</p><div>  ${longText}</div>`,
    tags: ['react', 'typescript'],
    salary: '$1000/mo',
  };

  const normalized = normalizeRemotiveJob(raw);
  assert.equal(normalized.job_id, 'remotive_12345');
  assert.equal(normalized.company, 'Acme Corp');
  assert.equal(normalized.tags, 'react, typescript');
  assert.equal(normalized.source, 'Remotive');
  assert.ok(normalized.description.startsWith('React & Node.js A'));
  assert.equal(normalized.description.length, 3000);
  assert.equal(cleanDescription(undefined), '');
});

test('deduplicateByJobId and filterNewJobs remove duplicates and saved IDs', () => {
  const jobs = [
    normalizeRemotiveJob({ id: 1, title: 'Job 1' }),
    normalizeRemotiveJob({ id: 1, title: 'Job 1 Duplicate' }),
    normalizeRemotiveJob({ id: 2, title: 'Job 2' }),
    normalizeRemotiveJob({ id: 3, title: 'Job 3' }),
  ];

  const unique = deduplicateByJobId(jobs);
  assert.deepEqual(
    unique.map((j) => j.job_id),
    ['remotive_1', 'remotive_2', 'remotive_3'],
  );

  const fresh = filterNewJobs(unique, new Set(['remotive_2']));
  assert.deepEqual(
    fresh.map((j) => j.job_id),
    ['remotive_1', 'remotive_3'],
  );
});

test('prefilter rejects senior/foreign-city/non-software/grad-only jobs and prioritizes India interns', () => {
  assert.equal(isLocationEligibleForIndia('Bengaluru, India'), true);
  assert.equal(isLocationEligibleForIndia('Worldwide'), true);
  assert.equal(isLocationEligibleForIndia('Remote'), true);
  assert.equal(isLocationEligibleForIndia('USA Only'), false);
  assert.equal(isLocationEligibleForIndia('Europe, EMEA, Germany'), false);
  assert.equal(isLocationEligibleForIndia('Toronto'), false);
  assert.equal(isLocationEligibleForIndia('Belgrade, Serbia'), false);

  const salesJob = normalizeRemotiveJob({
    id: 1,
    title: 'Inside Sales Contractor',
    candidate_required_location: 'Worldwide',
  });
  const seniorJob = normalizeRemotiveJob({
    id: 2,
    title: 'Senior Full-Stack React Engineer',
    candidate_required_location: 'Worldwide',
  });
  const usJob = normalizeRemotiveJob({
    id: 3,
    title: 'Software Engineer Intern',
    candidate_required_location: 'USA',
  });
  const contentIntern = normalizeRemotiveJob({
    id: 6,
    title: 'Content - Intern',
    candidate_required_location: 'Bengaluru, India',
  });
  const phdIntern = normalizeRemotiveJob({
    id: 7,
    title: "Master's Machine Learning Engineer, Intern",
    candidate_required_location: 'India',
  });
  const salesEngineer = normalizeRemotiveJob({
    id: 8,
    title: 'Ubuntu Sales Engineer (Entry-Level)',
    candidate_required_location: 'Worldwide',
  });
  const remoteEngineer = normalizeRemotiveJob({
    id: 4,
    title: 'Full-Stack Software Engineer',
    candidate_required_location: 'Worldwide',
    tags: ['react', 'node.js'],
  });
  const indiaIntern = normalizeRemotiveJob({
    id: 5,
    title: 'AI / ML Software Engineer Intern',
    candidate_required_location: 'Hyderabad, India',
    job_type: 'internship',
    tags: ['python', 'llm', 'react'],
  });

  assert.equal(isRelevantEntryOrTechJob(salesJob), false);
  assert.equal(isRelevantEntryOrTechJob(seniorJob), false);
  assert.equal(isRelevantEntryOrTechJob(usJob), false);
  assert.equal(isRelevantEntryOrTechJob(contentIntern), false);
  assert.equal(isRelevantEntryOrTechJob(phdIntern), false);
  assert.equal(isRelevantEntryOrTechJob(salesEngineer), false);
  assert.equal(isRelevantEntryOrTechJob(remoteEngineer), true);
  assert.equal(isRelevantEntryOrTechJob(indiaIntern), true);

  const ranked = preFilterAndRankJobs([
    salesJob,
    seniorJob,
    usJob,
    contentIntern,
    phdIntern,
    salesEngineer,
    remoteEngineer,
    indiaIntern,
  ]);
  assert.deepEqual(
    ranked.map((j) => j.job_id),
    ['remotive_5', 'remotive_4'],
  );
  assert.ok(computeHeuristicPriority(indiaIntern) > computeHeuristicPriority(remoteEngineer));
});

test('formatIsoInTimeZone formats Asia/Kolkata with +05:30 offset', () => {
  const iso = formatIsoInTimeZone(new Date('2026-11-27T02:30:00.123Z'), 'Asia/Kolkata');
  assert.equal(iso, '2026-11-27T08:00:00.123+05:30');
});

test('parseAiScoringResponse handles fenced JSON, clamping, eligibility, and failures', () => {
  const job = normalizeRemotiveJob({
    id: 42,
    title: 'Full-Stack Intern',
    company_name: 'Startup',
    url: 'https://remotive.com/42',
  });

  const fenced = parseAiScoringResponse(
    job,
    '```json\n{"match_score": 104.6, "matched_skills": ["React", "Node.js"], "skill_gaps": ["Docker"], "eligibility": "eligible", "summary": "Strong fit", "recommended_action": "apply"}\n```',
    { now: new Date('2026-11-27T02:30:00.000Z') },
  );

  assert.equal(fenced.scored, true);
  assert.equal(fenced.match_score, 100);
  assert.equal(fenced.matched_skills, 'React, Node.js');
  assert.equal(fenced.shortlisted, true);
  assert.equal(fenced.status, 'New');

  const notEligible = parseAiScoringResponse(
    job,
    JSON.stringify({
      match_score: 90,
      matched_skills: [],
      skill_gaps: [],
      eligibility: 'not_eligible',
      summary: 'US only',
      recommended_action: 'skip',
    }),
  );
  assert.equal(notEligible.shortlisted, false);
  assert.equal(notEligible.status, 'Skipped');

  const failed = parseAiScoringResponse(job, 'not valid json');
  assert.equal(failed.scored, false);
  assert.equal(failed.status, 'Error');
  assert.equal(failed.recommended_action, 'error');
});

test('GeminiJobScorer retries once on transient error and falls back cleanly on double failure', async () => {
  const job = normalizeRemotiveJob({
    id: 99,
    title: 'AI Intern',
    url: 'https://remotive.com/99',
  });

  let calls = 0;
  const retryScorer = new GeminiJobScorer({
    apiKey: 'key',
    model: 'models/gemini-3.5-flash-lite',
    waitBetweenTriesMs: 1,
    sleepImpl: async () => {},
    fetchImpl: (async () => {
      calls++;
      if (calls === 1) {
        return new Response('rate limit', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    thought: true,
                    text: 'Let me think about this job...',
                  },
                  {
                    text: JSON.stringify({
                      match_score: 82,
                      matched_skills: ['Python', 'LLMs'],
                      skill_gaps: [],
                      eligibility: 'eligible',
                      summary: 'Great match',
                      recommended_action: 'apply',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  const recovered = await retryScorer.scoreJob(job);
  assert.equal(calls, 2);
  assert.equal(recovered.scored, true);
  assert.equal(recovered.match_score, 82);
  assert.equal(recovered.shortlisted, true);

  const failingScorer = new GeminiJobScorer({
    apiKey: 'key',
    model: 'gemini-3.5-flash-lite',
    waitBetweenTriesMs: 1,
    sleepImpl: async () => {},
    fetchImpl: (async () => new Response('server error', { status: 500 })) as typeof fetch,
  });

  const failed = await failingScorer.scoreJob(job);
  assert.equal(failed.scored, false);
  assert.equal(failed.status, 'Error');
});

test('Google Sheets helpers extract Job_id and job_id columns and align row values to headers', () => {
  const rows = [
    ['Job_id', 'role', 'match_score', 'job_id'],
    ['', 'Old n8n Row', '23', 'remotive_2069746'],
    ['remotive_10', 'Backend Dev', '85', 'remotive_10'],
    ['', 'Empty', '0', ''],
  ];

  const saved = extractSavedJobIdsFromRows(rows);
  assert.deepEqual([...saved], ['remotive_2069746', 'remotive_10']);

  const scored: ScoredJob = {
    ...normalizeRemotiveJob({ id: 20, title: 'SDE Intern', url: 'https://remotive.com/20' }),
    scored: true,
    match_score: 88,
    matched_skills: 'TypeScript',
    skill_gaps: '',
    eligibility: 'eligible',
    summary: 'Good fit',
    recommended_action: 'apply',
    shortlisted: true,
    status: 'New',
    discovered_at: '2026-11-27T08:00:00.000+05:30',
  };

  assert.deepEqual(mapJobToSheetRow(scored, ['Job_id', 'role', 'match_score']), [
    'remotive_20',
    'SDE Intern',
    88,
  ]);
});

test('buildDigest escapes HTML, sorts matches descending, and handles zero matches with failed note', () => {
  const base = normalizeRemotiveJob({
    id: 1,
    title: '<script>alert(1)</script>',
    company_name: 'A & B',
    url: 'https://remotive.com/1',
  });

  const digest = buildDigest([
    {
      ...base,
      job_id: 'remotive_1',
      scored: true,
      match_score: 72,
      matched_skills: 'React',
      skill_gaps: 'Go',
      eligibility: 'eligible',
      summary: 'Match 1',
      recommended_action: 'apply',
      shortlisted: true,
      status: 'New',
      discovered_at: '2026-11-27T08:00:00.000+05:30',
    },
    {
      ...base,
      job_id: 'remotive_2',
      role: 'ML Intern',
      scored: true,
      match_score: 91,
      matched_skills: 'Python',
      skill_gaps: '',
      eligibility: 'eligible',
      summary: 'Top match',
      recommended_action: 'apply',
      shortlisted: true,
      status: 'New',
      discovered_at: '2026-11-27T08:00:00.000+05:30',
    },
    {
      ...base,
      job_id: 'remotive_3',
      scored: false,
      match_score: 0,
      matched_skills: '',
      skill_gaps: '',
      eligibility: 'uncertain',
      summary: 'AI scoring failed - will retry on the next run',
      recommended_action: 'error',
      shortlisted: false,
      status: 'Error',
      discovered_at: '2026-11-27T08:00:00.000+05:30',
    },
  ]);

  assert.equal(digest.subject, 'AI Job Hunter: 2 new matches');
  assert.ok(digest.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(digest.html.indexOf('ML Intern') < digest.html.indexOf('A &amp; B'));
  assert.ok(digest.html.includes('1 job(s) could not be scored today'));

  const emptyDigest = buildDigest([
    {
      ...base,
      scored: true,
      match_score: 40,
      matched_skills: '',
      skill_gaps: '',
      eligibility: 'eligible',
      summary: 'Low match',
      recommended_action: 'skip',
      shortlisted: false,
      status: 'Skipped',
      discovered_at: '2026-11-27T08:00:00.000+05:30',
    },
  ]);
  assert.equal(emptyDigest.subject, 'AI Job Hunter: no new matches today');
  assert.ok(emptyDigest.html.includes('1 new listing(s) were checked'));
  assert.equal(escapeHtml(`"a" & 'b'`), '&quot;a&quot; &amp; &#39;b&#39;');
});

test('runDailyDiscovery deduplicates, prefilters, limits, saves scored jobs, sends digest, and alerts on fatal errors', async () => {
  const appended: ScoredJob[] = [];
  const sentEmails: EmailMessage[] = [];
  const silentLogger = { log: () => {}, warn: () => {}, error: () => {} };

  const sheetStore: JobSheetStore = {
    getSavedJobIds: async () => new Set(['remotive_1']),
    appendJobs: async (jobs) => {
      appended.push(...jobs);
    },
  };

  const config = loadConfig({ ...makeBaseEnv(), MAX_JOBS_PER_RUN: '2' }, []);
  const summary = await runDailyDiscovery({
    config,
    logger: silentLogger,
    fetchJobs: async () => [
      normalizeRemotiveJob({ id: 1, title: 'Already Saved Software Engineer', url: 'https://remotive.com/1' }),
      normalizeRemotiveJob({ id: 99, title: 'Inside Sales Representative', candidate_required_location: 'Worldwide', url: 'https://remotive.com/99' }),
      normalizeRemotiveJob({ id: 2, title: 'Frontend Developer Intern', company_name: 'GoodCo', candidate_required_location: 'India', url: 'https://remotive.com/2' }),
      normalizeRemotiveJob({ id: 3, title: 'Broken AI Engineer', company_name: 'FailCo', candidate_required_location: 'Worldwide', tags: ['python'], url: 'https://remotive.com/3' }),
      normalizeRemotiveJob({ id: 4, title: 'Software Engineer', company_name: 'LaterCo', candidate_required_location: 'Worldwide', url: 'https://remotive.com/4' }),
    ],
    sheetStore,
    scorer: {
      scoreJob: async (job) => {
        if (job.job_id === 'remotive_3') {
          return parseAiScoringResponse(job, undefined);
        }
        return parseAiScoringResponse(
          job,
          JSON.stringify({
            match_score: 85,
            matched_skills: ['TypeScript'],
            skill_gaps: [],
            eligibility: 'eligible',
            summary: 'Fits well',
            recommended_action: 'apply',
          }),
        );
      },
    },
    mailer: {
      send: async (msg) => {
        sentEmails.push(msg);
      },
    },
  });

  assert.equal(summary.fetchedCount, 5);
  assert.equal(summary.newCount, 4);
  assert.equal(summary.preFilteredCount, 3);
  assert.equal(summary.processedCount, 2);
  assert.equal(summary.scoredOkCount, 1);
  assert.equal(summary.scoredFailedCount, 1);
  assert.equal(summary.savedToSheetCount, 1);
  assert.equal(appended.length, 1);
  assert.equal(appended[0]?.job_id, 'remotive_2');
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0]?.subject, 'AI Job Hunter: 1 new match');

  const errorAlerts: EmailMessage[] = [];
  await assert.rejects(
    runDailyDiscovery({
      config,
      logger: silentLogger,
      fetchJobs: async () => {
        throw new Error('All job sources failed');
      },
      sheetStore,
      scorer: { scoreJob: async (job) => parseAiScoringResponse(job, undefined) },
      mailer: {
        send: async (msg) => {
          errorAlerts.push(msg);
        },
      },
    }),
    /All job sources failed/,
  );

  assert.equal(errorAlerts.length, 1);
  assert.equal(errorAlerts[0]?.subject, 'AI Job Hunter failed');
  assert.ok(errorAlerts[0]?.text?.includes('All job sources failed'));
});
