import { buildDigest } from './digest.js';
import { buildErrorAlertText } from './mailer.js';
import { deduplicateByJobId, filterNewJobs } from './normalize.js';
import { preFilterAndRankJobs } from './prefilter.js';
import type {
  AppConfig,
  DigestOutput,
  JobScorer,
  JobSheetStore,
  Mailer,
  NormalizedJob,
  ScoredJob,
} from './types.js';

export interface PipelineDependencies {
  config: AppConfig;
  fetchJobs: () => Promise<NormalizedJob[]>;
  sheetStore?: JobSheetStore;
  scorer: JobScorer;
  mailer?: Mailer;
  logger?: Pick<Console, 'log' | 'warn' | 'error'>;
}

export interface PipelineRunSummary {
  fetchedCount: number;
  uniqueCount: number;
  newCount: number;
  preFilteredCount: number;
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
  let currentStep = 'Fetch Job Sources';

  try {
    log.log(`[1/6] Fetching jobs from [${config.jobSources.join(', ')}]...`);
    const fetchedJobs = await fetchJobs();

    currentStep = 'Remove Duplicates';
    const uniqueJobs = deduplicateByJobId(fetchedJobs);
    log.log(`[2/6] Fetched ${fetchedJobs.length} job(s), ${uniqueJobs.length} unique after deduplication.`);

    currentStep = 'Get Saved Jobs';
    const savedIds =
      config.skipSheets || !sheetStore
        ? new Set<string>()
        : await sheetStore.getSavedJobIds();
    log.log(`[3/6] Loaded ${savedIds.size} saved job_id(s) from Google Sheets.`);

    currentStep = 'Pre-Filter, Rank & Limit';
    const freshJobs = filterNewJobs(uniqueJobs, savedIds);
    const rankedRelevantJobs = preFilterAndRankJobs(freshJobs);
    const limitedJobs = rankedRelevantJobs.slice(0, config.maxJobsPerRun);
    log.log(
      `[4/6] Found ${freshJobs.length} new job(s); ${rankedRelevantJobs.length} passed India/entry-level tech pre-filter; scoring top ${limitedJobs.length}.`,
    );

    if (limitedJobs.length === 0) {
      log.log('No relevant new jobs to score today. Exiting cleanly.');
      return {
        fetchedCount: fetchedJobs.length,
        uniqueCount: uniqueJobs.length,
        newCount: freshJobs.length,
        preFilteredCount: 0,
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
        `  - ${scored.job_id} | ${scored.role} @ ${scored.company} (${scored.location || 'Remote'}) => score=${scored.match_score}, eligibility=${scored.eligibility}, status=${scored.status}`,
      );
    }

    const scoredOk = scoredResults.filter((j) => j.scored);
    const scoredFailedCount = scoredResults.length - scoredOk.length;
    const shortlistedCount = scoredResults.filter((j) => j.shortlisted).length;

    currentStep = 'Save to Sheet';
    let savedToSheetCount = 0;
    if (config.dryRun || config.skipSheets || !sheetStore) {
      log.log(
        `[5/6] Skipping Google Sheets append (${config.dryRun ? 'dry-run' : 'skip-sheets'}). Would save ${scoredOk.length} scored row(s).`,
      );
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
      fetchedCount: fetchedJobs.length,
      uniqueCount: uniqueJobs.length,
      newCount: freshJobs.length,
      preFilteredCount: rankedRelevantJobs.length,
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
