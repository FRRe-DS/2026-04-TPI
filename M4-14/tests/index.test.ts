import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from 'supertest';

// Mock de redis y configuración de M3 (se definen ANTES de importar la app, que los lee al cargarse)
const { redisMock, txMock, pipeMock } = vi.hoisted(() => {
    process.env.M3_BASE_URL = 'http://m3.test';

    // Transacción de Redis (multi): hset, expire y geoadd se encadenan y se confirman con exec
    const txMock = { hset: vi.fn(), expire: vi.fn(), geoadd: vi.fn(), exec: vi.fn() };
    // Pipeline de Redis: varias consultas en un solo viaje
    const pipeMock = { exists: vi.fn(), hgetall: vi.fn(), exec: vi.fn() };

    return {
        txMock,
        pipeMock,
        redisMock: {
            hgetall: vi.fn(),
            multi: vi.fn(),
            pipeline: vi.fn(),
            geosearch: vi.fn(),
            zrem: vi.fn(),
        }
    };
});

vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return redisMock;
    })
}));
//-----

import { app } from '../src/index.js';

const fetchM3 = vi.fn();

beforeEach(() => {
    vi.resetAllMocks();

    // Valores por defecto: no había ubicación previa y la transacción sale bien
    redisMock.hgetall.mockResolvedValue({});
    redisMock.multi.mockReturnValue(txMock);
    txMock.hset.mockReturnValue(txMock);
    txMock.expire.mockReturnValue(txMock);
    txMock.geoadd.mockReturnValue(txMock);
    txMock.exec.mockResolvedValue([[null, 1], [null, 1], [null, 1]]);
    redisMock.pipeline.mockReturnValue(pipeMock);

    vi.stubGlobal('fetch', fetchM3);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('PUT/api/v1/conductores/:conductor_id/ubicacion', () => {
    const conductorId = '00000000-0000-0000-0000-000000000000';
    const ruta = `/api/v1/conductores/${conductorId}/ubicacion`;
    const claveUbicacion = `conductor:${conductorId}:ubicacion`;

    // Datos válidos: el timestamp es obligatorio y debe traer zona horaria (Z o +/-hh:mm)
    const datos = {
        latitud: -27.451,
        longitud: -58.986,
        timestamp_ubicacion: '2026-11-08T10:00:00Z'
    };
    // La app guarda y devuelve el timestamp normalizado (con milisegundos)
    const timestampNormalizado = '2026-11-08T10:00:00.000Z';

    it('guarda la ubicación de un conductor nuevo y responde 201', async () => {
        const respuesta = await request(app).put(ruta).send(datos);

        expect(respuesta.status).toBe(201);
        expect(respuesta.body.conductor_id).toBe(conductorId);
        expect(respuesta.body.timestamp_ubicacion).toBe(timestampNormalizado);
        expect(respuesta.body.vigente).toBe(true);
        expect(Number.isNaN(Date.parse(respuesta.body.recibida_en))).toBe(false);
        expect(Number.isNaN(Date.parse(respuesta.body.expira_en))).toBe(false);

        // Los 3 pasos se guardan juntos en una sola transacción
        expect(txMock.hset).toHaveBeenCalledWith(claveUbicacion, {
            latitud: String(datos.latitud),
            longitud: String(datos.longitud),
            timestamp_ubicacion: timestampNormalizado,
            recibida_en: expect.any(String)
        });
        expect(txMock.expire).toHaveBeenCalledWith(claveUbicacion, expect.any(Number));
        expect(txMock.geoadd).toHaveBeenCalledWith('conductores_geo', datos.longitud, datos.latitud, conductorId);
        expect(txMock.exec).toHaveBeenCalledTimes(1);
    });

    it('actualiza la ubicación de un conductor que ya tenía una y responde 200', async () => {
        redisMock.hgetall.mockResolvedValue({
            latitud: '-27.4',
            longitud: '-58.9',
            timestamp_ubicacion: '2026-11-08T09:59:55.000Z'
        });

        const respuesta = await request(app).put(ruta).send(datos);

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.timestamp_ubicacion).toBe(timestampNormalizado);
    });

    it('devuelve 400 si no se envía timestamp_ubicacion', async () => {
        const respuesta = await request(app).put(ruta).send({ latitud: datos.latitud, longitud: datos.longitud });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.detail).toContain('timestamp_ubicacion es obligatorio');
        expect(redisMock.multi).not.toHaveBeenCalled();
    });

    it('devuelve 400 si el timestamp no trae zona horaria', async () => {
        const respuesta = await request(app).put(ruta).send({ ...datos, timestamp_ubicacion: '2026-11-08T10:00:00' });

        expect(respuesta.status).toBe(400);
        expect(redisMock.multi).not.toHaveBeenCalled();
    });

    it('devuelve 409 si llega una ubicación más vieja que la guardada', async () => {
        redisMock.hgetall.mockResolvedValue({
            latitud: '-27.4',
            longitud: '-58.9',
            timestamp_ubicacion: '2026-11-08T10:00:05.000Z'
        });

        const respuesta = await request(app).put(ruta).send(datos);

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.code).toBe('UBICACION_ATRASADA');
        expect(redisMock.multi).not.toHaveBeenCalled();
    });

    it('devuelve 409 si llega el mismo timestamp con coordenadas distintas', async () => {
        redisMock.hgetall.mockResolvedValue({
            latitud: '-27.4',
            longitud: '-58.9',
            timestamp_ubicacion: timestampNormalizado
        });

        const respuesta = await request(app).put(ruta).send(datos);

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.code).toBe('UBICACION_CONFLICTO');
        expect(redisMock.multi).not.toHaveBeenCalled();
    });

    // Los 3 errores 500 comparten el mismo formato RFC 7807 (Problem Details), sin detalles internos
    function esperarError500(respuesta: request.Response) {
        expect(respuesta.status).toBe(500);
        expect(respuesta.headers['content-type']).toContain('application/problem+json');
        expect(respuesta.body).toMatchObject({
            status: 500,
            title: 'Error interno',
            detail: 'No se pudo actualizar la ubicación.'
        });
    }

    it('devuelve 500 si falla la lectura de la ubicación anterior (HGETALL)', async () => {
        redisMock.hgetall.mockRejectedValue(new Error('redis caído'));

        const respuesta = await request(app).put(ruta).send(datos);

        esperarError500(respuesta);
        expect(redisMock.multi).not.toHaveBeenCalled();
    });

    it('devuelve 500 si falla la transacción completa (EXEC)', async () => {
        txMock.exec.mockRejectedValue(new Error('redis caído'));

        const respuesta = await request(app).put(ruta).send(datos);

        esperarError500(respuesta);
    });

    it('devuelve 500 si un comando dentro de la transacción devuelve error', async () => {
        // Redis responde [error, resultado] por cada comando: el segundo (EXPIRE) falló
        txMock.exec.mockResolvedValue([[null, 1], [new Error('falló EXPIRE'), null], [null, 1]]);

        const respuesta = await request(app).put(ruta).send(datos);

        esperarError500(respuesta);
    });
});

// Los tests de PUT estado-operativo están en tests/estado-operativo.test.ts
// Los tests de Estimaciones y Geocodificación están en tests/mapas.test.ts, tests/mapas-edge-cases.test.ts y tests/ors-externo.test.ts
// Los tests complementarios de GET conductores/cercanos (validaciones, radios progresivos, M3 y privacidad) están en tests/cercanos.test.ts


describe('GET/api/v1/conductores/cercanos', () => {
    const consulta = {
        origen_latitud: '-27.451',
        origen_longitud: '-58.986',
        tipo_vehiculo: 'AUTO'
    };

    // Respuesta de M3 para un conductor habilitado con un vehículo activo del tipo pedido
    function conductorHabilitado(id: string) {
        return {
            id,
            habilitacion: 'APROBADA',
            id_vehiculo_activo: `veh-${id}`,
            vehiculos: [{ id: `veh-${id}`, tipo: 'AUTO', habilitacion: 'APROBADA' }]
        };
    }

    // Estado de un conductor en el pipeline de Redis: [ubicación vigente, estado, reserva]
    const libre = [[null, 1], [null, { connected: 'true', available: 'true' }], [null, 0]];
    const ubicacionVencida = [[null, 0], [null, {}], [null, 0]];
    const reservado = [[null, 1], [null, { connected: 'true', available: 'true' }], [null, 1]];
    const noDisponible = [[null, 1], [null, { connected: 'true', available: 'false' }], [null, 0]];

    it('devuelve solo conductores con ubicación vigente, conectados, disponibles, sin reserva y válidos en M3', async () => {
        redisMock.geosearch.mockResolvedValue([
            ['id1', '1.23'],
            ['id2', '2.50'],
            ['id3', '3.00'],
            ['id4', '4.00']
        ]);

        pipeMock.exec.mockResolvedValue([
            ...libre,            // id1: pasa
            ...ubicacionVencida, // id2: ubicación vencida
            ...reservado,        // id3: ya reservado
            ...noDisponible      // id4: no disponible
        ]);

        fetchM3.mockImplementation(async (url: string) => {
            const id = decodeURIComponent(url.split('/').pop() as string);
            return { ok: true, status: 200, json: async () => conductorHabilitado(id) };
        });

        // ACT
        const respuesta = await request(app).get('/api/v1/conductores/cercanos').query(consulta);
        //-----

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.conductores).toEqual([
            {
                conductor_id: 'id1',
                distancia_origen_km: 1.23,
                eta_retiro_minutos: 4,
                tipo_vehiculo: 'AUTO'
            }
        ]);
        expect(respuesta.body.radio_aplicado_km).toBe(5);
        expect(respuesta.body.generado_en.length).toBeGreaterThan(0);

        // Solo se consulta a M3 por el único conductor que pasó el filtro de Redis
        expect(fetchM3).toHaveBeenCalledTimes(1);
        // El conductor con ubicación vencida se limpia del índice geoespacial
        expect(redisMock.zrem).toHaveBeenCalledWith('conductores_geo', 'id2');
    });

    it('amplía el radio de 5 km hasta 9.5 km si no encuentra a nadie', async () => {
        redisMock.geosearch.mockResolvedValue([]);

        // ACT
        const respuesta = await request(app).get('/api/v1/conductores/cercanos').query(consulta);
        //-----

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.conductores).toEqual([]);
        expect(respuesta.body.radio_aplicado_km).toBe(9.5);

        // Empieza en 5 km y sube: 5 -> 6.5 -> 8 -> 9.5
        expect(redisMock.geosearch).toHaveBeenCalledTimes(4);
        expect(redisMock.geosearch).toHaveBeenNthCalledWith(
            1,
            'conductores_geo',
            'FROMLONLAT', -58.986, -27.451,
            'BYRADIUS', 5, 'km',
            'ASC', 'WITHDIST'
        );
        const radios = redisMock.geosearch.mock.calls.map(llamada => llamada[5]);
        expect(radios).toEqual([5, 6.5, 8, 9.5]);
    });

    it('devuelve 503 si M3 no responde', async () => {
        redisMock.geosearch.mockResolvedValue([['id1', '1.23']]);
        pipeMock.exec.mockResolvedValue([...libre]);
        fetchM3.mockRejectedValue(new Error('sin conexión con M3'));

        const respuesta = await request(app).get('/api/v1/conductores/cercanos').query(consulta);

        expect(respuesta.status).toBe(503);
        expect(respuesta.body.code).toBe('M3_UNAVAILABLE');
    });

    it('devuelve 400 si faltan los parámetros obligatorios', async () => {
        // ACT
        const respuesta = await request(app)
            .get('/api/v1/conductores/cercanos');
        //-----

        // Según el contrato, origen_latitud, origen_longitud y tipo_vehiculo son obligatorios
        expect(respuesta.status).toBe(400);
        expect(respuesta.headers['content-type']).toContain('application/problem+json');
        expect(respuesta.body).toMatchObject({
            status: 400,
            title: 'Solicitud inválida',
            detail: 'El parámetro origen_latitud es obligatorio.'
        });

        expect(redisMock.geosearch).not.toHaveBeenCalled();
    });

    it('no encuentra conductores(respuesta[])', async () => {
        redisMock.geosearch.mockResolvedValue([]);

        // ACT
        const respuesta = await request(app).get('/api/v1/conductores/cercanos').query(consulta);
        //-----

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.conductores).toEqual([]);
    });

    it('Debe devolver 500 si falla la búsqueda geoespacial en Redis', async () => {
        redisMock.geosearch.mockRejectedValue(undefined);

        // ACT
        const respuesta = await request(app).get('/api/v1/conductores/cercanos').query(consulta);
        //-----

        expect(respuesta.status).toBe(500);

        // Formato de error RFC 7807 (Problem Details), sin detalles internos
        expect(respuesta.headers['content-type']).toContain('application/problem+json');
        expect(respuesta.body).toMatchObject({
            status: 500,
            title: 'Error interno',
            detail: 'No se pudo buscar conductores cercanos.'
        });
    });
});

// RESERVA TEMPORAL O LIBERACIÓN: tests/observabilidad.test.ts, tests/reserva-cerrada.test.ts, tests/integracion-redis.test.ts y tests/concurrencia-redis.test.ts
// SALUD: tests/observabilidad.test.ts
// CONTRATO OPENAPI (todos los endpoints contra contracts/openapi.yml): tests/contrato-openapi.test.ts