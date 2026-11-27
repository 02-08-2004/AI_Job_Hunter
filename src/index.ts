import 'dotenv/config';
import { loadConfig } from './config.js';
import { GmailSmtpMailer } from './mailer.js';
import { runDailyDiscovery } from './runner.js';
import { GeminiJobScorer } from './scorer.js';
import { GoogleSheetsJobStore } from './sheets.js';
import { fetchAllJobSources } from './sources.js';

async function main(): Promise<void> {
  const config = loadConfig();

  const sheetStore = config.skipSheets
    ? undefined
    : new GoogleSheetsJobStore({
        spreadsheetId: config.googleSheetId,
        sheetName: config.googleSheetName,
        keyFile: config.googleServiceAccountKeyFile,
        serviceAccountJson: config.googleServiceAccountJson,
      });

  const scorer = new GeminiJobScorer({
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
    shortlistMinScore: config.shortlistMinScore,
    timezone: config.timezone,
  });

  const mailer =
    config.gmailUser && config.gmailAppPassword
      ? new GmailSmtpMailer({
          user: config.gmailUser,
          appPassword: config.gmailAppPassword,
        })
      : undefined;

  const summary = await runDailyDiscovery({
    config,
    fetchJobs: () => fetchAllJobSources(config),
    sheetStore,
    scorer,
    mailer,
  });

  console.log(
    'Run complete:',
    JSON.stringify({
      fetchedCount: summary.fetchedCount,
      uniqueCount: summary.uniqueCount,
      newCount: summary.newCount,
      preFilteredCount: summary.preFilteredCount,
      processedCount: summary.processedCount,
      scoredOkCount: summary.scoredOkCount,
      scoredFailedCount: summary.scoredFailedCount,
      shortlistedCount: summary.shortlistedCount,
      savedToSheetCount: summary.savedToSheetCount,
      emailSent: summary.emailSent,
    }),
  );
}

main().catch((error) => {
  console.error('Fatal error:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
