import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from 'supertest';
import { SignJWT } from 'jose';

// Mock de Redis: estos tests solo prueban la autenticación
vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return { geosearch: vi.fn().mockResolvedValue([]), ping: vi.fn().mockResolvedValue('PONG') };
    })
}));

import { app } from '../src/index.js';

const SECRETO = 'secreto-de-prueba-con-al-menos-32-caracteres';
// La ruta exige las 4 coordenadas (si faltan responde 400 antes de calcular nada): Plaza 25 de Mayo -> UTN FRRe
const RUTA =
    '/api/v1/rutas/estimacion' +
    '?origen_latitud=-27.4511&origen_longitud=-58.9867&destino_latitud=-27.4514&destino_longitud=-58.9790';

// Firma un token como lo haría M1
async function crearToken(opciones: { secreto?: string; vence?: string; emisor?: string } = {}) {
    let jwt = new SignJWT({ modulo: 'M5' })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject('m5-solicitudes')
        .setIssuedAt()
        .setExpirationTime(opciones.vence ?? '5m');
    if (opciones.emisor) jwt = jwt.setIssuer(opciones.emisor);
    return jwt.sign(new TextEncoder().encode(opciones.secreto ?? SECRETO));
}

describe('Autenticación JWT', () => {
    // Estos tests definen su propia configuración JWT y no dependen del .env de nadie:
    // se limpia todo lo que pueda venir de la terminal o del sistema para que el resultado sea el mismo en cualquier PC.
    const VARIABLES_JWT = ['JWT_SECRETO', 'JWT_JWKS_URL', 'JWT_EMISOR', 'JWT_AUDIENCIA'];

    beforeEach(() => {
        for (const nombre of VARIABLES_JWT) delete process.env[nombre];
        // Sin clave de ORS la ruta usa el cálculo local: no sale a internet ni gasta cuota de HeiGIT
        vi.stubEnv('ORS_API_KEY', '');
    });

    afterEach(() => {
        for (const nombre of VARIABLES_JWT) delete process.env[nombre];
        vi.unstubAllEnvs();
    });

    describe('sin configurar (JWT_SECRETO vacío)', () => {
        it('deja pasar las consultas sin token', async () => {
            const respuesta = await request(app).get(RUTA);
            expect(respuesta.status).toBe(200);
        });
    });

    describe('configurada con JWT_SECRETO', () => {
        beforeEach(() => {
            process.env.JWT_SECRETO = SECRETO;
        });

        it('rechaza con 401 si falta el token', async () => {
            const respuesta = await request(app).get(RUTA);

            expect(respuesta.status).toBe(401);
            expect(respuesta.headers['www-authenticate']).toBe('Bearer');
            expect(respuesta.headers['content-type']).toContain('application/problem+json');
            expect(respuesta.body).toMatchObject({
                status: 401,
                title: 'No autenticado',
                detail: 'Falta el token de acceso (Authorization: Bearer <JWT>).'
            });
        });

        it('rechaza con 401 si el encabezado no es Bearer', async () => {
            const respuesta = await request(app).get(RUTA).set('Authorization', 'Basic dXN1YXJpbzpjbGF2ZQ==');
            expect(respuesta.status).toBe(401);
        });

        it('rechaza con 401 un token firmado con otra clave', async () => {
            const token = await crearToken({ secreto: 'otra-clave-que-no-es-la-de-m1-xxxxxxxxx' });
            const respuesta = await request(app).get(RUTA).set('Authorization', `Bearer ${token}`);

            expect(respuesta.status).toBe(401);
            expect(respuesta.body.detail).toBe('El token de acceso no es válido o venció.');
        });

        it('rechaza con 401 un token vencido', async () => {
            const token = await crearToken({ vence: '1s ago' });
            const respuesta = await request(app).get(RUTA).set('Authorization', `Bearer ${token}`);
            expect(respuesta.status).toBe(401);
        });

        it('rechaza con 401 un texto que no es un JWT', async () => {
            const respuesta = await request(app).get(RUTA).set('Authorization', 'Bearer cualquier-cosa');
            expect(respuesta.status).toBe(401);
        });

        it('acepta un token válido', async () => {
            const token = await crearToken();
            const respuesta = await request(app).get(RUTA).set('Authorization', `Bearer ${token}`);
            expect(respuesta.status).toBe(200);
        });

        it('rechaza un token de otro emisor si JWT_EMISOR está configurado', async () => {
            process.env.JWT_EMISOR = 'm1-autenticacion';

            const ajeno = await crearToken({ emisor: 'otro-sistema' });
            const rechazado = await request(app).get(RUTA).set('Authorization', `Bearer ${ajeno}`);
            expect(rechazado.status).toBe(401);

            const deM1 = await crearToken({ emisor: 'm1-autenticacion' });
            const aceptado = await request(app).get(RUTA).set('Authorization', `Bearer ${deM1}`);
            expect(aceptado.status).toBe(200);
        });

        it('no exige token en los endpoints de salud', async () => {
            const live = await request(app).get('/health/live');
            const ready = await request(app).get('/health/ready');

            expect(live.status).toBe(200);
            expect(ready.status).toBe(200);
        });

        it('el 401 conserva el X-Request-Id para poder rastrear el pedido', async () => {
            const respuesta = await request(app).get(RUTA).set('X-Request-Id', 'pedido-sin-token');

            expect(respuesta.status).toBe(401);
            expect(respuesta.headers['x-request-id']).toBe('pedido-sin-token');
            expect(respuesta.body.trace_id).toBe('pedido-sin-token');
        });
    });
});
