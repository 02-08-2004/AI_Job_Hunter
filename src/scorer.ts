import { formatIsoInTimeZone } from './normalize.js';
import type {
  AiScoringPayload,
  Eligibility,
  JobScorer,
  NormalizedJob,
  RecommendedAction,
  ScoredJob,
} from './types.js';

export interface GeminiScorerOptions {
  apiKey: string;
  model: string;
  shortlistMinScore?: number;
  timezone?: string;
  maxTries?: number;
  waitBetweenTriesMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => Date;
}

const VALID_ELIGIBILITIES = new Set<Eligibility>(['eligible', 'uncertain', 'not_eligible']);
const VALID_ACTIONS = new Set<RecommendedAction>(['apply', 'review', 'skip', 'error']);

export function buildJobScoringPrompt(job: NormalizedJob): string {
  return `You are a job-matching assistant. Evaluate the job below against the candidate profile, using only evidence in the text. Do not invent requirements, salaries, dates or qualifications.

CANDIDATE PROFILE
B.Tech CSE, SRM University AP, graduating 2027
SDE Intern, Software Development Engineer, Frontend Developer, Full-Stack Developer, Machine Learning / AI Intern, QA Engineer, Product Support Engineer
Programming: C++, Python, JavaScript, TypeScript. Frontend: React, Next.js, Tailwind CSS. Backend: Node.js, Express.js, Flask. Databases: MongoDB, Supabase, Firebase. AI/ML: Machine Learning, Deep Learning, NLP, LLMs, RAG pipelines, vector databases. Tools: Git, GitHub, VS Code.
StudyBuddy AI: RAG-based AI tutoring platform integrating Google Classroom and Google Drive, with chat over course notes, quiz generation, and flashcards. Tech stack: Next.js 15, Supabase pgvector, GPT-4o/Nebius AI, Google OAuth. Real Estate Auction Platform: Real estate bidding and auction application using Firebase. CareGPT: AI-powered healthcare assistant. News Classifier: News article classification using Flask, TF-IDF, and Multinomial Naive Bayes. Emotion-Based Music Player: Music recommendation or playback based on detected emotions.
India: Hyderabad, Bengaluru, Chennai, Visakhapatnam, Delhi, Pune, Mumbai, Vijayawada, Guntur, and Amaravati. Prioritize remote and hybrid opportunities while considering suitable on-site roles.
Current B.Tech student graduating in 2027. Prioritize internships and entry-level roles that accept students and fresh graduates. Check graduation-year eligibility, required skills, work mode, location, stipend/salary, and application deadlines.
The candidate is a student graduating in 2027 with internship experience only, and is based in India.

JOB
Title: ${job.role}
Company: ${job.company}
Location restriction: ${job.location}
Type: ${job.job_type}
Tags: ${job.tags}
Salary: ${job.salary}
Description: ${job.description}

RULES
- Score 0-100: role relevance 30, technical skill overlap 30, project and experience relevance 20, eligibility and seniority fit 20.
- Set eligibility to "not_eligible" if the job clearly requires several years of professional experience, or if its location restriction clearly excludes India.
- Set eligibility to "uncertain" when this information is missing.
- A location restriction of "Worldwide" or "Remote" means the candidate in India is allowed to apply.
- Prefer internships, fresher and entry-level software roles. Freelance gigs, data-annotation work, and non-software roles (writing, sales, admin) should score below 30.
- recommended_action: "apply" only if the role is relevant and not "not_eligible"; "review" if unsure; "skip" otherwise.
- The score is a ranking aid, not a hiring probability.

Return ONLY a JSON object, with no markdown and no extra text:
{"match_score": 0, "matched_skills": [], "skill_gaps": [], "eligibility": "eligible", "eligibility_reason": "", "summary": "", "recommended_action": "review"}`;
}

function toSkillList(value: unknown): string {
  if (Array.isArray(value)) return value.map((v) => String(v)).join(', ');
  return String(value ?? '');
}

export function parseAiScoringResponse(
  job: NormalizedJob,
  rawText: string | undefined,
  options: { shortlistMinScore?: number; timezone?: string; now?: Date } = {},
): ScoredJob {
  const minScore = options.shortlistMinScore ?? 70;
  const timezone = options.timezone ?? 'Asia/Kolkata';
  const now = options.now ?? new Date();

  let ai: AiScoringPayload = {};
  let parsed = false;

  if (rawText && rawText.trim()) {
    try {
      const cleaned = rawText.replace(/```json|```/g, '').trim();
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start !== -1 && end >= start) {
        ai = JSON.parse(cleaned.slice(start, end + 1)) as AiScoringPayload;
        parsed = true;
      }
    } catch {
      parsed = false;
    }
  }

  const numericScore = Number(ai.match_score);
  const ok = parsed && Number.isFinite(numericScore);
  const finalScore = ok ? Math.max(0, Math.min(100, Math.round(numericScore))) : 0;

  const rawEligibility = String(ai.eligibility ?? '') as Eligibility;
  const eligibility: Eligibility = VALID_ELIGIBILITIES.has(rawEligibility)
    ? rawEligibility
    : 'uncertain';

  const rawAction = String(ai.recommended_action ?? '') as RecommendedAction;
  const recommendedAction: RecommendedAction = ok
    ? VALID_ACTIONS.has(rawAction) && rawAction !== 'error'
      ? rawAction
      : 'review'
    : 'error';

  const shortlisted =
    ok && finalScore >= minScore && eligibility !== 'not_eligible' && Boolean(job.job_url);

  return {
    ...job,
    scored: ok,
    match_score: finalScore,
    matched_skills: toSkillList(ai.matched_skills),
    skill_gaps: toSkillList(ai.skill_gaps),
    eligibility,
    summary: ok
      ? String(ai.summary ?? '')
      : 'AI scoring failed - will retry on the next run',
    recommended_action: recommendedAction,
    shortlisted,
    status: ok ? (shortlisted ? 'New' : 'Skipped') : 'Error',
    discovered_at: formatIsoInTimeZone(now, timezone),
  };
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
  error?: { message?: string };
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export class GeminiJobScorer implements JobScorer {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly shortlistMinScore: number;
  private readonly timezone: string;
  private readonly maxTries: number;
  private readonly waitBetweenTriesMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly nowImpl: () => Date;

  constructor(options: GeminiScorerOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model.replace(/^models\//, '');
    this.shortlistMinScore = options.shortlistMinScore ?? 70;
    this.timezone = options.timezone ?? 'Asia/Kolkata';
    this.maxTries = options.maxTries ?? 2;
    this.waitBetweenTriesMs = options.waitBetweenTriesMs ?? 5_000;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepImpl = options.sleepImpl ?? defaultSleep;
    this.nowImpl = options.nowImpl ?? (() => new Date());
  }

  async scoreJob(job: NormalizedJob): Promise<ScoredJob> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.maxTries; attempt++) {
      try {
        const rawText = await this.callGemini(buildJobScoringPrompt(job));
        const scored = parseAiScoringResponse(job, rawText, {
          shortlistMinScore: this.shortlistMinScore,
          timezone: this.timezone,
          now: this.nowImpl(),
        });
        if (scored.scored) {
          return scored;
        }
        lastError = new Error('Model returned unparseable JSON payload');
      } catch (error) {
        lastError = error;
      }

      if (attempt < this.maxTries) {
        await this.sleepImpl(this.waitBetweenTriesMs);
      }
    }

    const message = lastError instanceof Error ? lastError.message : String(lastError);
    console.warn(`[AI Job Scorer] Failed for ${job.job_id} (${job.role}): ${message}`);

    return parseAiScoringResponse(job, undefined, {
      shortlistMinScore: this.shortlistMinScore,
      timezone: this.timezone,
      now: this.nowImpl(),
    });
  }

  private async callGemini(prompt: string): Promise<string> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`Gemini API HTTP ${response.status}: ${body.slice(0, 300)}`);
      }

      const data = (await response.json()) as GeminiGenerateContentResponse;
      if (data.error?.message) {
        throw new Error(`Gemini API error: ${data.error.message}`);
      }

      const text = data.candidates?.[0]?.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text ?? '')
        .join('')
        .trim();

      if (!text) {
        throw new Error('Gemini API returned empty candidate text');
      }

      return text;
    } finally {
      clearTimeout(timeout);
    }
  }
}
