// Prueba de carga de G14 (M4): ubicacion -> estado operativo -> cercanos -> reserva -> estimacion.
// G14 no pide token. Base: e2e/flujo.py del repo de G14.
// Variables (con -e):
//   VUS=50|100|500|1000   usuarios simultaneos (default 50)
//   DURACION=1m            tiempo sostenido al maximo (default 1m)
//   API=http://localhost:3000
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { uuidv4 } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

const API = __ENV.API || 'http://localhost:3000';
const VUS = parseInt(__ENV.VUS || '50');
const DURACION = __ENV.DURACION || '1m';

export const options = {
  scenarios: {
    carga: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: VUS }, // subida
        { duration: DURACION, target: VUS }, // sostenido
        { duration: '15s', target: 0 }, // bajada
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1000'],
    // Uno por paso, para ver en el resumen cuanto tarda cada uno
    ...Object.fromEntries(['ubicacion', 'estado-operativo', 'cercanos', 'reserva', 'estimacion']
      .map((paso) => [`http_req_duration{name:${paso}}`, ['p(95)<1000']])),
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const JSON_H = { 'Content-Type': 'application/json' };
const p = (nombre) => ({ headers: JSON_H, tags: { name: nombre } });

// Puntos alrededor de Resistencia
const lat = () => -27.451 + (Math.random() - 0.5) * 0.04;
const lon = () => -58.986 + (Math.random() - 0.5) * 0.04;

export default function () {
  const conductor = uuidv4();
  const ahora = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const [oLat, oLon] = [lat(), lon()];

  group('1 ubicacion', () => {
    const r = http.put(`${API}/api/v1/conductores/${conductor}/ubicacion`,
      JSON.stringify({ latitud: oLat, longitud: oLon, timestamp_ubicacion: ahora }), p('ubicacion'));
    check(r, { 'ubicacion 200': (x) => x.status === 200 });
  });

  group('2 estado operativo', () => {
    const r = http.put(`${API}/api/v1/conductores/${conductor}/estado-operativo`,
      JSON.stringify({ event_id: uuidv4(), connected: true, available: true }), p('estado-operativo'));
    check(r, { 'estado 200/201': (x) => x.status === 200 || x.status === 201 });
  });

  group('3 cercanos', () => {
    const r = http.get(
      `${API}/api/v1/conductores/cercanos?origen_latitud=${oLat}&origen_longitud=${oLon}&tipo_vehiculo=AUTO&radio_km=5`,
      p('cercanos'));
    check(r, { 'cercanos 200': (x) => x.status === 200 });
  });

  group('4 reserva', () => {
    const r = http.post(`${API}/api/v1/conductores/${conductor}/reserva`,
      JSON.stringify({ solicitud_id: uuidv4(), estado_temporal: 'RESERVADO' }), p('reserva'));
    check(r, { 'reserva 200': (x) => x.status === 200 });
  });

  group('5 estimacion', () => {
    const r = http.get(
      `${API}/api/v1/rutas/estimacion?origen_latitud=${oLat}&origen_longitud=${oLon}&destino_latitud=${lat()}&destino_longitud=${lon()}`,
      p('estimacion'));
    check(r, { 'estimacion 200': (x) => x.status === 200 });
  });

  sleep(1); // un usuario real no dispara todo de corrido
}
