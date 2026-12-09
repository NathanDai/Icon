// Codex adversarial-review and Grok critique share review-output.schema.json.
function exactKeys(record, keys) {
  return record !== null && typeof record === 'object' && !Array.isArray(record)
    && Object.keys(record).length === keys.length && keys.every(key => Object.hasOwn(record, key));
}
const nonempty = value => typeof value === 'string' && value.length > 0;
const line = value => Number.isInteger(value) && value >= 1;

export function validStructuredReport(report) {
  if (!exactKeys(report, ['verdict', 'summary', 'findings', 'next_steps'])) return false;
  return ['approve', 'needs-attention'].includes(report.verdict) && nonempty(report.summary)
    && Array.isArray(report.next_steps) && report.next_steps.every(nonempty)
    && Array.isArray(report.findings) && report.findings.every(finding =>
      exactKeys(finding, ['severity', 'title', 'body', 'file', 'line_start', 'line_end', 'confidence', 'recommendation'])
      && ['critical', 'high', 'medium', 'low'].includes(finding.severity)
      && [finding.title, finding.body, finding.file].every(nonempty)
      && line(finding.line_start) && line(finding.line_end)
      && typeof finding.confidence === 'number' && finding.confidence >= 0 && finding.confidence <= 1
      && typeof finding.recommendation === 'string');
}
