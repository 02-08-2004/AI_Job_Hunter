import type { NormalizedJob } from './types.js';

const INDIA_OR_GLOBAL_REGEX =
  /\b(india|hyderabad|bengaluru|bangalore|chennai|visakhapatnam|vizag|vijayawada|guntur|amaravati|delhi|ncr|gurgaon|gurugram|noida|pune|mumbai|kolkata|worldwide|anywhere|global|apac)\b/i;

const FOREIGN_REGION_REGEX =
  /\b(usa|u\.s\.|united states|americas|north america|canada|toronto|vancouver|montreal|uk|united kingdom|england|london|europe|emea|germany|berlin|munich|cologne|france|paris|spain|madrid|netherlands|amsterdam|poland|warsaw|ireland|dublin|switzerland|zurich|austria|serbia|belgrade|latam|latin america|brazil|mexico|australia|sydney|melbourne|new zealand|saudi arabia|china|japan|tokyo|singapore|israel|san francisco|new york|seattle|chicago|boston|atlanta|austin|washington|d\.c\.|california|texas|illinois|michigan|ohio|virginia|florida|ontario|european timezones|usa timezones)\b/i;

const SENIOR_OR_ADVANCED_DEGREE_REGEX =
  /\b(senior|sr\.?|staff|principal|lead|tech lead|head of|director|vp|vice president|manager|executive|intermediate|architect|fellow|phd|ph\.d\.|doctorate|master'?s|m\.sc\.|ii|iii|iv|v)\b/i;

const NON_SOFTWARE_TITLE_REGEX =
  /\b(sales|sales engineer|pre-?sales|account executive|copywriter|content|writer|customer service|customer support|customer success|patient care|office assistant|bookkeeping|accounts payable|accountant|hr\b|human resources|recruiter|talent|paid media|marketing|seo|clinical|nurse|video annotation|data entry|pentester|support specialist|produktspezialist|operations|finance|legal|compliance|payroll)\b/i;

const TECH_OR_ENTRY_REGEX =
  /\b(intern|internship|fresher|new grad|graduate|entry|junior|jr\.?|trainee|apprentice|software|sde|swe|developer|engineer|programmer|frontend|front-end|full-stack|fullstack|full stack|backend|back-end|react|next\.js|nextjs|node\.js|nodejs|typescript|javascript|python|c\+\+|ai|ml|machine learning|deep learning|nlp|llm|rag|qa|quality assurance|test|product support)\b/i;

const INTERN_ENTRY_BOOST_REGEX =
  /\b(intern|internship|fresher|new grad|graduate|entry|junior|jr\.?|trainee|apprentice|associate|sde.?1|software engineer i\b)\b/i;

const CORE_STACK_KEYWORDS = [
  'react',
  'next.js',
  'nextjs',
  'typescript',
  'javascript',
  'node.js',
  'nodejs',
  'express',
  'python',
  'flask',
  'c++',
  'mongodb',
  'supabase',
  'firebase',
  'machine learning',
  'deep learning',
  'nlp',
  'llm',
  'rag',
  'full-stack',
  'fullstack',
  'frontend',
  'qa',
];

export function isLocationEligibleForIndia(location: string): boolean {
  const loc = location.trim();
  if (!loc) return true;

  if (INDIA_OR_GLOBAL_REGEX.test(loc)) {
    return true;
  }

  // Generic "Remote" without a foreign country/region qualifier is eligible;
  // specific foreign cities like "Toronto" or "Belgrade, Serbia" are excluded.
  if (/\bremote\b/i.test(loc) && !FOREIGN_REGION_REGEX.test(loc)) {
    return true;
  }

  return false;
}

export function isRelevantEntryOrTechJob(job: NormalizedJob): boolean {
  const title = job.role.trim();
  const titleAndTags = `${title} ${job.tags}`.toLowerCase();

  if (!isLocationEligibleForIndia(job.location)) {
    return false;
  }

  const isUndergradIntern =
    /\b(intern|internship|apprentice|trainee)\b/i.test(title) &&
    !/\b(phd|ph\.d\.|doctorate|master'?s|m\.sc\.)\b/i.test(title);

  if (SENIOR_OR_ADVANCED_DEGREE_REGEX.test(title)) {
    if (!isUndergradIntern || /\b(phd|ph\.d\.|doctorate|master'?s|m\.sc\.)\b/i.test(title)) {
      return false;
    }
  }

  const hasExplicitSoftwareRole =
    /\b(software|developer|programmer|sde|swe|frontend|front-end|full-stack|fullstack|full stack|backend|qa|machine learning|ai engineer|ml engineer)\b/i.test(
      title,
    );

  if (NON_SOFTWARE_TITLE_REGEX.test(title) && (!hasExplicitSoftwareRole || /\bsales\b/i.test(title))) {
    return false;
  }

  if (!TECH_OR_ENTRY_REGEX.test(titleAndTags)) {
    return false;
  }

  if (
    /\b(freelance|contractor)\b/i.test(job.job_type) &&
    /\b(annotation|labeling|writer|sales)\b/i.test(title)
  ) {
    return false;
  }

  return true;
}

export function computeHeuristicPriority(job: NormalizedJob): number {
  let score = 0;
  const title = job.role.toLowerCase();
  const combined = `${job.role} ${job.tags} ${job.description.slice(0, 800)}`.toLowerCase();

  if (INTERN_ENTRY_BOOST_REGEX.test(title) || /\bintern/i.test(job.job_type)) {
    score += 40;
  }

  if (
    /\b(india|hyderabad|bengaluru|bangalore|chennai|pune|mumbai|delhi|noida|gurgaon|gurugram)\b/i.test(
      job.location,
    )
  ) {
    score += 35;
  } else if (/\b(worldwide|anywhere|global|apac)\b/i.test(job.location)) {
    score += 15;
  }

  if (/\b(software|sde|swe|developer|frontend|full.?stack|ai|ml|machine learning|qa)\b/i.test(title)) {
    score += 20;
  }

  if (/\b(kernel|embedded|firmware|silicon|graphics|hardware)\b/i.test(title)) {
    score -= 25;
  }

  for (const kw of CORE_STACK_KEYWORDS) {
    if (combined.includes(kw)) {
      score += 12;
    }
  }

  return score;
}

export function preFilterAndRankJobs(
  jobs: NormalizedJob[],
  maxPerCompany = 3,
): NormalizedJob[] {
  const ranked = jobs
    .filter(isRelevantEntryOrTechJob)
    .map((job) => ({ job, priority: computeHeuristicPriority(job) }))
    .sort((a, b) => b.priority - a.priority);

  const companyCounts = new Map<string, number>();
  const diverse: NormalizedJob[] = [];

  for (const entry of ranked) {
    const companyKey = entry.job.company.trim().toLowerCase() || entry.job.job_id;
    const count = companyCounts.get(companyKey) ?? 0;
    if (count >= maxPerCompany) continue;
    companyCounts.set(companyKey, count + 1);
    diverse.push(entry.job);
  }

  return diverse;
}
