import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from 'supertest';

// Mock de Redis, estos tests solo prueban rutas y geocodificación (no usan Redis)
vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return {};
    })
}));

import { app } from '../src/index.js';

// Helper que fabrica una respuesta con el formato GeoJSON real de HeiGIT / ORS
function crearRespuestaORS(distanciaMetros: number, duracionSegundos: number) {
    return new Response(
        JSON.stringify({
            type: 'FeatureCollection',
            features: [
                {
                    type: 'Feature',
                    properties: {
                        summary: {
                            distance: distanciaMetros,
                            duration: duracionSegundos
                        }
                    }
                }
            ]
        }),
        {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        }
    );
}

describe('Integración OpenRouteService (HeiGIT) - Rutas de Resistencia', () => {
    const envOriginal = process.env.ORS_API_KEY;

    beforeEach(() => {
        process.env.ORS_API_KEY = 'clave-prueba-heigit';
    });

    afterEach(() => {
        process.env.ORS_API_KEY = envOriginal;
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('Prueba 1: Ruta corta Plaza 25 de Mayo -> UTN FRRe (AUTO) devuelve 200, 1.05 km y 3 min', async () => {
        const fetchMock = vi.fn().mockResolvedValue(crearRespuestaORS(1050, 150));
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .get('/api/v1/rutas/estimacion')
            .query({
                origen_latitud: -27.4511,
                origen_longitud: -58.9867,
                destino_latitud: -27.4514,
                destino_longitud: -58.9790,
                tipo_vehiculo: 'AUTO'
            });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            distancia_estimada_km: 1.05,
            eta_minutos: 3,
            fuente: 'openrouteservice'
        });

        // Verifica que llame al dominio vigente de HeiGIT y en orden longitud,latitud
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [urlLlamada, opciones] = fetchMock.mock.calls[0];
        expect(urlLlamada).toBe(
            'https://api.heigit.org/openrouteservice/v2/directions/driving-car?start=-58.9867,-27.4511&end=-58.979,-27.4514'
        );
        expect(opciones.headers.Authorization).toBe('clave-prueba-heigit');
    });

    it('Prueba 2: Ruta media Plaza 25 de Mayo -> Shopping Sarmiento (AUTO) devuelve 200, 2.75 km y 6 min', async () => {
        const fetchMock = vi.fn().mockResolvedValue(crearRespuestaORS(2750, 340));
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .get('/api/v1/rutas/estimacion')
            .query({
                origen_latitud: -27.4511,
                origen_longitud: -58.9867,
                destino_latitud: -27.4368,
                destino_longitud: -58.9698,
                tipo_vehiculo: 'AUTO'
            });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            distancia_estimada_km: 2.75,
            eta_minutos: 6,
            fuente: 'openrouteservice'
        });
    });

    it('Prueba 3: Misma ruta Plaza 25 de Mayo -> Shopping Sarmiento en MOTO reduce ETA a 5 min', async () => {
        const fetchMock = vi.fn().mockResolvedValue(crearRespuestaORS(2750, 340));
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .get('/api/v1/rutas/estimacion')
            .query({
                origen_latitud: -27.4511,
                origen_longitud: -58.9867,
                destino_latitud: -27.4368,
                destino_longitud: -58.9698,
                tipo_vehiculo: 'MOTO'
            });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            distancia_estimada_km: 2.75,
            eta_minutos: 5,
            fuente: 'openrouteservice'
        });
    });

    it('Prueba 4: Ruta larga Plaza 25 de Mayo -> Aeropuerto Resistencia (AUTO) devuelve 200, 8.92 km y 14 min', async () => {
        const fetchMock = vi.fn().mockResolvedValue(crearRespuestaORS(8920, 810));
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .get('/api/v1/rutas/estimacion')
            .query({
                origen_latitud: -27.4511,
                origen_longitud: -58.9867,
                destino_latitud: -27.4455,
                destino_longitud: -59.0561,
                tipo_vehiculo: 'AUTO'
            });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            distancia_estimada_km: 8.92,
            eta_minutos: 14,
            fuente: 'openrouteservice'
        });
    });

    it('Prueba 5: Si HeiGIT responde HTTP 503, activa fallback local y devuelve 200, 0.99 km y 2 min', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response('Service Unavailable', { status: 503 }));
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .get('/api/v1/rutas/estimacion')
            .query({
                origen_latitud: -27.4511,
                origen_longitud: -58.9867,
                destino_latitud: -27.4514,
                destino_longitud: -58.9790,
                tipo_vehiculo: 'AUTO'
            });

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            distancia_estimada_km: 0.99,
            eta_minutos: 2,
            fuente: 'estimacion_local'
        });
    });

    it('Prueba 6: Coordenadas inválidas devuelven 400 Bad Request sin llamar a HeiGIT', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .get('/api/v1/rutas/estimacion')
            .query({
                origen_latitud: 999,
                origen_longitud: -58.9867,
                destino_latitud: -27.4514,
                destino_longitud: -58.9790
            });

        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
            status: 400,
            title: 'Coordenadas de origen o destino inválidas'
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

function crearRespuestaPelias(latitud: number, longitud: number, label: string, confidence = 0.92) {
    return new Response(
        JSON.stringify({
            type: 'FeatureCollection',
            features: [
                {
                    type: 'Feature',
                    geometry: { coordinates: [longitud, latitud] },
                    properties: { label, confidence }
                }
            ]
        }),
        {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        }
    );
}

describe('Geocodificación Pelias (HeiGIT) - Direcciones de Resistencia', () => {
    const envOriginal = process.env.ORS_API_KEY;

    beforeEach(() => {
        process.env.ORS_API_KEY = 'clave-prueba-heigit';
    });

    afterEach(() => {
        process.env.ORS_API_KEY = envOriginal;
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('Prueba G1: Geocodifica "French 414" vía Pelias (HeiGIT) y devuelve 200 con coordenadas', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValue(
                crearRespuestaPelias(-27.4514, -58.979, 'French 414, Resistencia, Chaco, Argentina', 0.92)
            );
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .post('/api/v1/geocodificaciones')
            .send({
                direccion: 'French 414',
                localidad: 'Resistencia',
                pais: 'Argentina'
            });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            coincidencias: [
                {
                    latitud: -27.4514,
                    longitud: -58.979,
                    etiqueta: 'French 414, Resistencia, Chaco, Argentina',
                    confianza: 0.92
                }
            ]
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [urlLlamada, opciones] = fetchMock.mock.calls[0];
        expect(urlLlamada).toContain('https://api.heigit.org/pelias/v1/search?text=');
        expect(opciones.headers.Authorization).toBe('clave-prueba-heigit');
    });

    it('Prueba G2: Si Pelias devuelve HTTP 503, resuelve "Shopping Sarmiento" con catálogo local', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response('Service Unavailable', { status: 503 }));
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .post('/api/v1/geocodificaciones')
            .send({ direccion: 'Shopping Sarmiento' });

        expect(res.status).toBe(200);
        expect(res.body.coincidencias[0]).toMatchObject({
            latitud: -27.4368,
            longitud: -58.9698,
            confianza: 0.9
        });
    });

    it('Prueba G3: Dirección vacía devuelve 400 Bad Request sin llamar a HeiGIT', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const res = await request(app)
            .post('/api/v1/geocodificaciones')
            .send({ direccion: '   ' });

        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
            status: 400,
            title: 'Dirección requerida'
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});