import { SharedArray } from 'k6/data';
import * as api from './adapter.js';

function required(name, pattern) {
  const value = __ENV[name] || '';
  if (!pattern.test(value)) throw new Error(`Invalid or missing ${name}`);
  return value;
}
function number(name, fallback, min, max) {
  const raw = __ENV[name];
  const n = raw === undefined ? fallback : Number(raw);
  if (raw === '' || !Number.isFinite(n) || n < min || n > max) throw new Error(`Invalid ${name}`);
  return n;
}

export const profile = __ENV.PROFILE || 'smoke';
export const vus = number('TARGET_VUS', 1, 1, 1000);
export const racing = profile === 'race';
export const strict = profile !== 'load';
if (!(profile === 'smoke' && [1, 5].includes(vus) ||
  profile === 'load' && [50, 100, 500, 1000].includes(vus) ||
  racing && vus === 1 && api.raceLoser)) throw new Error('Unsupported profile/VU combination');

export const runId = required('RUN_ID', /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
export const commit = required('M5_COMMIT', /^[0-9a-f]{40}$/);
export const base = required('BASE_URL', /^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::[1-9][0-9]{0,4})?$/);
const port = /:([0-9]+)$/.exec(base);
if (port && Number(port[1]) > 65535) throw new Error('Invalid BASE_URL port');
if (vus > 5 && !api.supportsParentReadback) {
  throw new Error('Load above 5 VUs requires an adapter that observes the persisted parent');
}
if (vus > 5 && __ENV.ALLOW_HIGH_LOAD !== `${base}@${vus}`) {
  throw new Error('High load requires ALLOW_HIGH_LOAD exactly equal to BASE_URL@TARGET_VUS');
}

export let preflight = 'not_required';
if (api.preflightRequired && vus > 5) {
  if (!__ENV.PREFLIGHT_SUMMARY) throw new Error('Successful exact-revision one-VU preflight required');
  const proof = JSON.parse(open(__ENV.PREFLIGHT_SUMMARY));
  const p = proof.run || {};
  if (proof.schema !== 1 || proof.strictPassed !== true || p.impl !== api.impl || p.commit !== commit ||
    p.base !== base || p.profile !== 'smoke' || p.targetVUs !== 1) throw new Error('Preflight evidence does not match this target');
  preflight = 'matching_smoke';
}

export const timeout = number('HTTP_TIMEOUT_MS', 2000, 100, 30000);
export const pollMs = number('OFFER_POLL_MS', 500, 100, 10000);
export const offerMs = number('OFFER_WAIT_MS', 8000, 500, 60000);
export const thinkMin = number('THINK_MIN_S', 2, 0, 30);
export const thinkMax = number('THINK_MAX_S', 5, thinkMin, 30);
export const minIterationSeconds = number('MIN_ITERATION_S', 2, 1, 30);
if (!Number.isInteger(minIterationSeconds)) throw new Error('MIN_ITERATION_S must be a whole number of seconds');
export const minIterationDuration = `${minIterationSeconds}s`;
export const grace = `${Math.max(minIterationSeconds, Math.ceil((offerMs + 3 * timeout) / 1000 + thinkMax)) + 5}s`;
const fixturesPath = __ENV.FIXTURES_FILE;
if (!fixturesPath) throw new Error('FIXTURES_FILE must point to a private fixture bundle');
if (!__ENV.SUMMARY_PATH && !/^(?:\/|[a-z]:[\\/])/i.test(fixturesPath)) {
  throw new Error('Use an absolute FIXTURES_FILE for the default summary destination');
}
export const summaryPath = __ENV.SUMMARY_PATH ||
  `${fixturesPath.replace(/[^\\/]+$/, '')}m5-${api.impl.toLowerCase()}-${runId}.json`;
export const percentiles = ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)', 'count'];
export const systemTags = ['status', 'method', 'name', 'scenario', 'expected_response', 'error_code'];
export const stages = [{ duration: '1m', target: vus }, { duration: '5m', target: vus }, { duration: '1m', target: 0 }];
export const scenario = strict
  ? { executor: 'per-vu-iterations', vus, iterations: 1, maxDuration: grace, gracefulStop: grace }
  : { executor: 'ramping-vus', startVUs: 0, stages, gracefulRampDown: grace, gracefulStop: grace };
export const thresholds = strict ? {
  checks: ['rate==1'], http_req_failed: ['rate==0'], m5_verified: [`count==${vus}`],
} : {};
if (!strict && __ENV.MAX_HTTP_ERROR_RATE !== undefined) {
  thresholds.http_req_failed = [`rate<=${number('MAX_HTTP_ERROR_RATE', 0, 0, 1)}`];
}
if (!strict && __ENV.MAX_FLOW_P95_MS !== undefined) {
  thresholds.m5_flow_ms = [`p(95)<=${number('MAX_FLOW_P95_MS', 0, 1, 300000)}`];
}
if (!strict && __ENV.MIN_VERIFIED_RATE !== undefined) {
  thresholds.m5_verified_rate = [`rate>=${number('MIN_VERIFIED_RATE', 0, 0, 1)}`];
}

export const isId = (v) => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const jwt = (v) => typeof v === 'string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(v);
export const fixtures = new SharedArray('m5-load-clients', () => {
  const file = JSON.parse(open(fixturesPath));
  if (file.schema !== 1 || !Array.isArray(file.clients) || file.clients.length < vus) throw new Error('Insufficient fixtures');
  if (file.clients.length > 1000) throw new Error('Fixture bundle exceeds 1000 clients');
  const clients = new Set(), drivers = new Set(), origins = new Set();
  for (const row of file.clients.slice(0, vus)) {
    if (!isId(row.clientId) || !jwt(row.token) || clients.has(row.clientId) ||
      !Number.isFinite(row.lat) || row.lat < -90 || row.lat > 90 || origins.has(row.lat) ||
      !Array.isArray(row.drivers) || row.drivers.length !== 2) throw new Error('Invalid or non-isolated fixture row');
    clients.add(row.clientId);
    origins.add(row.lat);
    for (const driver of row.drivers) {
      if (!isId(driver) || drivers.has(driver)) throw new Error('Duplicate or invalid fixture driver');
      drivers.add(driver);
    }
  }
  return file.clients.slice(0, vus);
});
export const auth = new SharedArray('m5-load-service', () => {
  if (!api.needsServiceToken) return [];
  const token = JSON.parse(open(fixturesPath)).serviceToken;
  if (!jwt(token)) throw new Error('Missing fixture service token');
  return [token];
});
