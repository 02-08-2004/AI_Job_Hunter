import { buildDigest } from './digest.js';
import { buildErrorAlertText } from './mailer.js';
import { deduplicateByJobId, filterNewJobs, normalizeRemotiveJob } from './normalize.js';
import type {
  AppConfig,
  DigestOutput,
  JobScorer,
  JobSheetStore,
  Mailer,
  RemotiveJobRaw,
  ScoredJob,
} from './types.js';

export interface PipelineDependencies {
  config: AppConfig;
  fetchJobs: (category: string, limit: number) => Promise<RemotiveJobRaw[]>;
  sheetStore?: JobSheetStore;
  scorer: JobScorer;
  mailer?: Mailer;
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export interface PipelineRunSummary {
  fetchedCount: number;
  uniqueCount: number;
  newCount: number;
  processedCount: number;
  scoredOkCount: number;
  scoredFailedCount: number;
  shortlistedCount: number;
  savedToSheetCount: number;
  emailSent: boolean;
  digest?: DigestOutput;
}

export async function runDailyDiscovery(
  deps: PipelineDependencies,
): Promise<PipelineRunSummary> {
  const { config, fetchJobs, sheetStore, scorer, mailer } = deps;
  const log = deps.logger ?? console;
  let currentStep = 'Remotive API';

  try {
    log.log(`[1/6] Fetching Remotive jobs (category=${config.remotiveCategory}, limit=${config.remotiveLimit})...`);
    const rawJobs = await fetchJobs(config.remotiveCategory, config.remotiveLimit);

    currentStep = 'Normalize Jobs & Remove Duplicates';
    const normalized = rawJobs.map(normalizeRemotiveJob);
    const uniqueJobs = deduplicateByJobId(normalized);
    log.log(`[2/6] Fetched ${rawJobs.length} job(s), ${uniqueJobs.length} unique after deduplication.`);

    currentStep = 'Get Saved Jobs';
    const savedIds =
      config.skipSheets || !sheetStore
        ? new Set<string>()
        : await sheetStore.getSavedJobIds();
    log.log(`[3/6] Loaded ${savedIds.size} saved job_id(s) from Google Sheets.`);

    currentStep = 'Keep New Jobs & Limit';
    const freshJobs = filterNewJobs(uniqueJobs, savedIds);
    const limitedJobs = freshJobs.slice(0, config.maxJobsPerRun);
    log.log(`[4/6] Found ${freshJobs.length} new job(s); processing up to ${limitedJobs.length}.`);

    if (limitedJobs.length === 0) {
      log.log('No new jobs to score today. Exiting cleanly.');
      return {
        fetchedCount: rawJobs.length,
        uniqueCount: uniqueJobs.length,
        newCount: 0,
        processedCount: 0,
        scoredOkCount: 0,
        scoredFailedCount: 0,
        shortlistedCount: 0,
        savedToSheetCount: 0,
        emailSent: false,
      };
    }

    currentStep = 'AI Job Scorer';
    const scoredResults: ScoredJob[] = [];
    for (const job of limitedJobs) {
      const scored = await scorer.scoreJob(job);
      scoredResults.push(scored);
      log.log(
        `  - ${scored.job_id} | ${scored.role} @ ${scored.company} => score=${scored.match_score}, eligibility=${scored.eligibility}, status=${scored.status}`,
      );
    }

    const scoredOk = scoredResults.filter((j) => j.scored);
    const scoredFailedCount = scoredResults.length - scoredOk.length;
    const shortlistedCount = scoredResults.filter((j) => j.shortlisted).length;

    currentStep = 'Save to Sheet';
    let savedToSheetCount = 0;
    if (config.dryRun || config.skipSheets || !sheetStore) {
      log.log(`[5/6] Skipping Google Sheets append (${config.dryRun ? 'dry-run' : 'skip-sheets'}). Would save ${scoredOk.length} scored row(s).`);
    } else if (scoredOk.length > 0) {
      await sheetStore.appendJobs(scoredOk);
      savedToSheetCount = scoredOk.length;
      log.log(`[5/6] Saved ${savedToSheetCount} scored row(s) to Google Sheets.`);
    } else {
      log.log('[5/6] No successfully scored jobs to save to Google Sheets.');
    }

    currentStep = 'Build Digest & Send Digest';
    const digest = buildDigest(scoredResults, config.shortlistMinScore);
    let emailSent = false;

    if (config.dryRun || !mailer) {
      log.log(`[6/6] Dry-run mode: skipping email send. Subject would be: "${digest.subject}"`);
    } else {
      await mailer.send({
        to: config.emailTo,
        subject: digest.subject,
        html: digest.html,
      });
      emailSent = true;
      log.log(`[6/6] Sent digest email to ${config.emailTo}: "${digest.subject}"`);
    }

    return {
      fetchedCount: rawJobs.length,
      uniqueCount: uniqueJobs.length,
      newCount: freshJobs.length,
      processedCount: limitedJobs.length,
      scoredOkCount: scoredOk.length,
      scoredFailedCount,
      shortlistedCount,
      savedToSheetCount,
      emailSent,
      digest,
    };
  } catch (error) {
    log.error(`[Error in ${currentStep}]`, error);

    if (!config.dryRun && mailer) {
      try {
        await mailer.send({
          to: config.alertEmailTo,
          subject: 'AI Job Hunter failed',
          text: buildErrorAlertText(currentStep, error),
        });
        log.error(`Sent failure alert email to ${config.alertEmailTo}.`);
      } catch (alertError) {
        log.error('Failed to send error alert email:', alertError);
      }
    }

    throw error;
  }
}
