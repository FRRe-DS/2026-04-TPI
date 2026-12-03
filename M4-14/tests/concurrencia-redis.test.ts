import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import type { Express } from 'express';
import type { Server } from 'node:http';
import request from 'supertest';
import { Redis } from 'ioredis';

// Esta suite se ejecuta solo cuando REDIS_TEST_URL apunta a un Redis real de pruebas.
// Usa la base lógica /1 de Redis para aislar su FLUSHDB respecto de integracion-redis.test.ts (DB 0)
// y permitir que npm run test:redis corra ambos archivos en paralelo sin interferencias.
const REDIS_TEST_URL = process.env.REDIS_TEST_URL?.trim();
const tieneRedisReal = Boolean(REDIS_TEST_URL);

function urlRedisEnDb(baseUrl: string, db: number): string {
    const url = new URL(baseUrl);
    url.pathname = `/${db}`;
    return url.toString();
}

function uuidPrueba(prefijo: string, indice: number): string {
    return `${prefijo}-0000-4000-8000-${String(indice).padStart(12, '0')}`;
}

const CONDUCTOR_BASE = uuidPrueba('10000000', 1);
const SOLICITUD_BASE = uuidPrueba('20000000', 1);
const SOLICITUD_ALT = uuidPrueba('20000000', 2);

const ORIGEN_PLAZA = { lat: -27.4511, lon: -58.9867 };
const PUNTO_CERCA = { lat: -27.4514, lon: -58.9790 };

describe.runIf(tieneRedisReal)('Concurrencia real contra Redis (Race Conditions — RNF-08)', () => {
    let app: Express;
    let server: Server;
    let redisInspeccion: Redis;
    const fetchM3 = vi.fn();

    function mockearM3Habilitado() {
        fetchM3.mockImplementation(async (url: string) => {
            const id = decodeURIComponent(url.split('/').pop() as string);
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    id,
                    habilitacion: 'APROBADA',
                    id_vehiculo_activo: `veh-${id}`,
                    vehiculos: [{ id: `veh-${id}`, tipo: 'AUTO', habilitacion: 'APROBADA' }]
                })
            };
        });
    }

    beforeAll(async () => {
        const redisDbConcurrencia = urlRedisEnDb(REDIS_TEST_URL as string, 1);

        // TTLs holgados para que ninguna reserva venza en medio de una carrera
        process.env.REDIS_URL = redisDbConcurrencia;
        process.env.UBICACION_TTL_SEGUNDOS = '60';
        process.env.HOLD_DURACION_SEGUNDOS = '60';
        process.env.IDEMPOTENCIA_TTL_SEGUNDOS = '300';
        process.env.M3_BASE_URL = 'http://m3.test';
        delete process.env.JWT_SECRETO;
        delete process.env.JWT_JWKS_URL;
        delete process.env.ORS_API_KEY;

        redisInspeccion = new Redis(redisDbConcurrencia);
        expect(await redisInspeccion.ping()).toBe('PONG');

        const modulo = await import('../src/index.js');
        app = modulo.app;

        // Un único servidor HTTP en puerto efímero para que Promise.all compita sobre la misma instancia
        server = await new Promise<Server>(resolve => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s));
        });
    });

    beforeEach(async () => {
        await redisInspeccion.flushdb();
        vi.resetAllMocks();
        mockearM3Habilitado();
        vi.stubGlobal('fetch', fetchM3);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    afterAll(async () => {
        if (server) {
            await new Promise<void>(resolve => server.close(() => resolve()));
        }
        if (redisInspeccion) {
            await redisInspeccion.flushdb();
            await redisInspeccion.quit();
        }
    });

    it('RNF-08: 20 solicitudes distintas simultáneas por el mismo conductor producen exactamente 1 creada (201) y 19 conflictos (409)', async () => {
        const totalCompetidores = 20;
        const solicitudes = Array.from({ length: totalCompetidores }, (_, i) => uuidPrueba('30000000', i + 1));

        const respuestas = await Promise.all(
            solicitudes.map((solicitudId, i) =>
                request(server)
                    .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
                    .set('Idempotency-Key', `race-comp-${i + 1}`)
                    .send({ estado_temporal: 'RESERVADO', solicitud_id: solicitudId })
            )
        );

        const ganadoras = respuestas.filter(r => r.status === 201);
        const conflictos = respuestas.filter(r => r.status === 409);
        const erroresInternos = respuestas.filter(r => r.status >= 500);

        expect(erroresInternos).toHaveLength(0);
        expect(ganadoras).toHaveLength(1);
        expect(conflictos).toHaveLength(totalCompetidores - 1);

        const ganadora = ganadoras[0];
        expect(ganadora.body.estado_temporal).toBe('RESERVADO');
        expect(ganadora.body.idempotente).toBe(false);
        expect(conflictos.every(r => r.body.code === 'CONDUCTOR_RESERVADO')).toBe(true);

        // El estado real en Redis corresponde únicamente a la solicitud ganadora
        const titularEnRedis = await redisInspeccion.hget(`conductor:${CONDUCTOR_BASE}:reserva`, 'solicitud_id');
        expect(titularEnRedis).toBe(ganadora.body.solicitud_id);

        // Solo el ganador dejó marca de ciclo; ningún perdedor debe haber creado reserva_ciclo
        const ciclos = await Promise.all(
            solicitudes.map(sol => redisInspeccion.exists(`reserva_ciclo:${CONDUCTOR_BASE}:${sol}`))
        );
        expect(ciclos.filter(v => v === 1)).toHaveLength(1);
        expect(await redisInspeccion.exists(`reserva_ciclo:${CONDUCTOR_BASE}:${titularEnRedis}`)).toBe(1);
    });

    it('15 reintentos simultáneos con la misma Idempotency-Key y mismo body responden 201 (1 original + 14 replays idempotentes)', async () => {
        const total = 15;

        const respuestas = await Promise.all(
            Array.from({ length: total }, () =>
                request(server)
                    .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
                    .set('Idempotency-Key', 'race-misma-clave')
                    .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_BASE })
            )
        );

        expect(respuestas.every(r => r.status === 201)).toBe(true);

        const originales = respuestas.filter(r => r.body.idempotente === false);
        const replays = respuestas.filter(r => r.body.idempotente === true);
        expect(originales).toHaveLength(1);
        expect(replays).toHaveLength(total - 1);

        // Todas comparten exactamente el mismo actualizado_en y expira_en de la primera ejecución
        const { actualizado_en, expira_en } = originales[0].body;
        expect(respuestas.every(r => r.body.actualizado_en === actualizado_en)).toBe(true);
        expect(respuestas.every(r => r.body.expira_en === expira_en)).toBe(true);

        expect(await redisInspeccion.hget(`conductor:${CONDUCTOR_BASE}:reserva`, 'solicitud_id')).toBe(SOLICITUD_BASE);
    });

    it('10 peticiones simultáneas con la misma solicitud_id y distintas Idempotency-Key devuelven 1 creada (201) y 9 idempotentes (200)', async () => {
        const total = 10;

        const respuestas = await Promise.all(
            Array.from({ length: total }, (_, i) =>
                request(server)
                    .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
                    .set('Idempotency-Key', `race-distinta-clave-${i + 1}`)
                    .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_BASE })
            )
        );

        const creadas = respuestas.filter(r => r.status === 201);
        const yaReservadas = respuestas.filter(r => r.status === 200);

        expect(creadas).toHaveLength(1);
        expect(yaReservadas).toHaveLength(total - 1);
        expect(creadas[0].body.idempotente).toBe(false);
        expect(yaReservadas.every(r => r.body.idempotente === true)).toBe(true);

        const { actualizado_en, expira_en } = creadas[0].body;
        expect(respuestas.every(r => r.body.actualizado_en === actualizado_en)).toBe(true);
        expect(respuestas.every(r => r.body.expira_en === expira_en)).toBe(true);
    });

    it('carrera con la misma Idempotency-Key y payloads distintos: el payload ganador devuelve 201 y el contrario 422', async () => {
        const lote = [
            ...Array.from({ length: 5 }, () => SOLICITUD_BASE),
            ...Array.from({ length: 5 }, () => SOLICITUD_ALT)
        ];

        const respuestas = await Promise.all(
            lote.map(solicitudId =>
                request(server)
                    .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
                    .set('Idempotency-Key', 'race-clave-colision')
                    .send({ estado_temporal: 'RESERVADO', solicitud_id: solicitudId })
            )
        );

        const exitosas = respuestas.filter(r => r.status === 201);
        const rechazadas = respuestas.filter(r => r.status === 422);

        expect(exitosas).toHaveLength(5);
        expect(rechazadas).toHaveLength(5);
        expect(rechazadas.every(r => r.body.code === 'IDEMPOTENCY_PAYLOAD_MISMATCH')).toBe(true);

        const solicitudGanadora = exitosas[0].body.solicitud_id;
        expect([SOLICITUD_BASE, SOLICITUD_ALT]).toContain(solicitudGanadora);
        expect(exitosas.every(r => r.body.solicitud_id === solicitudGanadora)).toBe(true);
        expect(await redisInspeccion.hget(`conductor:${CONDUCTOR_BASE}:reserva`, 'solicitud_id')).toBe(solicitudGanadora);
    });

    it('15 liberaciones simultáneas del mismo titular devuelven 200 (1 RELEASED + 14 ALREADY_CLOSED) y cierran la reserva', async () => {
        const creada = await request(server)
            .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
            .set('Idempotency-Key', 'race-lib-init')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_BASE });
        expect(creada.status).toBe(201);

        const total = 15;
        const respuestas = await Promise.all(
            Array.from({ length: total }, (_, i) =>
                request(server)
                    .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
                    .set('Idempotency-Key', `race-lib-${i + 1}`)
                    .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_BASE })
            )
        );

        expect(respuestas.every(r => r.status === 200)).toBe(true);
        expect(respuestas.every(r => r.body.estado_temporal === 'LIBERADO')).toBe(true);
        expect(respuestas.every(r => r.body.expira_en === undefined)).toBe(true);
        expect(respuestas.filter(r => r.body.idempotente === false)).toHaveLength(1);
        expect(respuestas.filter(r => r.body.idempotente === true)).toHaveLength(total - 1);

        expect(await redisInspeccion.exists(`conductor:${CONDUCTOR_BASE}:reserva`)).toBe(0);
        expect(await redisInspeccion.exists(`reserva_cerrada:${CONDUCTOR_BASE}:${SOLICITUD_BASE}`)).toBe(1);
    });

    it('carrera mixta (LIBERADO del titular + reintentos del titular + 10 nuevas solicitudes) preserva todas las invariantes', async () => {
        const creada = await request(server)
            .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
            .set('Idempotency-Key', 'race-mixta-init')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_BASE });
        expect(creada.status).toBe(201);

        const nuevasSolicitudes = Array.from({ length: 10 }, (_, i) => uuidPrueba('40000000', i + 1));

        const [resLiberacion, resReintentosTitular, resNuevas] = await Promise.all([
            request(server)
                .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
                .set('Idempotency-Key', 'race-mixta-lib')
                .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_BASE }),
            Promise.all(
                Array.from({ length: 3 }, (_, i) =>
                    request(server)
                        .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
                        .set('Idempotency-Key', `race-mixta-dup-${i + 1}`)
                        .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_BASE })
                )
            ),
            Promise.all(
                nuevasSolicitudes.map((solId, i) =>
                    request(server)
                        .post(`/api/v1/conductores/${CONDUCTOR_BASE}/reserva`)
                        .set('Idempotency-Key', `race-mixta-nueva-${i + 1}`)
                        .send({ estado_temporal: 'RESERVADO', solicitud_id: solId })
                )
            )
        ]);

        // 1. La liberación del titular siempre tiene éxito (200) y marca reserva_cerrada
        expect(resLiberacion.status).toBe(200);
        expect(await redisInspeccion.exists(`reserva_cerrada:${CONDUCTOR_BASE}:${SOLICITUD_BASE}`)).toBe(1);

        // 2. Reintentos del titular: 200 si llegaron antes de liberar o 409 SOLICITUD_YA_CERRADA si llegaron después (nunca 201)
        for (const r of resReintentosTitular) {
            expect([200, 409]).toContain(r.status);
            if (r.status === 409) {
                expect(r.body.code).toBe('SOLICITUD_YA_CERRADA');
            }
        }

        // 3. Entre las 10 nuevas solicitudes: a lo sumo 1 logra reservar (201) y el resto recibe 409 CONDUCTOR_RESERVADO
        const nuevasGanadoras = resNuevas.filter(r => r.status === 201);
        const nuevasConflictos = resNuevas.filter(r => r.status === 409);
        expect(nuevasGanadoras.length).toBeLessThanOrEqual(1);
        expect(nuevasGanadoras.length + nuevasConflictos.length).toBe(nuevasSolicitudes.length);
        expect(nuevasConflictos.every(r => r.body.code === 'CONDUCTOR_RESERVADO')).toBe(true);

        // 4. Consistencia exacta en Redis según si alguna nueva solicitud ganó después de liberar
        const titularFinal = await redisInspeccion.hget(`conductor:${CONDUCTOR_BASE}:reserva`, 'solicitud_id');
        if (nuevasGanadoras.length === 1) {
            expect(titularFinal).toBe(nuevasGanadoras[0].body.solicitud_id);
        } else {
            expect(titularFinal).toBeNull();
        }
    });

    it('aislamiento multi-conductor: 5 conductores x 5 competidores (25 peticiones paralelas) asignan 1 ganador por conductor y los ocultan en /cercanos', async () => {
        const conductores = Array.from({ length: 5 }, (_, i) => uuidPrueba('50000000', i + 1));

        // Registrar ubicación vigente y estado disponible para los 5 conductores
        for (const cid of conductores) {
            await request(server).put(`/api/v1/conductores/${cid}/estado-operativo`).send({
                connected: true,
                available: true
            });
            await request(server).put(`/api/v1/conductores/${cid}/ubicacion`).send({
                latitud: PUNTO_CERCA.lat,
                longitud: PUNTO_CERCA.lon,
                timestamp_ubicacion: '2026-12-02T10:00:00Z'
            });
        }

        // Disparar 25 reservas en paralelo (5 solicitudes distintas compitiendo por cada uno de los 5 conductores)
        const tareas = conductores.flatMap((cid, cIdx) =>
            Array.from({ length: 5 }, (_, sIdx) => {
                const solicitudId = uuidPrueba('60000000', cIdx * 10 + sIdx + 1);
                return request(server)
                    .post(`/api/v1/conductores/${cid}/reserva`)
                    .set('Idempotency-Key', `race-multi-${cIdx}-${sIdx}`)
                    .send({ estado_temporal: 'RESERVADO', solicitud_id: solicitudId })
                    .then(res => ({ cid, solicitudId, res }));
            })
        );

        const resultados = await Promise.all(tareas);

        expect(resultados.filter(r => r.res.status === 201)).toHaveLength(5);
        expect(resultados.filter(r => r.res.status === 409)).toHaveLength(20);

        // Cada conductor debe tener exactamente 1 ganador y ese ganador debe estar en Redis
        for (const cid of conductores) {
            const delConductor = resultados.filter(r => r.cid === cid);
            const ganadores = delConductor.filter(r => r.res.status === 201);
            expect(ganadores).toHaveLength(1);
            expect(await redisInspeccion.hget(`conductor:${cid}:reserva`, 'solicitud_id')).toBe(ganadores[0].solicitudId);
        }

        // Tras bloquear los 5 conductores, GET /cercanos no debe exponer a ninguno
        const cercanos = await request(server).get('/api/v1/conductores/cercanos').query({
            origen_latitud: String(ORIGEN_PLAZA.lat),
            origen_longitud: String(ORIGEN_PLAZA.lon),
            tipo_vehiculo: 'AUTO'
        });
        expect(cercanos.status).toBe(200);
        expect(cercanos.body.conductores).toEqual([]);
    });
});