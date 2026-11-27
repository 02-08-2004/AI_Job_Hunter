import type { DigestOutput, ScoredJob } from './types.js';

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });
}

export function isShortlisted(job: ScoredJob, minScore = 70): boolean {
  return (
    job.scored &&
    job.match_score >= minScore &&
    job.eligibility !== 'not_eligible' &&
    Boolean(job.job_url)
  );
}

export function buildDigest(allResults: ScoredJob[], minScore = 70): DigestOutput {
  const shortlisted = allResults
    .filter((job) => isShortlisted(job, minScore))
    .sort((a, b) => b.match_score - a.match_score);

  const failed = allResults.filter((job) => !job.scored).length;
  const scoredCount = allResults.filter((job) => job.scored).length;
  const sources = [...new Set(allResults.map((j) => j.source).filter(Boolean))];
  const sourceLabel = sources.length > 0 ? sources.join(', ') : 'configured job boards';

  const cards = shortlisted
    .map(
      (j) => `
  <div style="border:1px solid #ddd;border-radius:8px;padding:14px;margin:12px 0">
    <h3 style="margin:0 0 6px">${escapeHtml(j.role)} — ${escapeHtml(j.company)}</h3>
    <p style="margin:4px 0"><b>Match:</b> ${escapeHtml(j.match_score)}/100 &nbsp;|&nbsp; <b>Type:</b> ${escapeHtml(j.job_type)} &nbsp;|&nbsp; <b>Location:</b> ${escapeHtml(j.location)}</p>
    <p style="margin:4px 0"><b>Eligibility:</b> ${escapeHtml(j.eligibility)} &nbsp;|&nbsp; <b>Source:</b> ${escapeHtml(j.source)}</p>
    <p style="margin:4px 0"><b>Matched skills:</b> ${escapeHtml(j.matched_skills)}</p>
    <p style="margin:4px 0"><b>Gaps:</b> ${escapeHtml(j.skill_gaps)}</p>
    <p style="margin:4px 0">${escapeHtml(j.summary)}</p>
    <p style="margin:8px 0 0"><a href="${escapeHtml(j.job_url)}">View listing on ${escapeHtml(j.source)}</a></p>
  </div>`,
    )
    .join('');

  const note = failed
    ? `<p style="color:#888">${failed} job(s) could not be scored today and will be retried tomorrow.</p>`
    : '';

  const html = shortlisted.length
    ? `<h2>AI Job Hunter: ${shortlisted.length} new match${shortlisted.length > 1 ? 'es' : ''}</h2>${cards}${note}<p style="color:#888">Jobs sourced from ${escapeHtml(sourceLabel)}.</p>`
    : `<h2>AI Job Hunter: no new matches today</h2><p>${scoredCount} new listing(s) were checked and none scored ${minScore} or higher.</p>${note}<p style="color:#888">Jobs sourced from ${escapeHtml(sourceLabel)}.</p>`;

  const subject = shortlisted.length
    ? `AI Job Hunter: ${shortlisted.length} new match${shortlisted.length > 1 ? 'es' : ''}`
    : 'AI Job Hunter: no new matches today';

  return { subject, html };
}
