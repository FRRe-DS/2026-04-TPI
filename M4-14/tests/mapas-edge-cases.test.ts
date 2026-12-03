import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

// Mock de Redis: estos tests solo prueban src/mapas.ts y los endpoints de rutas/geocodificación
vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return {};
    })
}));

import { app } from '../src/index.js';
import { calcularRutaORS, geocodificarDireccionORS } from '../src/mapas.js';

beforeEach(() => {
    vi.stubEnv('JWT_SECRETO', '');
    vi.stubEnv('JWT_JWKS_URL', '');
    vi.stubEnv('ORS_API_KEY', '');
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('Edge cases de calcularRutaORS (src/mapas.ts)', () => {
    it('usa estimacion_local sin llamar a fetch cuando ORS_API_KEY está vacía o solo tiene espacios', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('ORS_API_KEY', '   ');

        const resultado = await calcularRutaORS(-27.4511, -58.9867, -27.4514, -58.9790, 'AUTO');

        expect(fetchMock).not.toHaveBeenCalled();
        expect(resultado.fuente).toBe('estimacion_local');
        expect(resultado.distancia_estimada_km).toBeGreaterThan(0);
        expect(resultado.eta_minutos).toBeGreaterThanOrEqual(1);
        expect(Number.isNaN(Date.parse(resultado.calculado_en))).toBe(false);
        expect(resultado.calculado_en.endsWith('Z')).toBe(true);
    });

    it('mantiene distancia 0 y ETA mínimo de 1 minuto cuando origen y destino coinciden', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await calcularRutaORS(-27.4511, -58.9867, -27.4511, -58.9867, 'AUTO');

        expect(fetchMock).not.toHaveBeenCalled();
        expect(resultado).toMatchObject({
            distancia_estimada_km: 0,
            eta_minutos: 1,
            fuente: 'estimacion_local'
        });
    });

    it('calcula menor ETA para MOTO (35 km/h) que para AUTO (25 km/h) en el fallback local y normaliza minúsculas', async () => {
        const auto = await calcularRutaORS(-27.4511, -58.9867, -27.4455, -59.0561, 'AUTO');
        const moto = await calcularRutaORS(-27.4511, -58.9867, -27.4455, -59.0561, 'MOTO');
        const motoMinusculas = await calcularRutaORS(-27.4511, -58.9867, -27.4455, -59.0561, 'moto');

        expect(auto.fuente).toBe('estimacion_local');
        expect(moto.fuente).toBe('estimacion_local');
        expect(moto.distancia_estimada_km).toBe(auto.distancia_estimada_km);
        expect(moto.eta_minutos).toBeLessThan(auto.eta_minutos);
        expect(motoMinusculas.eta_minutos).toBe(moto.eta_minutos);
        expect(auto.eta_minutos).toBe(Math.max(1, Math.round((auto.distancia_estimada_km / 25) * 60)));
        expect(moto.eta_minutos).toBe(Math.max(1, Math.round((moto.distancia_estimada_km / 35) * 60)));
    });

    it('activa fallback local si ORS responde HTTP 200 pero con features vacío (sin summary)', async () => {
        vi.stubEnv('ORS_API_KEY', 'clave-prueba-heigit');
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            })
        );
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await calcularRutaORS(-27.4511, -58.9867, -27.4514, -58.9790, 'AUTO');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(resultado.fuente).toBe('estimacion_local');
        expect(resultado.distancia_estimada_km).toBeGreaterThan(0);
    });

    it('activa fallback local si ORS responde HTTP 200 con summary no numérico', async () => {
        vi.stubEnv('ORS_API_KEY', 'clave-prueba-heigit');
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    features: [{ properties: { summary: { distance: '1050', duration: null } } }]
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        );
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await calcularRutaORS(-27.4511, -58.9867, -27.4514, -58.9790, 'AUTO');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(resultado.fuente).toBe('estimacion_local');
    });

    it('activa fallback local si ORS responde HTTP 200 con cuerpo no JSON (HTML)', async () => {
        vi.stubEnv('ORS_API_KEY', 'clave-prueba-heigit');
        const fetchMock = vi.fn().mockResolvedValue(
            new Response('<html><body>Gateway Error</body></html>', {
                status: 200,
                headers: { 'Content-Type': 'text/html' }
            })
        );
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await calcularRutaORS(-27.4511, -58.9867, -27.4514, -58.9790, 'AUTO');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(resultado.fuente).toBe('estimacion_local');
    });

    it('activa fallback local si fetch falla por error de red o timeout', async () => {
        vi.stubEnv('ORS_API_KEY', 'clave-prueba-heigit');
        const errorTimeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        const fetchMock = vi.fn().mockRejectedValue(errorTimeout);
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await calcularRutaORS(-27.4511, -58.9867, -27.4514, -58.9790, 'AUTO');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(resultado.fuente).toBe('estimacion_local');
        expect(resultado.eta_minutos).toBeGreaterThanOrEqual(1);
    });

    it('asegura ETA mínimo de 1 minuto en ORS para trayectos muy cortos y aplica factor 0.85 con moto en minúsculas', async () => {
        vi.stubEnv('ORS_API_KEY', 'clave-prueba-heigit');
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({ features: [{ properties: { summary: { distance: 50, duration: 10 } } }] }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({ features: [{ properties: { summary: { distance: 4000, duration: 600 } } }] }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } }
                )
            );
        vi.stubGlobal('fetch', fetchMock);

        const corta = await calcularRutaORS(-27.4511, -58.9867, -27.4512, -58.9866);
        const moto = await calcularRutaORS(-27.4511, -58.9867, -27.4368, -58.9698, 'moto');

        expect(corta).toMatchObject({
            distancia_estimada_km: 0.05,
            eta_minutos: 1,
            fuente: 'openrouteservice'
        });
        expect(moto).toMatchObject({
            distancia_estimada_km: 4,
            eta_minutos: 9,
            fuente: 'openrouteservice'
        });
    });
});

describe('Edge cases de geocodificarDireccionORS (src/mapas.ts)', () => {
    it('usa catálogo local sin llamar a fetch cuando no hay ORS_API_KEY', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('ORS_API_KEY', '   ');

        const utn = await geocodificarDireccionORS('  UTN  ');
        const aeropuerto = await geocodificarDireccionORS('Aeropuerto Resistencia');
        const plaza = await geocodificarDireccionORS('PLAZA 25 DE MAYO');

        expect(fetchMock).not.toHaveBeenCalled();
        expect(utn).toEqual([
            {
                latitud: -27.4514,
                longitud: -58.9790,
                etiqueta: 'UTN FRRe, French 414, Resistencia, Chaco, Argentina',
                confianza: 0.9
            }
        ]);
        expect(aeropuerto[0]).toMatchObject({ latitud: -27.4455, longitud: -59.0561, confianza: 0.9 });
        expect(plaza[0]).toMatchObject({ latitud: -27.4511, longitud: -58.9867, confianza: 0.9 });
    });

    it('devuelve fallback genérico con confianza 0.5 para direcciones fuera del catálogo local', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await geocodificarDireccionORS('Av. 9 de Julio 500', 'Corrientes', 'Argentina');

        expect(fetchMock).not.toHaveBeenCalled();
        expect(resultado).toEqual([
            {
                latitud: -27.4511,
                longitud: -58.9867,
                etiqueta: 'Av. 9 de Julio 500, Corrientes, Argentina',
                confianza: 0.5
            }
        ]);
    });

    it('activa fallback local si Pelias responde HTTP 200 con features vacío', async () => {
        vi.stubEnv('ORS_API_KEY', 'clave-prueba-heigit');
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            })
        );
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await geocodificarDireccionORS('French 414', 'Resistencia', 'Argentina');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(resultado[0]).toMatchObject({
            latitud: -27.4514,
            longitud: -58.9790,
            confianza: 0.9
        });
    });

    it('descarta features de Pelias sin coordenadas válidas y aplica defaults de etiqueta y confianza (0.85)', async () => {
        vi.stubEnv('ORS_API_KEY', 'clave-prueba-heigit');
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    features: [
                        { geometry: {}, properties: { label: 'Sin coordenadas' } },
                        { geometry: { coordinates: [-58.98] }, properties: { label: 'Coordenada incompleta' } },
                        { geometry: { coordinates: [-58.981, -27.452] }, properties: {} }
                    ]
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        );
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await geocodificarDireccionORS('Av. Alberdi 123', 'Resistencia', 'Argentina');

        expect(resultado).toEqual([
            {
                latitud: -27.452,
                longitud: -58.981,
                etiqueta: 'Av. Alberdi 123, Resistencia, Argentina',
                confianza: 0.85
            }
        ]);
    });

    it('activa fallback local si fetch hacia Pelias falla por error de red y codifica caracteres especiales en la URL', async () => {
        vi.stubEnv('ORS_API_KEY', 'clave-prueba-heigit');
        const fetchMock = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
        vi.stubGlobal('fetch', fetchMock);

        const resultado = await geocodificarDireccionORS('Av. 9 de Julio & Güemes #123', 'Resistencia', 'Argentina');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [urlLlamada] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(urlLlamada).toContain(
            encodeURIComponent('Av. 9 de Julio & Güemes #123, Resistencia, Argentina')
        );
        expect(resultado[0]).toMatchObject({
            latitud: -27.4511,
            longitud: -58.9867,
            confianza: 0.5
        });
    });
});

describe('Edge cases HTTP de /api/v1/rutas/estimacion y /api/v1/geocodificaciones', () => {
    it.each([
        {
            caso: 'falta destino_longitud',
            query: { origen_latitud: -27.45, origen_longitud: -58.98, destino_latitud: -27.44 }
        },
        {
            caso: 'origen_longitud fuera de rango (-181)',
            query: { origen_latitud: -27.45, origen_longitud: -181, destino_latitud: -27.44, destino_longitud: -58.97 }
        },
        {
            caso: 'destino_latitud fuera de rango (-91)',
            query: { origen_latitud: -27.45, origen_longitud: -58.98, destino_latitud: -91, destino_longitud: -58.97 }
        },
        {
            caso: 'destino_longitud fuera de rango (181)',
            query: { origen_latitud: -27.45, origen_longitud: -58.98, destino_latitud: -27.44, destino_longitud: 181 }
        },
        {
            caso: 'coordenada no numérica',
            query: { origen_latitud: 'no-numero', origen_longitud: -58.98, destino_latitud: -27.44, destino_longitud: -58.97 }
        }
    ])('GET /api/v1/rutas/estimacion responde 400 RFC 7807 si $caso', async ({ query }) => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app).get('/api/v1/rutas/estimacion').query(query);

        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toContain('application/problem+json');
        expect(res.body).toMatchObject({
            status: 400,
            title: 'Coordenadas de origen o destino inválidas'
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('GET /api/v1/rutas/estimacion acepta coordenadas límite (-90/-180 a 90/180) sin tipo_vehiculo', async () => {
        const res = await request(app).get('/api/v1/rutas/estimacion').query({
            origen_latitud: -90,
            origen_longitud: -180,
            destino_latitud: 90,
            destino_longitud: 180
        });

        expect(res.status).toBe(200);
        expect(res.body.fuente).toBe('estimacion_local');
        expect(res.body.distancia_estimada_km).toBeGreaterThan(0);
        expect(res.body.eta_minutos).toBeGreaterThanOrEqual(1);
    });

    it('POST /api/v1/geocodificaciones responde 400 RFC 7807 si falta el campo direccion', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app).post('/api/v1/geocodificaciones').send({ localidad: 'Resistencia' });

        expect(res.status).toBe(400);
        expect(res.headers['content-type']).toContain('application/problem+json');
        expect(res.body).toMatchObject({
            status: 400,
            type: '/errores/direccion-invalida',
            title: 'Dirección requerida'
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('POST /api/v1/geocodificaciones aplica localidad=Resistencia y pais=Argentina por defecto en fallback', async () => {
        const res = await request(app).post('/api/v1/geocodificaciones').send({ direccion: 'Calle Falsa 123' });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            coincidencias: [
                {
                    latitud: -27.4511,
                    longitud: -58.9867,
                    etiqueta: 'Calle Falsa 123, Resistencia, Argentina',
                    confianza: 0.5
                }
            ]
        });
    });
});