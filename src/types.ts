export type Eligibility = 'eligible' | 'uncertain' | 'not_eligible';
export type RecommendedAction = 'apply' | 'review' | 'skip' | 'error';
export type JobStatus = 'New' | 'Skipped' | 'Error';

export interface RemotiveJobRaw {
  id: number | string;
  url?: string;
  title?: string;
  company_name?: string;
  category?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

export interface RemotiveApiResponse {
  jobs?: RemotiveJobRaw[];
}

export interface NormalizedJob {
  job_id: string;
  company: string;
  role: string;
  location: string;
  job_type: string;
  posted_date: string;
  job_url: string;
  description: string;
  tags: string;
  salary: string;
  source: string;
}

export interface AiScoringPayload {
  match_score?: unknown;
  matched_skills?: unknown;
  skill_gaps?: unknown;
  eligibility?: unknown;
  eligibility_reason?: unknown;
  summary?: unknown;
  recommended_action?: unknown;
}

export interface ScoredJob extends NormalizedJob {
  scored: boolean;
  match_score: number;
  matched_skills: string;
  skill_gaps: string;
  eligibility: Eligibility;
  summary: string;
  recommended_action: RecommendedAction;
  shortlisted: boolean;
  status: JobStatus;
  discovered_at: string;
}

export interface DigestOutput {
  subject: string;
  html: string;
}

export interface JobSheetStore {
  getSavedJobIds(): Promise<Set<string>>;
  appendJobs(jobs: ScoredJob[]): Promise<void>;
}

export interface JobScorer {
  scoreJob(job: NormalizedJob): Promise<ScoredJob>;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html?: string;
  text?: string;
}

export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

export interface AppConfig {
  dryRun: boolean;
  skipSheets: boolean;
  geminiApiKey: string;
  geminiModel: string;
  googleSheetId: string;
  googleSheetName: string;
  googleServiceAccountKeyFile?: string;
  googleServiceAccountJson?: string;
  gmailUser?: string;
  gmailAppPassword?: string;
  emailTo: string;
  alertEmailTo: string;
  jobSources: string[];
  greenhouseBoards: string[];
  remotiveCategory: string;
  remotiveLimit: number;
  maxJobsPerRun: number;
  shortlistMinScore: number;
  timezone: string;
}
