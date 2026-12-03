import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

// Mock de Redis y configuración de M3 antes de importar la app (index.ts lee M3_BASE_URL al cargarse).
// Se agrega barra final a propósito para verificar también la normalización de URL en consultarConductoresM3.
const { redisMock, pipeMock } = vi.hoisted(() => {
    process.env.M3_BASE_URL = 'http://m3.test/';

    const pipeMock = {
        exists: vi.fn(),
        hgetall: vi.fn(),
        exec: vi.fn()
    };

    return {
        pipeMock,
        redisMock: {
            pipeline: vi.fn(),
            geosearch: vi.fn(),
            zrem: vi.fn()
        }
    };
});

vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return redisMock;
    })
}));

import { app } from '../src/index.js';

const fetchM3 = vi.fn();

const CONSULTA_BASE = {
    origen_latitud: '-27.4511',
    origen_longitud: '-58.9867',
    tipo_vehiculo: 'AUTO'
};

// Entradas de pipeline de Redis por conductor: [EXISTS ubicacion, HGETALL estado, EXISTS reserva]
const LIBRE = [[null, 1], [null, { connected: 'true', available: 'true' }], [null, 0]];
const DESCONECTADO = [[null, 1], [null, { connected: 'false', available: 'true' }], [null, 0]];
const VENCIDO = [[null, 0], [null, { connected: 'true', available: 'true' }], [null, 0]];
const ERROR_PIPE = [[null, 1], [new Error('error puntual en pipeline'), null], [null, 0]];

function respuestaJsonM3(body: unknown, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body
    };
}

function conductorM3Valido(id: string, tipo = 'AUTO', habilitacion = 'APROBADA') {
    return {
        id,
        habilitacion,
        id_vehiculo_activo: `veh-${id}`,
        vehiculos: [{ id: `veh-${id}`, tipo, habilitacion }]
    };
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('JWT_SECRETO', '');
    vi.stubEnv('JWT_JWKS_URL', '');

    redisMock.pipeline.mockReturnValue(pipeMock);
    redisMock.geosearch.mockResolvedValue([]);
    redisMock.zrem.mockResolvedValue(1);

    vi.stubGlobal('fetch', fetchM3);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});


// 1. Validaciones de parámetros de consulta y normalización

describe('GET /api/v1/conductores/cercanos — validaciones de query params', () => {
    it.each([
        {
            caso: 'origen_latitud supera 90',
            query: { ...CONSULTA_BASE, origen_latitud: '91' },
            detail: 'origen_latitud debe ser un número entre -90 y 90.'
        },
        {
            caso: 'origen_latitud no es numérica',
            query: { ...CONSULTA_BASE, origen_latitud: 'abc' },
            detail: 'origen_latitud debe ser un número entre -90 y 90.'
        },
        {
            caso: 'falta origen_longitud',
            query: { origen_latitud: '-27.4511', tipo_vehiculo: 'AUTO' },
            detail: 'El parámetro origen_longitud es obligatorio.'
        },
        {
            caso: 'origen_longitud es menor a -180',
            query: { ...CONSULTA_BASE, origen_longitud: '-181' },
            detail: 'origen_longitud debe ser un número entre -180 y 180.'
        },
        {
            caso: 'falta tipo_vehiculo',
            query: { origen_latitud: '-27.4511', origen_longitud: '-58.9867' },
            detail: 'El parámetro tipo_vehiculo es obligatorio.'
        },
        {
            caso: 'tipo_vehiculo no pertenece al enum AUTO/MOTO',
            query: { ...CONSULTA_BASE, tipo_vehiculo: 'CAMION' },
            detail: 'tipo_vehiculo debe ser AUTO o MOTO.'
        },
        {
            caso: 'limite es 0',
            query: { ...CONSULTA_BASE, limite: '0' },
            detail: 'limite debe ser un número entero entre 1 y 100.'
        },
        {
            caso: 'limite supera 100',
            query: { ...CONSULTA_BASE, limite: '101' },
            detail: 'limite debe ser un número entero entre 1 y 100.'
        },
        {
            caso: 'limite no es entero (decimal)',
            query: { ...CONSULTA_BASE, limite: '2.5' },
            detail: 'limite debe ser un número entero entre 1 y 100.'
        },
        {
            caso: 'limite está vacío',
            query: { ...CONSULTA_BASE, limite: '   ' },
            detail: 'limite debe ser un número entero entre 1 y 100.'
        }
    ])('responde 400 RFC 7807 sin consultar Redis si $caso', async ({ query, detail }) => {
        const res = await request(app).get('/api/v1/conductores/cercanos').query(query);

        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toContain('application/problem+json');
        expect(res.body).toMatchObject({
            status: 400,
            title: 'Solicitud inválida',
            detail
        });
        expect(redisMock.geosearch).not.toHaveBeenCalled();
        expect(fetchM3).not.toHaveBeenCalled();
    });

    it('rechaza con 400 parámetros repetidos en query string (arrays en origen_latitud o limite)', async () => {
        const resCoord = await request(app).get(
            '/api/v1/conductores/cercanos?origen_latitud=-27.45&origen_latitud=-27.46&origen_longitud=-58.98&tipo_vehiculo=AUTO'
        );
        const resLimite = await request(app).get(
            '/api/v1/conductores/cercanos?origen_latitud=-27.45&origen_longitud=-58.98&tipo_vehiculo=AUTO&limite=5&limite=10'
        );

        expect(resCoord.status).toBe(400);
        expect(resLimite.status).toBe(400);
        expect(resLimite.body.detail).toBe('limite debe ser un número entero entre 1 y 100.');
        expect(redisMock.geosearch).not.toHaveBeenCalled();
    });

    it('normaliza tipo_vehiculo con espacios y minúsculas ("  moto  " -> "MOTO")', async () => {
        redisMock.geosearch.mockResolvedValueOnce([['c-moto', '0.8']]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE]);
        fetchM3.mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-moto', 'MOTO')));

        const res = await request(app)
            .get('/api/v1/conductores/cercanos')
            .query({ ...CONSULTA_BASE, tipo_vehiculo: '  moto  ' });

        expect(res.status).toBe(200);
        expect(res.body.conductores).toEqual([
            {
                conductor_id: 'c-moto',
                distancia_origen_km: 0.8,
                eta_retiro_minutos: 2,
                tipo_vehiculo: 'MOTO'
            }
        ]);
    });
});


// 2. Filtros de Redis, ampliación progresiva y deduplicación

describe('GET /api/v1/conductores/cercanos — Redis, radios progresivos y deduplicación', () => {
    it('descarta conductores con connected=false aunque available sea true y no llama a M3', async () => {
        redisMock.geosearch
            .mockResolvedValueOnce([['c-off', '1.1']])
            .mockResolvedValue([]);
        pipeMock.exec.mockResolvedValueOnce([...DESCONECTADO]);

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(res.body.conductores).toEqual([]);
        expect(res.body.radio_aplicado_km).toBe(9.5);
        expect(fetchM3).not.toHaveBeenCalled();
    });

    it('omite un candidato cuyo comando en el pipeline falla sin interrumpir a los demás', async () => {
        redisMock.geosearch.mockResolvedValueOnce([
            ['c-error', '1.0'],
            ['c-ok', '2.0']
        ]);
        pipeMock.exec.mockResolvedValueOnce([...ERROR_PIPE, ...LIBRE]);
        fetchM3.mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-ok')));

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(res.body.conductores).toHaveLength(1);
        expect(res.body.conductores[0].conductor_id).toBe('c-ok');
        expect(fetchM3).toHaveBeenCalledTimes(1);
    });

    it('deduplica candidatos ya evaluados al ampliar el radio (5 -> 6.5 km) y corta al hallar un válido', async () => {
        redisMock.geosearch
            .mockResolvedValueOnce([['c-desc', '1.2']])
            .mockResolvedValueOnce([
                ['c-desc', '1.2'], // ya revisado en 5 km: no debe volver al pipeline ni a M3
                ['c-nuevo', '5.8']
            ]);

        pipeMock.exec
            .mockResolvedValueOnce([...DESCONECTADO])
            .mockResolvedValueOnce([...LIBRE]);

        fetchM3.mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-nuevo')));

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(res.body.radio_aplicado_km).toBe(6.5);
        expect(res.body.conductores.map((c: any) => c.conductor_id)).toEqual(['c-nuevo']);

        // Cortó en 6.5 km (solo 2 búsquedas geoespaciales, no consultó 8 ni 9.5 km)
        expect(redisMock.geosearch).toHaveBeenCalledTimes(2);
        expect(fetchM3).toHaveBeenCalledTimes(1);
        expect(String(fetchM3.mock.calls[0][0])).toBe('http://m3.test/conductores/c-nuevo');
    });

    it('amplía el radio hasta 8 km si los candidatos de 5 y 6.5 km son rechazados por M3', async () => {
        redisMock.geosearch
            .mockResolvedValueOnce([['c-5km', '2.0']])
            .mockResolvedValueOnce([['c-5km', '2.0'], ['c-6km', '6.1']])
            .mockResolvedValueOnce([['c-5km', '2.0'], ['c-6km', '6.1'], ['c-8km', '7.4']]);

        pipeMock.exec
            .mockResolvedValueOnce([...LIBRE])
            .mockResolvedValueOnce([...LIBRE])
            .mockResolvedValueOnce([...LIBRE]);

        fetchM3
            .mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-5km', 'MOTO'))) // otro tipo
            .mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-6km', 'AUTO', 'SUSPENDED'))) // suspendido
            .mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-8km', 'AUTO', 'APPROVED'))); // válido

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(res.body.radio_aplicado_km).toBe(8);
        expect(res.body.conductores).toEqual([
            {
                conductor_id: 'c-8km',
                distancia_origen_km: 7.4,
                eta_retiro_minutos: 22,
                tipo_vehiculo: 'AUTO'
            }
        ]);
        expect(redisMock.geosearch).toHaveBeenCalledTimes(3);
        expect(fetchM3).toHaveBeenCalledTimes(3);
    });

    it('elimina en lote con ZREM múltiples conductores vencidos y continúa la ampliación', async () => {
        redisMock.geosearch
            .mockResolvedValueOnce([
                ['v1', '1.0'],
                ['v2', '2.0']
            ])
            .mockResolvedValue([]);
        pipeMock.exec.mockResolvedValueOnce([...VENCIDO, ...VENCIDO]);

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(res.body.conductores).toEqual([]);
        expect(res.body.radio_aplicado_km).toBe(9.5);
        expect(redisMock.zrem).toHaveBeenCalledTimes(1);
        expect(redisMock.zrem).toHaveBeenCalledWith('conductores_geo', 'v1', 'v2');
        expect(fetchM3).not.toHaveBeenCalled();
    });
});


// 3. Reglas de elegibilidad, errores y propagación con M3

describe('GET /api/v1/conductores/cercanos — validación y comunicación con M3', () => {
    it('acepta habilitación en inglés ("  approved  ") y tipo de vehículo en minúsculas en M3', async () => {
        redisMock.geosearch.mockResolvedValueOnce([['c-en', '1.5']]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE]);
        fetchM3.mockResolvedValueOnce(
            respuestaJsonM3({
                id: 'c-en',
                habilitacion: '  approved  ',
                id_vehiculo_activo: 'v-1',
                vehiculos: [{ id: 'v-1', tipo: ' auto ', habilitacion: 'APPROVED' }]
            })
        );

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(res.body.conductores).toHaveLength(1);
        expect(res.body.conductores[0].conductor_id).toBe('c-en');
    });

    it('descarta un conductor cuando M3 responde 404 sin devolver 503 y conserva el resto', async () => {
        redisMock.geosearch.mockResolvedValueOnce([
            ['c-404', '1.0'],
            ['c-valido', '2.0']
        ]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE, ...LIBRE]);
        fetchM3
            .mockResolvedValueOnce(respuestaJsonM3({ detail: 'No encontrado' }, 404))
            .mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-valido')));

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(res.body.conductores.map((c: any) => c.conductor_id)).toEqual(['c-valido']);
    });

    it('descarta todos los estados no elegibles de conductor o vehículo activo en M3', async () => {
        const ids = [
            'c-suspendido',
            'c-sin-activo',
            'c-vehiculos-no-array',
            'c-activo-inexistente',
            'c-activo-otro-tipo',
            'c-activo-no-aprobado',
            'c-elegible'
        ];
        redisMock.geosearch.mockResolvedValueOnce(ids.map((id, i) => [id, String(i + 1)]));
        pipeMock.exec.mockResolvedValueOnce(ids.flatMap(() => [...LIBRE]));

        fetchM3
            // 1. Conductor suspendido
            .mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-suspendido', 'AUTO', 'SUSPENDED')))
            // 2. Sin id_vehiculo_activo
            .mockResolvedValueOnce(
                respuestaJsonM3({
                    id: 'c-sin-activo',
                    habilitacion: 'APROBADA',
                    id_vehiculo_activo: '   ',
                    vehiculos: [{ id: 'v1', tipo: 'AUTO', habilitacion: 'APROBADA' }]
                })
            )
            // 3. vehiculos no es un array
            .mockResolvedValueOnce(
                respuestaJsonM3({
                    id: 'c-vehiculos-no-array',
                    habilitacion: 'APROBADA',
                    id_vehiculo_activo: 'v1',
                    vehiculos: null
                })
            )
            // 4. id_vehiculo_activo no existe dentro de vehiculos
            .mockResolvedValueOnce(
                respuestaJsonM3({
                    id: 'c-activo-inexistente',
                    habilitacion: 'APROBADA',
                    id_vehiculo_activo: 'v-faltante',
                    vehiculos: [{ id: 'v1', tipo: 'AUTO', habilitacion: 'APROBADA' }]
                })
            )
            // 5. Vehículo activo es MOTO aunque tenga un AUTO inactivo
            .mockResolvedValueOnce(
                respuestaJsonM3({
                    id: 'c-activo-otro-tipo',
                    habilitacion: 'APROBADA',
                    id_vehiculo_activo: 'v-moto',
                    vehiculos: [
                        { id: 'v-moto', tipo: 'MOTO', habilitacion: 'APROBADA' },
                        { id: 'v-auto', tipo: 'AUTO', habilitacion: 'APROBADA' }
                    ]
                })
            )
            // 6. Conductor aprobado pero vehículo activo PENDING
            .mockResolvedValueOnce(
                respuestaJsonM3({
                    id: 'c-activo-no-aprobado',
                    habilitacion: 'APROBADA',
                    id_vehiculo_activo: 'v1',
                    vehiculos: [{ id: 'v1', tipo: 'AUTO', habilitacion: 'PENDING' }]
                })
            )
            // 7. Único elegible
            .mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-elegible')));

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(res.body.conductores.map((c: any) => c.conductor_id)).toEqual(['c-elegible']);
    });

    it('responde 503 M3_UNAVAILABLE cuando M3 devuelve HTTP 500', async () => {
        redisMock.geosearch.mockResolvedValueOnce([['c-1', '1.0']]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE]);
        fetchM3.mockResolvedValueOnce(respuestaJsonM3({ detail: 'Error interno M3' }, 500));

        const res = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);

        expect(res.status).toBe(503);
        expect(res.headers['content-type']).toContain('application/problem+json');
        expect(res.body).toMatchObject({
            status: 503,
            type: '/errores/m3-no-disponible',
            code: 'M3_UNAVAILABLE'
        });
    });

    it('responde 503 M3_UNAVAILABLE cuando M3 devuelve HTTP 200 con cuerpo no objeto (array o null)', async () => {
        redisMock.geosearch.mockResolvedValueOnce([['c-1', '1.0']]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE]);
        fetchM3.mockResolvedValueOnce(respuestaJsonM3([]));

        const resArray = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);
        expect(resArray.status).toBe(503);
        expect(resArray.body.code).toBe('M3_UNAVAILABLE');

        redisMock.geosearch.mockResolvedValueOnce([['c-2', '1.0']]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE]);
        fetchM3.mockResolvedValueOnce(respuestaJsonM3(null));

        const resNull = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);
        expect(resNull.status).toBe(503);
        expect(resNull.body.code).toBe('M3_UNAVAILABLE');
    });

    it('propaga X-Request-Id y Accept hacia M3, limpia barra final de M3_BASE_URL y codifica conductor_id', async () => {
        const idConCaracteres = 'cond/especial 1';
        redisMock.geosearch.mockResolvedValueOnce([[idConCaracteres, '1.0']]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE]);
        fetchM3.mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido(idConCaracteres)));

        const res = await request(app)
            .get('/api/v1/conductores/cercanos')
            .set('X-Request-Id', 'req-cercanos-123')
            .query(CONSULTA_BASE);

        expect(res.status).toBe(200);
        expect(fetchM3).toHaveBeenCalledTimes(1);

        const [urlLlamada, opciones] = fetchM3.mock.calls[0] as [string, RequestInit];
        expect(urlLlamada).toBe('http://m3.test/conductores/cond%2Fespecial%201');

        const headersLower = Object.fromEntries(
            Object.entries(opciones.headers as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])
        );
        expect(headersLower.accept).toBe('application/json');
        expect(headersLower['x-request-id']).toBe('req-cercanos-123');
    });
});


// 4. Ordenamiento, limite, cálculo de ETA y privacidad

describe('GET /api/v1/conductores/cercanos — orden, limite, ETA y privacidad', () => {
    it('ordena ascendentemente, redondea distancias, aplica piso de 1 min en ETA y recorta por limite', async () => {
        // Llegan desordenados para comprobar que el endpoint garantiza orden ascendente antes de recortar
        redisMock.geosearch.mockResolvedValueOnce([
            ['c-lejos', '3.50'],
            ['c-muy-cerca', '0.10'],
            ['c-medio', '1.236']
        ]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE, ...LIBRE, ...LIBRE]);
        fetchM3.mockImplementation(async (url: string) => {
            const id = decodeURIComponent(url.split('/').pop() as string);
            return respuestaJsonM3(conductorM3Valido(id));
        });

        const res = await request(app)
            .get('/api/v1/conductores/cercanos')
            .query({ ...CONSULTA_BASE, limite: '2' });

        expect(res.status).toBe(200);
        expect(res.body.conductores).toEqual([
            {
                conductor_id: 'c-muy-cerca',
                distancia_origen_km: 0.1,
                eta_retiro_minutos: 1,
                tipo_vehiculo: 'AUTO'
            },
            {
                conductor_id: 'c-medio',
                distancia_origen_km: 1.24,
                eta_retiro_minutos: 4,
                tipo_vehiculo: 'AUTO'
            }
        ]);
    });

    it('incluye Cache-Control: no-store siempre y no expone coordenadas ni datos internos de M3 (RF-4.7)', async () => {
        redisMock.geosearch.mockResolvedValueOnce([['c-priv', '1.5']]);
        pipeMock.exec.mockResolvedValueOnce([...LIBRE]);
        fetchM3.mockResolvedValueOnce(respuestaJsonM3(conductorM3Valido('c-priv')));

        const conDatos = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);
        expect(conDatos.status).toBe(200);
        expect(conDatos.headers['cache-control']).toBe('no-store');
        expect(Object.keys(conDatos.body.conductores[0]).sort()).toEqual([
            'conductor_id',
            'distancia_origen_km',
            'eta_retiro_minutos',
            'tipo_vehiculo'
        ]);
        expect(conDatos.body.conductores[0]).not.toHaveProperty('latitud');
        expect(conDatos.body.conductores[0]).not.toHaveProperty('longitud');
        expect(conDatos.body.conductores[0]).not.toHaveProperty('habilitacion');

        const vacio = await request(app).get('/api/v1/conductores/cercanos').query(CONSULTA_BASE);
        expect(vacio.status).toBe(200);
        expect(vacio.headers['cache-control']).toBe('no-store');
    });
});