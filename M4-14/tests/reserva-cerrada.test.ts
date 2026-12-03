import { describe, it, expect, vi, beforeEach } from "vitest";
import request from 'supertest';

// La lógica de reserva corre dentro de un script Lua en Redis (redisClient.eval).
// Estos tests simulan lo que devuelve el script y verifican que la API:
//  - le pase la clave reserva_cerrada:{conductor_id}:{solicitud_id},
//  - traduzca SOLICITUD_YA_CERRADA a 409 y RESERVA_NO_ENCONTRADA a 404.
// El comportamiento del script se verificó contra un Redis real (ver el PR).
const { redis } = vi.hoisted(() => ({
    redis: { eval: vi.fn() }
}));

vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return redis;
    })
}));

import { app } from '../src/index.js';

const CONDUCTOR = '018f1f20-7b4a-7cc2-9d41-66382a18cc5a';
const SOLICITUD = '018f1f20-a128-739e-8af1-4caa35108a91';
const RUTA = `/api/v1/conductores/${CONDUCTOR}/reserva`;

function pedir(estado_temporal: 'RESERVADO' | 'LIBERADO', clave = 'clave-1') {
    return request(app)
        .post(RUTA)
        .set('Idempotency-Key', clave)
        .send({ solicitud_id: SOLICITUD, estado_temporal });
}

function respuestaOk(estado_temporal: string) {
    return ['200', 'OK', JSON.stringify({
        conductor_id: CONDUCTOR, solicitud_id: SOLICITUD, estado_temporal,
        actualizado_en: '2026-12-01T00:00:00.000Z', expira_en: '2026-12-01T00:10:00.000Z', idempotente: false
    })];
}

describe('POST reserva — reserva cerrada', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('le pasa al script la clave reserva_cerrada:{conductor_id}:{solicitud_id} como tercera clave', async () => {
        redis.eval.mockResolvedValue(respuestaOk('LIBERADO'));

        await pedir('LIBERADO');

        // Argumentos de eval: [script, cantidad de claves, clave 1, clave 2, clave 3, ...]
        const [, cantidadClaves, ...resto] = redis.eval.mock.calls[0];
        expect(cantidadClaves).toBe(4);
        expect(resto[2]).toBe(`reserva_cerrada:${CONDUCTOR}:${SOLICITUD}`);
    });

    it('el script marca la reserva como cerrada al liberar y la revisa al reservar', async () => {
        redis.eval.mockResolvedValue(respuestaOk('LIBERADO'));

        await pedir('LIBERADO');

        const script: string = redis.eval.mock.calls[0][0];
        expect(script).toContain('redis.call("SET", KEYS[3], "1", "EX", tonumber(ARGV[8]))');
        expect(script).toContain('return {"409", "SOLICITUD_YA_CERRADA", ""}');
        expect(script).toContain('return {"404", "RESERVA_NO_ENCONTRADA", ""}');
    });

    it('reservar de nuevo una combinación ya cerrada responde 409 SOLICITUD_YA_CERRADA', async () => {
        redis.eval.mockResolvedValue(['409', 'SOLICITUD_YA_CERRADA', '']);

        const respuesta = await pedir('RESERVADO');

        expect(respuesta.status).toBe(409);
        expect(respuesta.headers['content-type']).toContain('application/problem+json');
        expect(respuesta.body).toMatchObject({
            status: 409,
            title: 'Solicitud ya cerrada',
            code: 'SOLICITUD_YA_CERRADA'
        });
    });

    it('liberar sin reserva activa ni cerrada responde 404 RESERVA_NO_ENCONTRADA', async () => {
        redis.eval.mockResolvedValue(['404', 'RESERVA_NO_ENCONTRADA', '']);

        const respuesta = await pedir('LIBERADO');

        expect(respuesta.status).toBe(404);
        expect(respuesta.headers['content-type']).toContain('application/problem+json');
        expect(respuesta.body).toMatchObject({
            status: 404,
            title: 'Reserva no encontrada',
            code: 'RESERVA_NO_ENCONTRADA'
        });
    });

    it('liberar una reserva ya cerrada responde 200 LIBERADO', async () => {
        redis.eval.mockResolvedValue(respuestaOk('LIBERADO'));

        const respuesta = await pedir('LIBERADO');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.estado_temporal).toBe('LIBERADO');
    });
});