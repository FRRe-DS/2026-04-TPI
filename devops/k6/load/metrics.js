import { Counter, Gauge, Rate, Trend } from 'k6/metrics';
import { check } from 'k6';

export const start = new Gauge('m5_start_epoch_ms');
export const started = new Counter('m5_flows_started');
const completed = new Counter('m5_flows_completed');
export const created = new Counter('m5_created');
export const offered = new Counter('m5_offered');
export const accepted = new Counter('m5_accepted');
const verified = new Counter('m5_verified');
const verifiedRate = new Rate('m5_verified_rate');
const outcome = new Counter('m5_outcomes');
const failures = new Counter('m5_flow_errors');
const httpErrors = new Counter('m5_http_errors');
const limited = new Counter('m5_http_429');
const raceLoss = new Counter('m5_race_conflicts');
const flow = new Trend('m5_flow_ms', true);
const timeToOffer = new Trend('m5_time_to_offer_ms', true);
const stepTime = Object.fromEntries(['create', 'poll', 'accept', 'verify', 'recovery']
  .map((step) => [step, new Trend(`m5_${step}_ms`, true)]));
const outcomes = ['asignada', 'sin_disponibilidad', 'cancelada', 'observed_pending', 'unknown'];
const httpReasons = ['timeout', 'transport', 'rate_limited', 'auth', 'conflict_or_expiry', 'server', 'client', 'redirect', 'unexpected_status'];
const flowReasons = [...httpReasons, 'contract', 'no_eligible_offers', 'race_contract', 'parent_readback_unavailable', 'persisted_winner_mismatch'];
const groups = [
  ['m5_outcomes', 'outcome', outcomes], ['m5_http_errors', 'reason', httpReasons],
  ['m5_flow_errors', 'reason', flowReasons], ['m5_flow_errors', 'step', Object.keys(stepTime)],
];
// Ask k6 to aggregate the bounded tag sets even when no SLO is configured.
export const grouped = Object.fromEntries(groups.flatMap(([metric, tag, values]) =>
  values.map((v) => [`${metric}{${tag}:${v}}`, ['count>=0']])));

export function classify(res) {
  const s = res.status;
  if (!s) return res.error_code === 1050 ? 'timeout' : 'transport';
  if (s === 429) return 'rate_limited';
  if (s === 401 || s === 403) return 'auth';
  if (s === 409 || s === 410) return 'conflict_or_expiry';
  return s >= 500 ? 'server' : s >= 400 ? 'client' : s >= 300 ? 'redirect' : 'unexpected_status';
}
export function recordHttp(step, res, expected, loser) {
  if (res.timings) stepTime[step].add(res.timings.duration);
  if (res.status === 429) limited.add(1, { step });
  if (res.status === loser) raceLoss.add(1);
  if (!expected) httpErrors.add(1, { step, reason: classify(res) });
}
export function recordOffer(ms) { offered.add(1); timeToOffer.add(ms); }
export function finish(begin, step, reason, state) {
  const ok = !reason;
  completed.add(1);
  verified.add(Number(ok));
  verifiedRate.add(ok);
  check(ok, { 'verified dispatch': (value) => value });
  flow.add(Date.now() - begin, { result: ok ? 'verified' : 'failed' });
  outcome.add(1, { outcome: state });
  if (!ok) failures.add(1, { step, reason });
}

export function summary(data, config, impl) {
  const m = data.metrics;
  const count = (key) => m[key]?.values?.count || 0;
  const denom = count('m5_created');
  const ratio = (n, d) => d ? n / d : null;
  const startMs = m.m5_start_epoch_ms?.values?.value;
  const attempted = count('m5_flows_started');
  const ended = count('m5_flows_completed');
  const verifiedCount = count('m5_verified');
  const result = {
    schema: 1,
    strictPassed: config.strict && verifiedCount === config.vus && attempted === config.vus &&
      ended === attempted && m.http_req_failed?.values?.rate === 0 && m.checks?.values?.rate === 1,
    run: {
      id: config.runId, impl, commit: config.commit, base: config.base, profile: config.profile,
      targetVUs: config.vus, preflight: config.preflight, startedUTC: startMs ? new Date(startMs).toISOString() : null,
      endedUTC: new Date().toISOString(), durationMs: data.state.testRunDurationMs,
      stages: config.strict ? null : config.stages, percentiles: config.percentiles, thresholds: config.thresholds,
      thinkSeconds: [config.thinkMin, config.thinkMax], minIterationSeconds: config.minIterationSeconds, timeoutMs: config.timeout,
      offerWaitMs: config.offerMs, offerPollMs: config.pollMs, grace: config.grace,
    },
    business: {
      attempted, completed: ended, interrupted: attempted - ended, created201: denom,
      offered: count('m5_offered'), accepted: count('m5_accepted'), verified: verifiedCount,
      offeredPer201: ratio(count('m5_offered'), denom),
      acceptedPer201: ratio(count('m5_accepted'), denom), verifiedPer201: ratio(verifiedCount, denom),
      verifiedPerAttempt: ratio(verifiedCount, attempted),
    },
    groups: Object.fromEntries(groups.map(([metric, tag, values]) => [`${metric}_by_${tag}`,
      Object.fromEntries(values.map((v) => [v, count(`${metric}{${tag}:${v}}`)]))])),
    metrics: m,
  };
  return {
    [config.summaryPath]: JSON.stringify(result, null, 2),
    stdout: `${impl} ${config.runId}: verified ${verifiedCount}/${attempted}, created ${denom}, HTTP 429 ${count('m5_http_429')}; summary: ${config.summaryPath}\n`,
  };
}
