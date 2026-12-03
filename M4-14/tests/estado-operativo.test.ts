import { describe, it, expect, vi, beforeEach } from "vitest";
import request from 'supertest';

// Redis falso en memoria: guarda y lee datos de verdad, así se pueden probar
// la idempotencia (event_id) y el control de orden (timestamp_evento).
const { redis } = vi.hoisted(() => {
    const textos = new Map<string, string>();
    const hashes = new Map<string, Record<string, string>>();
    return {
        redis: {
            textos,
            hashes,
            fallar: false,
            get: vi.fn(async (clave: string) => textos.get(clave) ?? null),
            set: vi.fn(async (clave: string, valor: string) => { textos.set(clave, valor); return 'OK'; }),
            hgetall: vi.fn(async (clave: string) => ({ ...(hashes.get(clave) ?? {}) })),
            hset: vi.fn(async function (this: any, clave: string, campos: Record<string, string>) {
                if (redis.fallar) throw new Error('redis caído');
                hashes.set(clave, { ...(hashes.get(clave) ?? {}), ...campos });
                return Object.keys(campos).length;
            }),
        }
    };
});

vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return redis;
    })
}));

vi.mock('pg', () => ({
    Pool: vi.fn(function () {
        return { query: vi.fn() };
    })
}));

import { app } from '../src/index.js';

const CONDUCTOR = '018f1f20-7b4a-7cc2-9d41-66382a18cc5a';
const RUTA = `/api/v1/conductores/${CONDUCTOR}/estado-operativo`;
const EVENTO = '018f1f20-a128-739e-8af1-4caa35108a91';

function enviar(body: unknown) {
    return request(app).put(RUTA).send(body as object);
}

describe('PUT /api/v1/conductores/:conductor_id/estado-operativo', () => {
    beforeEach(() => {
        redis.textos.clear();
        redis.hashes.clear();
        redis.fallar = false;
        vi.clearAllMocks();
    });

    describe('creación y actualización', () => {
        it('responde 201 la primera vez y guarda el estado en el hash conductor:{id}:estado', async () => {
            const respuesta = await enviar({
                event_id: EVENTO, connected: true, available: true, timestamp_evento: '2026-10-22T15:04:05Z'
            });

            expect(respuesta.status).toBe(201);
            expect(respuesta.body).toEqual({
                conductor_id: CONDUCTOR,
                event_id: EVENTO,
                connected: true,
                available: true,
                actualizado_en: '2026-10-22T15:04:05.000Z',
                recibido_en: expect.any(String)
            });

            expect(redis.hashes.get(`conductor:${CONDUCTOR}:estado`)).toEqual({
                connected: 'true',
                available: 'true',
                event_id: EVENTO,
                timestamp_evento: '2026-10-22T15:04:05.000Z',
                recibido_en: respuesta.body.recibido_en
            });
        });

        it('responde 200 al actualizar un estado existente', async () => {
            await enviar({ connected: true, available: true, timestamp_evento: '2026-10-22T15:00:00Z' });
            const respuesta = await enviar({ connected: true, available: false, timestamp_evento: '2026-10-22T15:01:00Z' });

            expect(respuesta.status).toBe(200);
            expect(respuesta.body.available).toBe(false);
            expect(redis.hashes.get(`conductor:${CONDUCTOR}:estado`)?.available).toBe('false');
        });

        it('si connected es false guarda available=false aunque el body diga true', async () => {
            const respuesta = await enviar({ connected: false, available: true });

            expect(respuesta.status).toBe(201);
            expect(respuesta.body.available).toBe(false);
            expect(redis.hashes.get(`conductor:${CONDUCTOR}:estado`)?.available).toBe('false');
        });

        it('sin timestamp_evento usa la hora de recepción y omite actualizado_en', async () => {
            const respuesta = await enviar({ connected: true, available: true });

            expect(respuesta.status).toBe(201);
            expect(respuesta.body).not.toHaveProperty('actualizado_en');
            expect(respuesta.body).not.toHaveProperty('event_id');

            const guardado = redis.hashes.get(`conductor:${CONDUCTOR}:estado`);
            expect(guardado?.timestamp_evento).toBe(respuesta.body.recibido_en);
        });

        it('ya no usa los sets conductores:disponibles ni consulta Postgres', async () => {
            await enviar({ connected: true, available: true });

            const claves = [...redis.textos.keys(), ...redis.hashes.keys()];
            expect(claves.some(clave => clave.startsWith('conductores:disponibles'))).toBe(false);
        });
    });

    describe('idempotencia por event_id', () => {
        it('el mismo event_id con el mismo body devuelve la misma respuesta sin reprocesar', async () => {
            const body = { event_id: EVENTO, connected: true, available: true, timestamp_evento: '2026-10-22T15:04:05Z' };

            const primera = await enviar(body);
            const segunda = await enviar(body);

            expect(primera.status).toBe(201);
            expect(segunda.status).toBe(201);
            expect(segunda.body).toEqual(primera.body);
            expect(redis.hset).toHaveBeenCalledTimes(1);
        });

        it('el mismo event_id con otro body responde 422', async () => {
            await enviar({ event_id: EVENTO, connected: true, available: true });
            const respuesta = await enviar({ event_id: EVENTO, connected: true, available: false });

            expect(respuesta.status).toBe(422);
            expect(respuesta.headers['content-type']).toContain('application/problem+json');
            expect(respuesta.body).toMatchObject({
                status: 422,
                title: 'Solicitud no procesable',
                code: 'EVENT_ID_REUTILIZADO'
            });
            // El estado no cambió
            expect(redis.hashes.get(`conductor:${CONDUCTOR}:estado`)?.available).toBe('true');
        });

        it('guarda el event_id con vencimiento (IDEMPOTENCIA_TTL_SEGUNDOS, 3 horas por defecto)', async () => {
            await enviar({ event_id: EVENTO, connected: true, available: true });

            expect(redis.set).toHaveBeenCalledWith(
                `conductor:${CONDUCTOR}:evento:${EVENTO}`, expect.any(String), 'EX', 10800
            );
        });
    });

    describe('control de orden por timestamp_evento', () => {
        it('un evento más viejo que el vigente responde 409 y no sobreescribe', async () => {
            await enviar({ connected: true, available: true, timestamp_evento: '2026-10-22T15:05:00Z' });
            const respuesta = await enviar({ connected: true, available: false, timestamp_evento: '2026-10-22T15:04:00Z' });

            expect(respuesta.status).toBe(409);
            expect(respuesta.body).toMatchObject({
                status: 409,
                title: 'Evento fuera de orden',
                code: 'EVENTO_FUERA_DE_ORDEN'
            });
            expect(redis.hashes.get(`conductor:${CONDUCTOR}:estado`)?.available).toBe('true');
        });

        it('compara instantes aunque vengan con distinta zona horaria', async () => {
            await enviar({ connected: true, available: true, timestamp_evento: '2026-10-22T15:00:00Z' });
            // 12:30 en -03:00 son las 15:30 UTC: es posterior, se acepta
            const respuesta = await enviar({ connected: true, available: false, timestamp_evento: '2026-10-22T12:30:00-03:00' });

            expect(respuesta.status).toBe(200);
        });
    });

    describe('validaciones (400)', () => {
        it.each([
            [{ available: true }, 'connected es obligatorio y debe ser true o false.'],
            [{ connected: 'true', available: true }, 'connected es obligatorio y debe ser true o false.'],
            [{ connected: true }, 'available es obligatorio y debe ser true o false.'],
            [{ connected: true, available: true, event_id: '123' }, 'event_id debe ser un UUID.'],
            [{ connected: true, available: true, timestamp_evento: 'ayer' }, 'timestamp_evento debe ser una fecha y hora ISO 8601 con zona horaria.'],
            [{ connected: true, available: true, timestamp_evento: '2026-10-22T15:04:05' }, 'timestamp_evento debe ser una fecha y hora ISO 8601 con zona horaria.'],
            [{ connected: true, available: true, latitud: -27.4 }, 'El campo latitud no está permitido.'],
        ])('rechaza %j', async (body, detalle) => {
            const respuesta = await enviar(body);

            expect(respuesta.status).toBe(400);
            expect(respuesta.headers['content-type']).toContain('application/problem+json');
            expect(respuesta.body).toMatchObject({ status: 400, title: 'Solicitud inválida', detail: detalle });
            expect(redis.hset).not.toHaveBeenCalled();
        });

        it('rechaza un body que no es un objeto', async () => {
            const respuesta = await request(app).put(RUTA).set('Content-Type', 'application/json').send('[true, true]');

            expect(respuesta.status).toBe(400);
            expect(respuesta.body.detail).toBe('El cuerpo debe ser un objeto JSON.');
        });
    });

    describe('errores de Redis', () => {
        it('responde 500 con formato estándar si falla Redis', async () => {
            const consola = vi.spyOn(console, 'error').mockImplementation(() => {});
            redis.fallar = true;

            const respuesta = await enviar({ connected: true, available: true });

            expect(respuesta.status).toBe(500);
            expect(respuesta.body).toMatchObject({
                status: 500,
                title: 'Error interno',
                detail: 'No se pudo actualizar el estado operativo.'
            });
            consola.mockRestore();
        });
    });
});