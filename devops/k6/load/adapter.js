import { campo, lista, pedidoRespuestaOferta } from '../lib/api.js';

export const impl = 'G04';
export const raceLoser = 409; // Existing E2E contract; expiry (410) is not a race loss.
export const supportsParentReadback = true;
export const preflightRequired = false;
export const needsServiceToken = true;

const root = '/api/v1/solicitudes';
export function create(build, fixture, payload, key) {
  return build('POST', root, root, [201], fixture.token, payload, key);
}
export function offers(build, id, service) {
  return build('GET', `${root}/${id}/ofertas`, `${root}/{id}/ofertas`, [200], service);
}
export function accept(build, offer, fixture, service, key, racing) {
  const { method, body } = pedidoRespuestaOferta({
    ofertaId: offer.oferta_id, conductorId: offer.conductor_id, decision: 'ACCEPTED', token: service,
  }, [200]);
  const name = '/api/v1/offers/{id}/driver-response';
  return build(method, name.replace('{id}', offer.oferta_id), name,
    racing ? [200, raceLoser] : [200], service, JSON.parse(body), key);
}
export function accepted(res) {
  const trip = campo(res, 'tripId');
  return campo(res, 'status') === 'ACCEPTED' && typeof trip === 'string' && trip.trim() !== '';
}
export function readback(build, id, fixture) {
  return build('GET', `${root}/${id}`, `${root}/{id}`, [200], fixture.token);
}
export function observed(res, id, fixture) {
  if (campo(res, 'solicitud_id') !== id || campo(res, 'cliente_id') !== fixture.clientId) return {};
  return { state: String(campo(res, 'estado')).toLowerCase(), driver: campo(res, 'conductorId'), parent: true };
}
export const list = lista;
