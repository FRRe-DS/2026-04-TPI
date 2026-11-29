"""Native k6 v2.4.0 contract checks against an ephemeral loopback stub; never runs load."""

import json
import os
from pathlib import Path
import re
import shutil
from struct import pack, unpack
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic
from uuid import NAMESPACE_URL, uuid5

from prepare_fixtures import plan

HERE = Path(__file__).resolve().parent
IMPL = re.search(r"export const impl = '(G\d+)';", (HERE / 'adapter.js').read_text()).group(1)
ROOT = '/api/v1/solicitudes'
SHA = 'a' * 40


def uid(n):
    return f'00000000-0000-0000-0000-{n:012d}'


REQUEST = uid(9000)
OFFERS = [dict(oferta_id=uid(9100 + i), solicitud_id=REQUEST, estado='pendiente', conductor_id=uid(i + 2))
          for i in range(2)]


def test_fixture_grid():
    seed = 'm5-comparable-v1'
    template = HERE.parents[1] / 'mocks' / 'mappings' / 'm4-cercanos-con-candidatos.json'
    slots = list(plan(seed, 1000, json.loads(template.read_text(encoding='utf-8'))))
    assert len(slots) == 1000
    ids, patterns = set(), []
    for slot, (row, mapping) in enumerate(slots, 1):
        expected = [str(uuid5(NAMESPACE_URL, f'm5-load/{seed}/{kind}/{slot}'))
                    for kind in ('client', 'driver-a', 'driver-b')]
        assert [row['clientId'], *row['drivers']] == expected, slot
        assert [c['conductor_id'] for c in mapping['response']['jsonBody']['conductores']] == expected[1:], slot
        ids.update(expected)
        query = mapping['request']['queryParameters']
        patterns.append(tuple(re.compile(query[f'origen_{axis}']['matches']) for axis in ('latitud', 'longitud')))
    assert len(ids) == 3000

    def matches(lat, lon):
        return [slot for slot, (lat_re, lon_re) in enumerate(patterns, 1)
                if lat_re.fullmatch(lat) and lon_re.fullmatch(lon)]

    def g13_float_query(value):
        # Modela la lectura de FLOAT de precisión simple con seis cifras significativas.
        stored = unpack('!f', pack('!f', value))[0]
        return str(float(format(stored, '.6g')))

    # En este rango, json.dumps modela el decimal corto de String(number) en Node.
    for model, serialize in [('Node', json.dumps), ('Python', str), ('G13 FLOAT', g13_float_query)]:
        lon = serialize(-58.9867)
        for slot, (row, _) in enumerate(slots, 1):
            lat = serialize(row['lat'])
            found = matches(lat, lon)
            assert found == [slot], (model, slot, lat, lon, found)
            assert matches(lat + '00', lon + '00') == [slot], (model, slot)
        assert not matches(serialize(-27.4512), lon), model
        assert not matches(serialize(slots[0][0]['lat']), serialize(-58.9868)), model
    print('PASS fixture grid: 1000 slots (Node, Python, G13 FLOAT)')


class Stub(BaseHTTPRequestHandler):
    def reply(self):
        self.server.seen.append((self.command, self.path))
        raw = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        try:
            sent = json.loads(raw) if raw else None
        except ValueError:
            sent = None
        case = self.server.case
        status, body = 200, None
        if self.path == ROOT and self.command == 'POST':
            status, body = 201, dict(solicitud_id=REQUEST, cliente_id=uid(1))
            if case == 'limited':
                self.server.limited_arrivals.append(monotonic())
                status, body = 429, {}
            if case == 'redirect':
                status, body = 307, {}
        elif self.path == f'{ROOT}/{REQUEST}/ofertas' and self.command == 'GET':
            body = [] if case == 'empty' else OFFERS
        elif self.path == f'{ROOT}/{REQUEST}' and self.command == 'GET':
            state = 'pendiente' if case == 'unassigned' else 'asignada'
            body = dict(solicitud_id=REQUEST, cliente_id=uid(1), estado=state,
                        conductorId=uid(3 if case == 'wrong-winner' else 2))
        elif self.path == f'/api/v1/offers/{uid(9100)}/driver-response' and self.command == 'POST':
            body = dict(status='ACCEPTED', tripId=uid(9999))
        elif self.path == f'/api/v1/offers/{uid(9101)}/driver-response' and self.command == 'POST':
            status, body = (410 if case == 'race-expiry' else 409), {}
        elif self.path == f'/api/v1/ofertas/{uid(9100)}/responder' and self.command == 'POST':
            # G13 desde RF-5.5: el cuerpo es el que manda M3 y FastAPI rechaza uno distinto.
            expected = dict(solicitud_id=REQUEST, oferta_id=uid(9100), conductor_id=uid(2),
                            respuesta='aceptado')
            status, body = (200, dict(repetida=False)) if sent == expected else (422, {})
        else:
            status, body = 500, {}
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        if status == 307:
            self.send_header('Location', '/must-not-follow')
        self.end_headers()
        self.wfile.write(json.dumps(body).encode())

    do_GET = do_POST = do_PATCH = reply

    def log_message(self, *_):
        pass


def verify(server, work, k6):
    def write(name, data):
        path = work / name
        path.write_text(json.dumps(data), encoding='utf-8')
        return str(path)

    def fixtures(n):
        return write('fixtures.json', dict(schema=1, serviceToken='a.b.c', clients=[
            dict(clientId=uid(3*i + 1), drivers=[uid(3*i + 2), uid(3*i + 3)], token='a.b.c', lat=i / 100)
            for i in range(n)]))

    base = f'http://127.0.0.1:{server.server_port}'
    config = write('config.json', {})
    cwd = work / 'cwd'
    cwd.mkdir()
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith('K6_') and
           not k.lower().endswith('_proxy') and k != 'SSLKEYLOGFILE'}
    env.update(BASE_URL=base, NO_PROXY='127.0.0.1,::1', M5_COMMIT=SHA, RUN_ID='contract',
               PROFILE='smoke', TARGET_VUS='1', THINK_MIN_S='0', THINK_MAX_S='0', MIN_ITERATION_S='1',
               OFFER_WAIT_MS='500', OFFER_POLL_MS='100', FIXTURES_FILE=fixtures(1), SUMMARY_PATH='')
    summary = work / f'm5-{IMPL.lower()}-contract.json'

    def k6_case(case, code, *, reason=None, options=(), overrides=None, inspect=False, verified=False, requests=None):
        summary.unlink(missing_ok=True)
        server.case, server.seen, server.limited_arrivals = case, [], []
        args = ['inspect', '--include-system-env-vars'] if inspect else ['run', '--no-usage-report', '--summary-mode=compact',
                                            '--new-machine-readable-summary=false']
        case_env = env | (overrides or {})
        assert inspect or case_env['PROFILE'] in ('smoke', 'race') and int(case_env['TARGET_VUS']) <= 5
        proc = subprocess.run([k6, *args, '--config', config, *options, str(HERE / 'runner.js')],
                              env=case_env, cwd=cwd, capture_output=True, text=True, timeout=15)
        assert proc.returncode == code, (case, proc.returncode, proc.stdout, proc.stderr)
        if requests is not None:
            assert len(server.seen) == requests, (case, server.seen)
        if code in (0, 99) and not inspect:
            data = json.loads(summary.read_text(encoding='utf-8'))
            assert data['strictPassed'] is verified, (case, data['business'])
            assert data['business']['verified'] == int(verified)
            if reason:
                assert data['groups']['m5_flow_errors_by_reason'][reason] == 1, (case, data['groups'])
            print(f'PASS {case}')
            return data
        if code:
            assert reason and reason in proc.stderr, (case, proc.stdout, proc.stderr)
        print(f'PASS {case}')

    d = k6_case('limited', 99, reason='rate_limited', requests=1)
    assert d['metrics']['m5_http_429']['values']['count'] == 1
    assert d['run']['minIterationSeconds'] == 1 and d['run']['durationMs'] >= 1000, d['run']

    # Exercise the same native pacing option without changing the runner's one-iteration smoke guard.
    pacing = work / 'pacing.js'
    pacing.write_text(f"""
import {{ check }} from 'k6';
import http from 'k6/http';
import {{ options as kit }} from {json.dumps((HERE / 'runner.js').as_uri())};
export const options = {{
  minIterationDuration: kit.minIterationDuration,
  scenarios: {{ paced: {{ executor: 'per-vu-iterations', vus: 1, iterations: 3, maxDuration: '8s' }} }},
  thresholds: {{ checks: ['rate==1'] }},
}};
export default function () {{
  check(http.post(__ENV.BASE_URL + '{ROOT}', '{{}}', {{ redirects: 0 }}), {{ 'synthetic 429': r => r.status === 429 }});
}}
""", encoding='utf-8')
    server.seen, server.limited_arrivals = [], []
    proc = subprocess.run([k6, 'run', '--no-usage-report', '--config', config, str(pacing)],
                          env=env, cwd=cwd, capture_output=True, text=True, timeout=15)
    assert proc.returncode == 0, (proc.stdout, proc.stderr)
    assert server.seen == [('POST', ROOT)] * 3 and len(server.limited_arrivals) == 3, server.seen
    gaps = [b - a for a, b in zip(server.limited_arrivals, server.limited_arrivals[1:])]
    assert min(gaps) >= 0.95, gaps  # Allow 50 ms of variation in loopback request arrival time.
    print(f'PASS repeated 429 spacing: {gaps[0]:.3f}s, {gaps[1]:.3f}s')

    d = k6_case('empty', 99, reason='no_eligible_offers')
    assert d['business']['created201'] == 1 and d['business']['accepted'] == 0
    k6_case('redirect', 99, reason='redirect', requests=1)
    if IMPL == 'G04':
        k6_case('assigned', 0, verified=True, requests=4)
        for case in ('unassigned', 'wrong-winner'):
            d = k6_case(case, 99, reason='persisted_winner_mismatch', requests=4)
            assert d['business']['created201'] == 1 and d['business']['accepted'] == 1
        d = k6_case('race-conflict', 0, verified=True, requests=5, overrides={'PROFILE': 'race'})
        assert d['metrics']['m5_race_conflicts']['values']['count'] == 1
        k6_case('race-expiry', 99, reason='conflict_or_expiry', requests=5, overrides={'PROFILE': 'race'})
    else:
        d = k6_case('offer-only', 99, reason='parent_readback_unavailable', requests=4)
        assert d['business']['created201'] == 1 and d['business']['accepted'] == 1
        fake = write('reviewed-smoke.json', {'schema': 1, 'strictPassed': True, 'run': {
            'impl': IMPL, 'commit': SHA, 'base': base, 'profile': 'smoke', 'targetVUs': 1}})
        for label, proof in [('missing', ''), ('invalid', config), ('matching-shaped', fake)]:
            k6_case(f'preflight-{label}', 107, reason='observes the persisted parent', inspect=True, requests=0,
                    overrides={'PROFILE': 'load', 'TARGET_VUS': '50', 'ALLOW_HIGH_LOAD': f'{base}@50',
                               'PREFLIGHT_SUMMARY': proof})

    unsafe = 'Unsafe effective k6 options'
    for label, opt in [('insecure-tls', '--insecure-skip-tls-verify'), ('redirect-override', '--max-redirects=1'),
                       ('pacing-override', '--min-iteration-duration=0s')]:
        k6_case(label, 108, reason=unsafe, options=[opt], requests=0)
    k6_case('hosts', 108, reason=unsafe, requests=0,
            options=['--config', write('hosts.json', {'hosts': {'127.0.0.1': '127.0.0.2'}})])
    k6_case('tls-aia', 108, reason=unsafe, requests=0, overrides={'K6_TLS_AIA_FETCH': 'true'})
    k6_case('setup-skipped', 108, reason='Local safety setup is required', options=['--no-setup'], requests=0)
    for key, value in [('NO_PROXY', ''), ('HTTP_PROXY', base), ('https_proxy', base), ('ALL_PROXY', base)]:
        k6_case(f'proxy-{key}', 108, reason='clear proxy variables', overrides={key: value}, requests=0)
    for bad in ('', 'http://localhost', 'http://127.1', 'http://2130706433', 'http://[::ffff:127.0.0.1]',
                base + '/', base + '?x', 'http://127.0.0.1:65536', 'https://example.invalid'):
        k6_case(f'invalid-target {bad!r}', 107, reason='BASE_URL', requests=0,
                overrides={'BASE_URL': bad, 'ALLOW_REMOTE': bad})
    k6_case('high-without-opt-in', 107, inspect=True, requests=0,
            reason='ALLOW_HIGH_LOAD' if IMPL == 'G04' else 'observes the persisted parent',
            overrides={'PROFILE': 'load', 'TARGET_VUS': '50', 'ALLOW_HIGH_LOAD': ''})
    k6_case('fixtures-short', 107, reason='Insufficient fixtures', overrides={'TARGET_VUS': '5'}, requests=0)
    k6_case('fixtures-1000', 0, inspect=True, overrides={'FIXTURES_FILE': fixtures(1000)}, requests=0)
    k6_case('ipv6-literal', 0, inspect=True, overrides={'BASE_URL': 'http://[::1]:8000'}, requests=0)
    k6_case('fixtures-1001', 107, reason='exceeds 1000 clients', inspect=True,
            overrides={'FIXTURES_FILE': fixtures(1001)}, requests=0)
    for count in (0, 1001):
        result = subprocess.run([sys.executable, '-B', str(HERE / 'prepare_fixtures.py'), '--output', str(work),
                                 '--count', str(count)], capture_output=True, text=True, timeout=15)
        assert result.returncode == 2 and '1 to 1000' in result.stderr, result.stderr
        print(f'PASS generator count {count}')


if __name__ == '__main__':
    test_fixture_grid()
    binary = shutil.which(os.environ.get('K6_BIN', 'k6'))
    assert binary, 'Set K6_BIN to the official k6 v2.4.0 executable'
    k6 = str(Path(binary).resolve())
    assert re.search(r'\bv2\.4\.0\b', subprocess.check_output([k6, 'version'], text=True)), 'Use k6 v2.4.0'
    with TemporaryDirectory(prefix='m5-k6-contract-') as temp, ThreadingHTTPServer(('127.0.0.1', 0), Stub) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            verify(server, Path(temp), k6)
        finally:
            server.shutdown()
            thread.join()
