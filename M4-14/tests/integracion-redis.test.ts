import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';
import { Redis } from 'ioredis';

// Esta suite se ejecuta solo cuando REDIS_TEST_URL apunta a un Redis real de pruebas
// (por ejemplo: redis://127.0.0.1:6380). Sin esa variable, todo el bloque se omite
// y src/index.ts no se importa, evitando abrir sockets TCP en CI o en npm run test:unit.
const REDIS_TEST_URL = process.env.REDIS_TEST_URL?.trim();
const tieneRedisReal = Boolean(REDIS_TEST_URL);

const CONDUCTOR_1 = '018f1f20-7b4a-7cc2-9d41-66382a18cc5a';
const CONDUCTOR_2 = '018f1f20-7b4a-7cc2-9d41-66382a18cc5b';
const SOLICITUD_1 = '018f1f20-a128-739e-8af1-4caa35108a91';
const SOLICITUD_2 = '018f1f20-a128-739e-8af1-4caa35108a92';
const EVENT_ID_1 = '018f1f20-c330-7a11-8c01-9f32018d2201';
const EVENT_ID_2 = '018f1f20-c330-7a11-8c01-9f32018d2202';

// Coordenadas reales en Resistencia: Plaza 25 de Mayo y dos puntos a ~0.76 km y ~6.25 km
const ORIGEN_PLAZA = { lat: -27.4511, lon: -58.9867 };
const PUNTO_CERCA = { lat: -27.4514, lon: -58.9790 };   // ~0.76 km (entra en radio 5 km)
const PUNTO_RADIO_65 = { lat: -27.4511, lon: -59.0500 }; // ~6.25 km (entra al ampliar a 6.5 km)

const esperar = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe.runIf(tieneRedisReal)('Integración contra Redis real (Script Lua, GEOSEARCH y TTLs)', () => {
    let app: Express;
    let redisInspeccion: Redis;
    const fetchM3 = vi.fn();

    function mockearM3Habilitado(tipo = 'AUTO') {
        fetchM3.mockImplementation(async (url: string) => {
            const id = decodeURIComponent(url.split('/').pop() as string);
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    id,
                    habilitacion: 'APROBADA',
                    id_vehiculo_activo: `veh-${id}`,
                    vehiculos: [{ id: `veh-${id}`, tipo, habilitacion: 'APROBADA' }]
                })
            };
        });
    }

    beforeAll(async () => {
        // Configurar entorno con TTLs cortos antes de importar src/index.ts (que los lee al cargarse)
        process.env.REDIS_URL = REDIS_TEST_URL;
        process.env.UBICACION_TTL_SEGUNDOS = '2';
        process.env.HOLD_DURACION_SEGUNDOS = '2';
        process.env.IDEMPOTENCIA_TTL_SEGUNDOS = '30';
        process.env.M3_BASE_URL = 'http://m3.test';
        delete process.env.JWT_SECRETO;
        delete process.env.JWT_JWKS_URL;
        delete process.env.ORS_API_KEY;

        redisInspeccion = new Redis(REDIS_TEST_URL as string);
        expect(await redisInspeccion.ping()).toBe('PONG');

        const modulo = await import('../src/index.js');
        app = modulo.app;
    });

    beforeEach(async () => {
        // Limpiar el Redis aislado de pruebas antes de cada caso
        await redisInspeccion.flushdb();
        vi.resetAllMocks();
        mockearM3Habilitado('AUTO');
        vi.stubGlobal('fetch', fetchM3);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    afterAll(async () => {
        if (redisInspeccion) {
            await redisInspeccion.flushdb();
            await redisInspeccion.quit();
        }
    });

    
    // 1. Salud contra Redis real

    it('GET /health/ready valida la conexión real con Redis y responde 200 READY', async () => {
        const res = await request(app).get('/health/ready');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'READY' });
    });

    
    // 2. Ubicación, GEOSEARCH progresivo y vencimiento real de TTL + ZREM

    it('PUT /ubicacion persiste atómicamente hash con TTL real, índice GEO y controla timestamps', async () => {
        const ruta = `/api/v1/conductores/${CONDUCTOR_1}/ubicacion`;
        const claveUbicacion = `conductor:${CONDUCTOR_1}:ubicacion`;

        // 1. Creación (201)
        const res201 = await request(app).put(ruta).send({
            latitud: PUNTO_CERCA.lat,
            longitud: PUNTO_CERCA.lon,
            timestamp_ubicacion: '2026-12-02T10:00:00Z'
        });
        expect(res201.status).toBe(201);

        const hashGuardado = await redisInspeccion.hgetall(claveUbicacion);
        expect(hashGuardado).toMatchObject({
            latitud: String(PUNTO_CERCA.lat),
            longitud: String(PUNTO_CERCA.lon),
            timestamp_ubicacion: '2026-12-02T10:00:00.000Z'
        });

        const ttl = await redisInspeccion.ttl(claveUbicacion);
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(2);

        const posGeo = await redisInspeccion.geopos('conductores_geo', CONDUCTOR_1);
        expect(posGeo[0]).not.toBeNull();
        expect(Number(posGeo[0]?.[0])).toBeCloseTo(PUNTO_CERCA.lon, 3);
        expect(Number(posGeo[0]?.[1])).toBeCloseTo(PUNTO_CERCA.lat, 3);

        // 2. Paquete más antiguo -> 409 UBICACION_ATRASADA
        const resAtrasada = await request(app).put(ruta).send({
            latitud: -27.4520,
            longitud: -58.9800,
            timestamp_ubicacion: '2026-12-02T09:59:59Z'
        });
        expect(resAtrasada.status).toBe(409);
        expect(resAtrasada.body.code).toBe('UBICACION_ATRASADA');

        // 3. Mismo timestamp con coordenadas distintas -> 409 UBICACION_CONFLICTO
        const resConflicto = await request(app).put(ruta).send({
            latitud: -27.4520,
            longitud: -58.9800,
            timestamp_ubicacion: '2026-12-02T10:00:00Z'
        });
        expect(resConflicto.status).toBe(409);
        expect(resConflicto.body.code).toBe('UBICACION_CONFLICTO');

        // 4. Actualización más reciente -> 200 y reemplaza el hash
        const res200 = await request(app).put(ruta).send({
            latitud: -27.4500,
            longitud: -58.9810,
            timestamp_ubicacion: '2026-12-02T10:00:05Z'
        });
        expect(res200.status).toBe(200);

        const hashActualizado = await redisInspeccion.hgetall(claveUbicacion);
        expect(hashActualizado.latitud).toBe('-27.45');
        expect(hashActualizado.timestamp_ubicacion).toBe('2026-12-02T10:00:05.000Z');
    });

    it('GET /cercanos usa GEOSEARCH real en Redis y amplía automáticamente el radio de 5 km a 6.5 km', async () => {
        await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/estado-operativo`).send({
            connected: true,
            available: true
        });
        await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/ubicacion`).send({
            latitud: PUNTO_RADIO_65.lat,
            longitud: PUNTO_RADIO_65.lon,
            timestamp_ubicacion: '2026-12-02T10:00:00Z'
        });

        const res = await request(app).get('/api/v1/conductores/cercanos').query({
            origen_latitud: String(ORIGEN_PLAZA.lat),
            origen_longitud: String(ORIGEN_PLAZA.lon),
            tipo_vehiculo: 'AUTO'
        });

        expect(res.status).toBe(200);
        expect(res.body.radio_aplicado_km).toBe(6.5);
        expect(res.body.conductores).toHaveLength(1);
        expect(res.body.conductores[0].conductor_id).toBe(CONDUCTOR_1);
        expect(res.body.conductores[0].distancia_origen_km).toBeGreaterThan(5);
        expect(res.body.conductores[0].distancia_origen_km).toBeLessThanOrEqual(6.5);
    });

    it('al vencer el TTL real de ubicación (2 s), /cercanos excluye al conductor y limpia conductores_geo con ZREM', async () => {
        await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/estado-operativo`).send({
            connected: true,
            available: true
        });
        await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/ubicacion`).send({
            latitud: PUNTO_CERCA.lat,
            longitud: PUNTO_CERCA.lon,
            timestamp_ubicacion: '2026-12-02T10:00:00Z'
        });

        // Antes del vencimiento aparece dentro de 5 km
        const antes = await request(app).get('/api/v1/conductores/cercanos').query({
            origen_latitud: String(ORIGEN_PLAZA.lat),
            origen_longitud: String(ORIGEN_PLAZA.lon),
            tipo_vehiculo: 'AUTO'
        });
        expect(antes.status).toBe(200);
        expect(antes.body.conductores).toHaveLength(1);
        expect(antes.body.radio_aplicado_km).toBe(5);

        // Esperar vencimiento real del TTL (2 s) en Redis
        await esperar(2300);

        expect(await redisInspeccion.exists(`conductor:${CONDUCTOR_1}:ubicacion`)).toBe(0);
        // Sigue en conductores_geo hasta que /cercanos ejecute la limpieza perezosa
        expect(await redisInspeccion.zscore('conductores_geo', CONDUCTOR_1)).not.toBeNull();

        const despues = await request(app).get('/api/v1/conductores/cercanos').query({
            origen_latitud: String(ORIGEN_PLAZA.lat),
            origen_longitud: String(ORIGEN_PLAZA.lon),
            tipo_vehiculo: 'AUTO'
        });
        expect(despues.status).toBe(200);
        expect(despues.body.conductores).toEqual([]);
        expect(despues.body.radio_aplicado_km).toBe(9.5);

        // Limpieza perezosa ejecutada: eliminado de conductores_geo
        expect(await redisInspeccion.zscore('conductores_geo', CONDUCTOR_1)).toBeNull();

        // Al volver a informar ubicación tras el vencimiento, se crea nuevamente con 201
        const recreada = await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/ubicacion`).send({
            latitud: PUNTO_CERCA.lat,
            longitud: PUNTO_CERCA.lon,
            timestamp_ubicacion: '2026-12-02T09:00:00Z'
        });
        expect(recreada.status).toBe(201);
    });

    
    // 3. Estado operativo real en Redis (hash, idempotencia y orden)

    it('PUT /estado-operativo persiste hash, aplica idempotencia real con TTL, orden y connected=false', async () => {
        const ruta = `/api/v1/conductores/${CONDUCTOR_1}/estado-operativo`;

        // 1. Primera proyección (201)
        const res1 = await request(app).put(ruta).send({
            event_id: EVENT_ID_1,
            connected: true,
            available: true,
            timestamp_evento: '2026-12-02T10:00:10Z'
        });
        expect(res1.status).toBe(201);

        const ttlEvento = await redisInspeccion.ttl(`conductor:${CONDUCTOR_1}:evento:${EVENT_ID_1}`);
        expect(ttlEvento).toBeGreaterThan(0);
        expect(ttlEvento).toBeLessThanOrEqual(30);

        // 2. Mismo event_id y mismo body -> devuelve respuesta original (201)
        const replay = await request(app).put(ruta).send({
            event_id: EVENT_ID_1,
            connected: true,
            available: true,
            timestamp_evento: '2026-12-02T10:00:10Z'
        });
        expect(replay.status).toBe(201);
        expect(replay.body).toEqual(res1.body);

        // 3. Mismo event_id con body distinto -> 422 EVENT_ID_REUTILIZADO
        const mismatch = await request(app).put(ruta).send({
            event_id: EVENT_ID_1,
            connected: true,
            available: false,
            timestamp_evento: '2026-12-02T10:00:10Z'
        });
        expect(mismatch.status).toBe(422);
        expect(mismatch.body.code).toBe('EVENT_ID_REUTILIZADO');

        // 4. Evento más viejo -> 409 EVENTO_FUERA_DE_ORDEN
        const viejo = await request(app).put(ruta).send({
            event_id: EVENT_ID_2,
            connected: false,
            available: false,
            timestamp_evento: '2026-12-02T10:00:05Z'
        });
        expect(viejo.status).toBe(409);
        expect(viejo.body.code).toBe('EVENTO_FUERA_DE_ORDEN');

        // 5. Desconexión más reciente -> 200 y guarda available=false aunque llegue true
        const desconexion = await request(app).put(ruta).send({
            connected: false,
            available: true,
            timestamp_evento: '2026-12-02T10:00:20Z'
        });
        expect(desconexion.status).toBe(200);
        expect(desconexion.body.available).toBe(false);

        const hashEstado = await redisInspeccion.hgetall(`conductor:${CONDUCTOR_1}:estado`);
        expect(hashEstado.connected).toBe('false');
        expect(hashEstado.available).toBe('false');
    });

    
    // 4. Script Lua real de POST /reserva y TTL real de reserva

    it('POST /reserva ejecuta el script Lua real: crea hash con TTL, marca ciclo e idempotencia y oculta al conductor en /cercanos', async () => {
        await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/estado-operativo`).send({
            connected: true,
            available: true
        });
        await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/ubicacion`).send({
            latitud: PUNTO_CERCA.lat,
            longitud: PUNTO_CERCA.lon,
            timestamp_ubicacion: '2026-12-02T10:00:00Z'
        });

        const res = await request(app)
            .post(`/api/v1/conductores/${CONDUCTOR_1}/reserva`)
            .set('Idempotency-Key', 'idem-lua-create-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
            conductor_id: CONDUCTOR_1,
            solicitud_id: SOLICITUD_1,
            estado_temporal: 'RESERVADO',
            idempotente: false
        });
        expect(typeof res.body.expira_en).toBe('string');

        // Inspección directa de las claves creadas por el script Lua en Redis
        const reservaHash = await redisInspeccion.hgetall(`conductor:${CONDUCTOR_1}:reserva`);
        expect(reservaHash).toMatchObject({
            solicitud_id: SOLICITUD_1,
            estado_temporal: 'RESERVADO',
            actualizado_en: res.body.actualizado_en,
            expira_en: res.body.expira_en
        });

        const ttlReserva = await redisInspeccion.ttl(`conductor:${CONDUCTOR_1}:reserva`);
        expect(ttlReserva).toBeGreaterThan(0);
        expect(ttlReserva).toBeLessThanOrEqual(2);

        expect(await redisInspeccion.exists(`reserva_ciclo:${CONDUCTOR_1}:${SOLICITUD_1}`)).toBe(1);
        const ttlCiclo = await redisInspeccion.ttl(`reserva_ciclo:${CONDUCTOR_1}:${SOLICITUD_1}`);
        expect(ttlCiclo).toBeGreaterThan(2);
        expect(ttlCiclo).toBeLessThanOrEqual(30);

        const idemHash = await redisInspeccion.hgetall('idempotencia:idem-lua-create-1');
        expect(idemHash.status_code).toBe('201');
        expect(idemHash.request_hash).toHaveLength(64);

        // Mientras está reservado, GET /cercanos no debe devolverlo
        const cercanos = await request(app).get('/api/v1/conductores/cercanos').query({
            origen_latitud: String(ORIGEN_PLAZA.lat),
            origen_longitud: String(ORIGEN_PLAZA.lon),
            tipo_vehiculo: 'AUTO'
        });
        expect(cercanos.status).toBe(200);
        expect(cercanos.body.conductores).toEqual([]);
    });

    it('POST /reserva: replay con misma Idempotency-Key devuelve 201 con idempotente=true y payload distinto devuelve 422', async () => {
        const ruta = `/api/v1/conductores/${CONDUCTOR_1}/reserva`;

        const original = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-replay-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        expect(original.status).toBe(201);

        const replay = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-replay-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        expect(replay.status).toBe(201);
        expect(replay.body).toEqual({ ...original.body, idempotente: true });

        // Misma clave pero cambiando solicitud_id -> 422 sin alterar la reserva vigente
        const mismatch = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-replay-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_2 });
        expect(mismatch.status).toBe(422);
        expect(mismatch.body.code).toBe('IDEMPOTENCY_PAYLOAD_MISMATCH');

        expect(await redisInspeccion.hget(`conductor:${CONDUCTOR_1}:reserva`, 'solicitud_id')).toBe(SOLICITUD_1);
    });

    it('POST /reserva: repetir RESERVADO con otra Idempotency-Key devuelve 200 sin extender el TTL original', async () => {
        const ruta = `/api/v1/conductores/${CONDUCTOR_1}/reserva`;

        const original = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-no-ext-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        expect(original.status).toBe(201);

        const pttlInicial = await redisInspeccion.pttl(`conductor:${CONDUCTOR_1}:reserva`);
        await esperar(500);

        const reintento = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-no-ext-2')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        const pttlDespues = await redisInspeccion.pttl(`conductor:${CONDUCTOR_1}:reserva`);

        expect(reintento.status).toBe(200);
        expect(reintento.body).toEqual({ ...original.body, idempotente: true });
        expect(pttlDespues).toBeGreaterThan(0);
        expect(pttlDespues).toBeLessThan(pttlInicial);
    });

    it('POST /reserva: otra solicitud recibe 409 al intentar reservar o liberar un conductor ocupado', async () => {
        const ruta = `/api/v1/conductores/${CONDUCTOR_1}/reserva`;

        const creada = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-conf-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        expect(creada.status).toBe(201);

        const conflictoReservar = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-conf-2')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_2 });
        expect(conflictoReservar.status).toBe(409);
        expect(conflictoReservar.body.code).toBe('CONDUCTOR_RESERVADO');

        const conflictoLiberar = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-conf-3')
            .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_2 });
        expect(conflictoLiberar.status).toBe(409);
        expect(conflictoLiberar.body.code).toBe('SOLICITUD_NO_COINCIDE');

        // La reserva original sigue intacta
        expect(await redisInspeccion.hget(`conductor:${CONDUCTOR_1}:reserva`, 'solicitud_id')).toBe(SOLICITUD_1);
    });

    it('POST /reserva: liberar borra la reserva, marca reserva_cerrada, impide reabrir (409) y no pisa una nueva reserva', async () => {
        const ruta = `/api/v1/conductores/${CONDUCTOR_1}/reserva`;

        // 1. Reservar con SOLICITUD_1
        const r1 = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ciclo-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        expect(r1.status).toBe(201);

        // 2. Liberar con SOLICITUD_1 -> 200 sin expira_en, borra :reserva y crea reserva_cerrada
        const lib1 = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ciclo-2')
            .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_1 });
        expect(lib1.status).toBe(200);
        expect(lib1.body).toMatchObject({
            conductor_id: CONDUCTOR_1,
            solicitud_id: SOLICITUD_1,
            estado_temporal: 'LIBERADO',
            idempotente: false
        });
        expect(lib1.body.expira_en).toBeUndefined();
        expect(await redisInspeccion.exists(`conductor:${CONDUCTOR_1}:reserva`)).toBe(0);
        expect(await redisInspeccion.exists(`reserva_cerrada:${CONDUCTOR_1}:${SOLICITUD_1}`)).toBe(1);

        // 3. Reintentar RESERVADO para la misma combinación ya cerrada -> 409 SOLICITUD_YA_CERRADA
        const reabrir = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ciclo-3')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        expect(reabrir.status).toBe(409);
        expect(reabrir.body.code).toBe('SOLICITUD_YA_CERRADA');

        // 4. Otra solicitud (SOLICITUD_2) sí puede reservar al conductor ahora libre -> 201
        const r2 = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ciclo-4')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_2 });
        expect(r2.status).toBe(201);

        // 5. Repetir LIBERADO de SOLICITUD_1 con nueva clave -> 200 idempotente sin borrar la reserva de SOLICITUD_2
        const libRepetida = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ciclo-5')
            .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_1 });
        expect(libRepetida.status).toBe(200);
        expect(libRepetida.body.estado_temporal).toBe('LIBERADO');
        expect(libRepetida.body.idempotente).toBe(true);
        expect(libRepetida.body.expira_en).toBeUndefined();

        expect(await redisInspeccion.hget(`conductor:${CONDUCTOR_1}:reserva`, 'solicitud_id')).toBe(SOLICITUD_2);
    });

    it('POST /reserva: liberar una reserva que nunca existió devuelve 404 RESERVA_NO_ENCONTRADA', async () => {
        const res = await request(app)
            .post(`/api/v1/conductores/${CONDUCTOR_2}/reserva`)
            .set('Idempotency-Key', 'idem-inexistente-1')
            .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_1 });

        expect(res.status).toBe(404);
        expect(res.body.code).toBe('RESERVA_NO_ENCONTRADA');
        expect(await redisInspeccion.exists(`reserva_cerrada:${CONDUCTOR_2}:${SOLICITUD_1}`)).toBe(0);
    });

    it('al vencer el TTL real de reserva (2 s), reserva_ciclo impide reabrir (409), permite LIBERADO (200) y deja libre para otra solicitud', async () => {
        const ruta = `/api/v1/conductores/${CONDUCTOR_1}/reserva`;

        // 1. Crear reserva que vencerá sola en 2 s sin liberación explícita
        const creada = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ttl-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        expect(creada.status).toBe(201);

        // 2. Esperar vencimiento real del TTL de reserva (2 s) mientras reserva_ciclo (30 s) sigue viva
        await esperar(2300);

        expect(await redisInspeccion.exists(`conductor:${CONDUCTOR_1}:reserva`)).toBe(0);
        expect(await redisInspeccion.exists(`reserva_ciclo:${CONDUCTOR_1}:${SOLICITUD_1}`)).toBe(1);

        // 3. Reintentar reservar la misma solicitud vencida -> 409 SOLICITUD_YA_CERRADA (regla KEYS[4])
        const reabrirVencida = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ttl-2')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });
        expect(reabrirVencida.status).toBe(409);
        expect(reabrirVencida.body.code).toBe('SOLICITUD_YA_CERRADA');

        // 4. Enviar LIBERADO tardío sobre la solicitud vencida -> 200 idempotente y marca reserva_cerrada
        const liberarVencida = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ttl-3')
            .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_1 });
        expect(liberarVencida.status).toBe(200);
        expect(liberarVencida.body).toMatchObject({
            estado_temporal: 'LIBERADO',
            idempotente: true
        });
        expect(liberarVencida.body.expira_en).toBeUndefined();
        expect(await redisInspeccion.exists(`reserva_cerrada:${CONDUCTOR_1}:${SOLICITUD_1}`)).toBe(1);

        // 5. Una solicitud nueva sí puede reservar al conductor -> 201
        const nuevaReserva = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-ttl-4')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_2 });
        expect(nuevaReserva.status).toBe(201);
        expect(await redisInspeccion.hget(`conductor:${CONDUCTOR_1}:reserva`, 'solicitud_id')).toBe(SOLICITUD_2);
    });

    it('al liberar una reserva activa, el conductor vuelve a aparecer en GET /cercanos', async () => {
        await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/estado-operativo`).send({
            connected: true,
            available: true
        });
        await request(app).put(`/api/v1/conductores/${CONDUCTOR_1}/ubicacion`).send({
            latitud: PUNTO_CERCA.lat,
            longitud: PUNTO_CERCA.lon,
            timestamp_ubicacion: '2026-12-02T10:00:00Z'
        });

        await request(app)
            .post(`/api/v1/conductores/${CONDUCTOR_1}/reserva`)
            .set('Idempotency-Key', 'idem-vis-1')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_1 });

        const reservado = await request(app).get('/api/v1/conductores/cercanos').query({
            origen_latitud: String(ORIGEN_PLAZA.lat),
            origen_longitud: String(ORIGEN_PLAZA.lon),
            tipo_vehiculo: 'AUTO'
        });
        expect(reservado.body.conductores).toEqual([]);

        await request(app)
            .post(`/api/v1/conductores/${CONDUCTOR_1}/reserva`)
            .set('Idempotency-Key', 'idem-vis-2')
            .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_1 });

        const liberado = await request(app).get('/api/v1/conductores/cercanos').query({
            origen_latitud: String(ORIGEN_PLAZA.lat),
            origen_longitud: String(ORIGEN_PLAZA.lon),
            tipo_vehiculo: 'AUTO'
        });
        expect(liberado.status).toBe(200);
        expect(liberado.body.conductores.map((c: any) => c.conductor_id)).toEqual([CONDUCTOR_1]);
    });
});