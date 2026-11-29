import { sleep } from 'k6';
import http from 'k6/http';
import exec from 'k6/execution';
import { campo } from '../lib/api.js';
import * as api from './adapter.js';
import * as c from './config.js';
import * as m from './metrics.js';

export const options = {
  scenarios: { dispatch: c.scenario }, thresholds: { ...m.grouped, ...c.thresholds }, systemTags: c.systemTags,
  summaryTrendStats: c.percentiles, maxRedirects: 0, batch: 2, batchPerHost: 2,
  insecureSkipTLSVerify: false, tlsAIAFetch: false, minIterationDuration: c.minIterationDuration,
};

function guard() {
  const effective = exec.test.options;
  const scenarios = effective.scenarios || {};
  const s = scenarios.dispatch || {};
  if (Object.keys(scenarios).length !== 1 || s.executor !== c.scenario.executor ||
    (c.strict ? s.vus !== c.vus || s.iterations !== 1 :
      (s.startVUs || 0) !== 0 || s.stages?.map((p) => p.target).join(',') !== `${c.vus},${c.vus},0`) ||
    effective.insecureSkipTLSVerify !== false || effective.tlsAIAFetch || effective.maxRedirects !== 0 ||
    Object.keys(effective.hosts ?? {}).length || effective.minIterationDuration !== c.minIterationDuration ||
    effective.systemTags?.includes('url') || effective.httpDebug) {
    exec.test.abort('Unsafe effective k6 options; use PROFILE and TARGET_VUS, not k6 scenario/debug overrides');
  }
}

export function setup() {
  guard();
  // Go's HTTP transport also bypasses proxies for literal loopback addresses.
  if (__ENV.NO_PROXY !== '127.0.0.1,::1' || Object.keys(__ENV).some((key) =>
    /^(https?|all)_proxy$/i.test(key) && __ENV[key] ||
    /^no_proxy$/i.test(key) && __ENV[key] !== __ENV.NO_PROXY)) {
    exec.test.abort('Use NO_PROXY=127.0.0.1,::1 and clear proxy variables before running');
  }
  m.start.add(Date.now());
  return { localSetupPassed: true };
}

const uuid = () => crypto.randomUUID();
const callbacks = Object.fromEntries([[200], [201], [200, 409]].map((codes) => [codes.join(), http.expectedStatuses(...codes)]));

function transport(trace) {
  return (method, path, name, statuses, token, payload, key) => ({
    method, url: c.base + path, body: payload ? JSON.stringify(payload) : null,
    params: {
      timeout: c.timeout, redirects: 0, tags: { name: `${method} ${name}`, m5_impl: api.impl },
      responseCallback: callbacks[statuses.join()], headers: {
        'Content-Type': 'application/json', 'X-Request-Id': uuid(), 'X-Load-Run-Id': c.runId,
        traceparent: `00-${trace}-${uuid().replace(/-/g, '').slice(0, 16)}-01`,
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}),
      },
    }, statuses,
  });
}
function wire({ method, url, body, params }) { return { method, url, body, params }; }
function report(step, req, res, loser) {
  m.recordHttp(step, res, req.statuses.includes(res.status), loser);
  if (c.strict) console.log(JSON.stringify({ run: c.runId, step, status: res.status,
    requestId: req.params.headers['X-Request-Id'], traceparent: req.params.headers.traceparent }));
  return res;
}
function send(step, req) { return report(step, req, http.request(req.method, req.url, req.body, req.params)); }

function outcome(observation) {
  if (!observation.parent) return 'unknown';
  const s = observation.state;
  if (['pendiente', 'pendiente_asignacion', 'buscando'].includes(s)) return 'observed_pending';
  if (['asignada', 'sin_disponibilidad', 'cancelada'].includes(s)) return s;
  return 'unknown';
}

export default function (setupData) {
  const vu = exec.vu.idInTest;
  if (setupData?.localSetupPassed !== true) exec.test.abort('Local safety setup is required');
  if (exec.scenario.name !== 'dispatch' || vu > c.vus || c.strict && exec.vu.iterationInScenario > 0) {
    exec.test.abort('Unexpected k6 executor or fixture index');
  }
  const begin = Date.now(), fixture = c.fixtures[vu - 1], service = c.auth[0];
  const build = transport(uuid().replace(/-/g, ''));
  m.started.add(1);
  let id;
  function read(step) {
    const res = send(step, api.readback(build, id, fixture, service));
    return { res, seen: res.status === 200 ? api.observed(res, id, fixture) : {} };
  }
  function fail(step, reason, seen) {
    // One best-effort observation after earlier failure; never overwrite the primary error.
    const observation = seen || (id ? read('recovery').seen : {});
    m.finish(begin, step, reason, outcome(observation));
  }

  const create = send('create', api.create(build, fixture, {
    origen_latitud: fixture.lat, origen_longitud: -58.9867,
    destino_latitud: -27.4692, destino_longitud: -58.8306, tipo_vehiculo: 'AUTO',
  }, uuid()));
  const candidate = campo(create, 'solicitud_id');
  if (c.isId(candidate)) id = candidate;
  if (create.status !== 201) return fail('create', m.classify(create));
  m.created.add(1);
  if (!id || campo(create, 'cliente_id') !== fixture.clientId) return fail('create', 'contract');

  const deadline = Date.now() + c.offerMs;
  let offers = [];
  while (Date.now() < deadline) {
    const req = api.offers(build, id, service);
    req.params.timeout = Math.max(1, Math.min(c.timeout, deadline - Date.now()));
    const res = send('poll', req);
    if (res.status !== 200) return fail('poll', m.classify(res));
    const list = api.list(res);
    if (!list) return fail('poll', 'contract');
    offers = fixture.drivers.map((driver) => list.find((o) => o && c.isId(o.oferta_id) &&
      o.solicitud_id === id && o.estado === 'pendiente' && o.conductor_id === driver)).filter(Boolean);
    if (c.racing ? offers.length === 2 && offers[0].oferta_id !== offers[1].oferta_id : offers.length) break;
    const remaining = deadline - Date.now();
    if (remaining > 0) sleep(Math.min(c.pollMs, remaining) / 1000);
  }
  if (c.racing ? offers.length !== 2 || offers[0].oferta_id === offers[1].oferta_id : !offers.length) {
    return fail('poll', 'no_eligible_offers');
  }
  m.recordOffer(Date.now() - begin);
  sleep(c.thinkMin + Math.random() * (c.thinkMax - c.thinkMin));

  const selected = c.racing ? offers : offers.slice(0, 1);
  const reqs = selected.map((offer) => api.accept(build, offer, fixture, service, uuid(), c.racing));
  const responses = c.racing
    ? http.batch(reqs.map(wire)).map((r, i) => report('accept', reqs[i], r, api.raceLoser))
    : [send('accept', reqs[0])];
  const unexpected = responses.find((r, i) => !reqs[i].statuses.includes(r.status));
  if (unexpected) return fail('accept', m.classify(unexpected));
  const winners = responses.map((r, i) => r.status === 200 && api.accepted(r, selected[i], id) ? selected[i] : null).filter(Boolean);
  if (winners.length !== 1 || c.racing && responses.filter((r) => r.status === api.raceLoser).length !== 1) {
    return fail('accept', c.racing ? 'race_contract' : 'contract');
  }
  m.accepted.add(1);
  const { res, seen } = read('verify');
  if (res.status !== 200) return fail('verify', m.classify(res), seen);
  if (!seen.parent) return fail('verify', 'parent_readback_unavailable', seen);
  if (outcome(seen) !== 'asignada' || seen.driver !== winners[0].conductor_id) {
    return fail('verify', 'persisted_winner_mismatch', seen);
  }
  m.finish(begin, 'verify', null, outcome(seen));
}

export function handleSummary(data) { return m.summary(data, c, api.impl); }
