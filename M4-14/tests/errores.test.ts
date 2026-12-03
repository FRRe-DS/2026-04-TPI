import { describe, it, expect, vi } from "vitest";
import request from 'supertest';
import express from 'express';
import { requestId } from '../src/middleware/requestId.js';
import { notFoundHandler, errorHandler } from '../src/errors/problem.js';

// Mock de Redis para poder importar la app sin conexiones reales
vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return {};
    })
}));

import { app } from '../src/index.js';

// App mínima para provocar un error inesperado y ver qué hace el middleware global
function appConError(error: unknown) {
    const prueba = express();
    prueba.use(requestId);
    prueba.get('/explota', () => {
        throw error;
    });
    prueba.use(notFoundHandler);
    prueba.use(errorHandler);
    return prueba;
}

describe('Middleware global de errores (RFC 7807)', () => {
    describe('ruta inexistente', () => {
        it('devuelve 404 con formato Problem Details', async () => {
            const respuesta = await request(app).get('/api/v1/no-existe');

            expect(respuesta.status).toBe(404);
            expect(respuesta.headers['content-type']).toContain('application/problem+json');
            expect(respuesta.body).toMatchObject({
                type: 'about:blank',
                title: 'Recurso no encontrado',
                status: 404,
                detail: 'La ruta solicitada no existe.',
                instance: '/api/v1/no-existe'
            });
        });

        it('no incluye la query string en "instance" (puede traer coordenadas)', async () => {
            const respuesta = await request(app).get('/api/v1/no-existe?latitud=-27.45&longitud=-58.98');

            expect(respuesta.status).toBe(404);
            expect(respuesta.body.instance).toBe('/api/v1/no-existe');
        });

        it('el trace_id coincide con el X-Request-Id de la respuesta', async () => {
            const respuesta = await request(app).get('/api/v1/no-existe').set('X-Request-Id', 'pedido-404');

            expect(respuesta.headers['x-request-id']).toBe('pedido-404');
            expect(respuesta.body.trace_id).toBe('pedido-404');
        });
    });

    describe('JSON mal formado', () => {
        it('devuelve 400 en lugar de un error interno', async () => {
            const respuesta = await request(app)
                .put('/api/v1/conductores/1/ubicacion')
                .set('Content-Type', 'application/json')
                .send('{"latitud": -27.45,');

            expect(respuesta.status).toBe(400);
            expect(respuesta.headers['content-type']).toContain('application/problem+json');
            expect(respuesta.body).toMatchObject({
                status: 400,
                title: 'Solicitud inválida',
                detail: 'El cuerpo de la petición no es un JSON válido.'
            });
        });
    });

    describe('error inesperado', () => {
        it('devuelve 500 genérico sin exponer el mensaje ni el stack', async () => {
            const consola = vi.spyOn(console, 'error').mockImplementation(() => {});
            const error = new TypeError("Cannot read properties of undefined (reading 'lat')");

            const respuesta = await request(appConError(error)).get('/explota');

            expect(respuesta.status).toBe(500);
            expect(respuesta.headers['content-type']).toContain('application/problem+json');
            expect(respuesta.body).toMatchObject({
                status: 500,
                title: 'Error interno',
                detail: 'Ocurrió un error inesperado.'
            });

            // El detalle técnico no le llega al cliente...
            const texto = JSON.stringify(respuesta.body);
            expect(texto).not.toContain('Cannot read properties');
            expect(texto).not.toContain('.ts:');

            // ...pero sí queda en el log, con el ID de la solicitud
            expect(consola).toHaveBeenCalledTimes(1);
            const log = JSON.parse(consola.mock.calls[0][0] as string);
            expect(log).toMatchObject({
                level: 'error',
                trace_id: respuesta.headers['x-request-id'],
                path: '/explota',
                message: "Cannot read properties of undefined (reading 'lat')"
            });

            consola.mockRestore();
        });

        it('también responde 500 si lo que se lanza no es un Error', async () => {
            const consola = vi.spyOn(console, 'error').mockImplementation(() => {});

            const respuesta = await request(appConError('algo raro')).get('/explota');

            expect(respuesta.status).toBe(500);
            expect(respuesta.body.title).toBe('Error interno');

            consola.mockRestore();
        });
    });
});