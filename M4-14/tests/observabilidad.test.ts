import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// LOG_DIR se define antes de importar la app: el módulo de observabilidad lo lee al cargarse.
// Sin OTEL_EXPORTER_OTLP_ENDPOINT el SDK no arranca, pero los logs a archivo sí.
const { directorioLogs } = await vi.hoisted(async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const ruta = await import('node:path');
    const directorio = fs.mkdtempSync(ruta.join(os.tmpdir(), 'm4-logs-'));
    process.env.LOG_DIR = directorio;
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    return { directorioLogs: directorio };
});

const { redisMock, pipelineMock } = vi.hoisted(() => {
    const pipelineMock = {
        exists: vi.fn(),
        geopos: vi.fn(),
        exec: vi.fn()
    };
    return {
        pipelineMock,
        redisMock: {
            eval: vi.fn(),
            set: vi.fn(),
            get: vi.fn(),
            del: vi.fn(),
            srem: vi.fn(),
            smembers: vi.fn(),
            pipeline: vi.fn(() => pipelineMock),
            ping: vi.fn()
        }
    };
});

vi.mock('ioredis', () => ({
    Redis: vi.fn(function () {
        return redisMock;
    })
}));

import { app } from '../src/index.js';
import { cerrarObservabilidad, trazarRedis } from '../src/observabilidad.js';

const archivoLog = join(directorioLogs, 'app.log');

async function lineasDelLog(): Promise<Array<Record<string, any>>> {
    // La escritura es asíncrona y en cola: cerrarObservabilidad espera a que termine.
    await cerrarObservabilidad();
    if (!existsSync(archivoLog)) return [];
    return readFileSync(archivoLog, 'utf8').trim().split('\n').map(linea => JSON.parse(linea));
}

beforeEach(() => {
    vi.clearAllMocks();
    redisMock.pipeline.mockImplementation(() => pipelineMock);
});

describe('POST /api/v1/conductores/:conductor_id/reserva', () => {
    // La reserva corre dentro de un script Lua en Redis (redisClient.eval).
    // Estos tests simulan lo que devuelve el script: [código HTTP, código interno, JSON de respuesta]
    // y verifican que la API lo traduzca bien. El script en sí se prueba contra un Redis real.
    const ruta = '/api/v1/conductores/7/reserva';

    function pedir(estado_temporal: string, clave = 'clave-1') {
        return request(app)
            .post(ruta)
            .set('Idempotency-Key', clave)
            .send({ estado_temporal, solicitud_id: 's1' });
    }

    function respuestaDelScript(codigoHttp: string, codigo: string, estado_temporal: string, idempotente = false) {
        return [codigoHttp, codigo, JSON.stringify({
            conductor_id: '7', solicitud_id: 's1', estado_temporal,
            actualizado_en: '2026-12-01T00:00:00.000Z', idempotente
        })];
    }

    it('crea la reserva y responde 201', async () => {
        redisMock.eval.mockResolvedValue(respuestaDelScript('201', 'CREATED', 'RESERVADO'));

        const respuesta = await pedir('RESERVADO');

        expect(respuesta.status).toBe(201);
        expect(respuesta.body.estado_temporal).toBe('RESERVADO');
        // Argumentos de eval: [script, cantidad de claves, clave de idempotencia, clave de la reserva, ...]
        const args = redisMock.eval.mock.calls[0];
        expect(args[2]).toBe('idempotencia:clave-1');
        expect(args[3]).toBe('conductor:7:reserva');
    });

    it('acepta repetir la reserva del mismo titular (200 idempotente)', async () => {
        redisMock.eval.mockResolvedValue(respuestaDelScript('200', 'ALREADY_RESERVED', 'RESERVADO', true));

        const respuesta = await pedir('RESERVADO');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.idempotente).toBe(true);
    });

    it('devuelve 409 si otra solicitud ya reservó', async () => {
        redisMock.eval.mockResolvedValue(['409', 'CONDUCTOR_RESERVADO', '']);

        const respuesta = await pedir('RESERVADO');

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.code).toBe('CONDUCTOR_RESERVADO');
    });

    it('libera la reserva del mismo titular', async () => {
        redisMock.eval.mockResolvedValue(respuestaDelScript('200', 'RELEASED', 'LIBERADO'));

        const respuesta = await pedir('LIBERADO');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.estado_temporal).toBe('LIBERADO');
    });

    it('devuelve 409 si otra solicitud intenta liberar', async () => {
        redisMock.eval.mockResolvedValue(['409', 'SOLICITUD_NO_COINCIDE', '']);

        const respuesta = await pedir('LIBERADO');

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.code).toBe('SOLICITUD_NO_COINCIDE');
    });

    it('devuelve 400 si falta el header Idempotency-Key, sin tocar Redis', async () => {
        const respuesta = await request(app).post(ruta).send({ estado_temporal: 'RESERVADO', solicitud_id: 's1' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.code).toBe('IDEMPOTENCY_KEY_REQUERIDA');
        expect(redisMock.eval).not.toHaveBeenCalled();
    });

    it('devuelve 422 si la misma Idempotency-Key se reutiliza con otro pedido', async () => {
        redisMock.eval.mockResolvedValue(['422', 'IDEMPOTENCY_PAYLOAD_MISMATCH', '']);

        const respuesta = await pedir('RESERVADO');

        expect(respuesta.status).toBe(422);
        expect(respuesta.body.code).toBe('IDEMPOTENCY_PAYLOAD_MISMATCH');
    });

    it('devuelve 500 si falla Redis', async () => {
        redisMock.eval.mockRejectedValue(new Error('redis caído'));

        const respuesta = await pedir('RESERVADO');

        expect(respuesta.status).toBe(500);
    });
});

describe('GET /api/v1/conductores', () => {
    it('devuelve lista vacía si no hay disponibles', async () => {
        redisMock.smembers.mockResolvedValue([]);

        const respuesta = await request(app).get('/api/v1/conductores');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.conductores).toEqual([]);
        expect(redisMock.pipeline).not.toHaveBeenCalled();
    });

    it('devuelve solo los activos, sin reserva y con ubicación', async () => {
        redisMock.smembers.mockImplementation(async (clave: string) => clave.endsWith('AUTO') ? ['1', '2'] : ['3']);
        pipelineMock.exec.mockResolvedValue([
            [null, 1], [null, 0], [null, [['-58.98', '-27.45']]], // 1: activo y libre
            [null, 1], [null, 1], [null, [['-58.99', '-27.46']]], // 2: reservado
            [null, 1], [null, 0], [null, [null]]                  // 3: sin ubicación
        ]);

        const respuesta = await request(app).get('/api/v1/conductores');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.conductores).toEqual([
            { conductor_id: '1', tipo_vehiculo: 'AUTO', longitud: -58.98, latitud: -27.45 }
        ]);
    });

    it('devuelve 500 si falla Redis', async () => {
        redisMock.smembers.mockRejectedValue(new Error('redis caído'));

        const respuesta = await request(app).get('/api/v1/conductores');

        expect(respuesta.status).toBe(500);
    });
});

describe('Salud', () => {
    it('live responde UP', async () => {
        const respuesta = await request(app).get('/health/live');
        expect(respuesta.body.status).toBe('UP');
    });

    it('ready responde READY si Redis contesta', async () => {
        redisMock.ping.mockResolvedValue('PONG');
        const respuesta = await request(app).get('/health/ready');
        expect(respuesta.status).toBe(200);
    });

    it('ready responde 503 si Redis no contesta', async () => {
        redisMock.ping.mockRejectedValue(new Error('sin conexión'));
        const respuesta = await request(app).get('/health/ready');
        expect(respuesta.status).toBe(503);
    });
});

describe('Observabilidad', () => {
    it('genera un X-Request-ID si no llega uno', async () => {
        const respuesta = await request(app).get('/health/live');
        expect(respuesta.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('conserva un X-Request-ID válido y descarta uno inválido', async () => {
        const valido = await request(app).get('/health/live').set('X-Request-ID', 'pedido-123');
        expect(valido.headers['x-request-id']).toBe('pedido-123');

        const invalido = await request(app).get('/health/live').set('X-Request-ID', 'no válido <script>');
        expect(invalido.headers['x-request-id']).not.toBe('no válido <script>');
    });

    it('el X-Request-ID que recibe el cliente es el mismo que queda en los logs', async () => {
        // Sin X-Request-ID entrante, M4 genera uno: tiene que ser el mismo en la respuesta y en los logs
        const respuesta = await request(app).get('/api/v1/rutas/estimacion');
        const id = respuesta.headers['x-request-id'];

        const final = (await lineasDelLog()).find(linea => linea.message === 'Petición HTTP finalizada' && linea.request_id === id);
        expect(final).toBeDefined();
    });

    it('escribe en el archivo el pedido y los logs de la app con el mismo ID de solicitud', async () => {
        redisMock.smembers.mockRejectedValue(new Error('redis caído'));

        await request(app).get('/api/v1/conductores').set('X-Request-ID', 'pedido-con-error');

        const delPedido = (await lineasDelLog()).filter(linea => linea.request_id === 'pedido-con-error');
        // El middleware de errores (logError) registra el mensaje del error original
        const error = delPedido.find(linea => linea.level === 'ERROR' && linea.message.includes('redis caído'));
        const final = delPedido.find(linea => linea.message === 'Petición HTTP finalizada');

        expect(error).toMatchObject({ level: 'ERROR', service: 'm4-g14', trace_id: 'pedido-con-error' });
        expect(error?.message).toContain('redis caído');
        expect(final).toMatchObject({ level: 'ERROR', http_route: '/api/v1/conductores', http_status_code: 500 });
    });

    it('el envoltorio de Redis devuelve el resultado sin el SDK activo', async () => {
        await expect(trazarRedis('GET', async () => 'valor')).resolves.toBe('valor');
    });
});