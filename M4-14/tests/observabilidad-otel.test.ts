import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { metrics, trace } from '@opentelemetry/api';

// Pruebas con OpenTelemetry encendido. Los exportadores OTLP se reemplazan por unos que guardan
// en memoria lo exportado, así se puede comprobar qué trazas y métricas genera la app sin red.
const { directorioLogs, limiteArchivo } = await vi.hoisted(async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const ruta = await import('node:path');
    const directorio = fs.mkdtempSync(ruta.join(os.tmpdir(), 'm4-otel-'));
    // Un app.log que ya está en el límite de 10 MB: la primera línea nueva tiene que rotarlo.
    const limite = 10 * 1024 * 1024;
    const archivo = ruta.join(directorio, 'app.log');
    fs.writeFileSync(archivo, '');
    fs.truncateSync(archivo, limite);
    process.env.LOG_DIR = directorio;
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:4318';
    // El lector de métricas solo exporta cuando la prueba lo pide.
    process.env.OTEL_METRIC_EXPORT_INTERVAL = '3600000';
    delete process.env.OTEL_SDK_DISABLED;
    delete process.env.OTEL_SERVICE_NAME;
    // Sin clave de ORS la ruta de estimación usa el cálculo local: no sale a internet
    delete process.env.ORS_API_KEY;
    return { directorioLogs: directorio, limiteArchivo: limite };
});

const { spansExportados, metricasExportadas } = vi.hoisted(() => ({
    spansExportados: [] as any[],
    metricasExportadas: [] as any[]
}));

vi.mock('@opentelemetry/exporter-trace-otlp-proto', () => ({
    OTLPTraceExporter: class {
        export(spans: any[], listo: (resultado: { code: number }) => void) {
            spansExportados.push(...spans);
            listo({ code: 0 });
        }
        forceFlush() { return Promise.resolve(); }
        shutdown() { return Promise.resolve(); }
    }
}));

vi.mock('@opentelemetry/exporter-metrics-otlp-proto', () => ({
    OTLPMetricExporter: class {
        export(datos: any, listo: (resultado: { code: number }) => void) {
            metricasExportadas.push(datos);
            listo({ code: 0 });
        }
        forceFlush() { return Promise.resolve(); }
        shutdown() { return Promise.resolve(); }
    }
}));

// appendFile real, pero se puede hacer fallar una vez para probar el manejo del error.
vi.mock('node:fs/promises', async importOriginal => {
    const real = await importOriginal<typeof import('node:fs/promises')>();
    return { ...real, appendFile: vi.fn(real.appendFile) };
});

const { redisMock } = vi.hoisted(() => {
    // Transacción de Redis (multi): los comandos se encadenan y exec los confirma todos juntos
    const transaccion: any = {};
    transaccion.hset = vi.fn(() => transaccion);
    transaccion.expire = vi.fn(() => transaccion);
    transaccion.geoadd = vi.fn(() => transaccion);
    transaccion.exec = vi.fn(async () => [[null, 1], [null, 1], [null, 1]]);

    return {
        redisMock: {
            hset: vi.fn(), hgetall: vi.fn(), geoadd: vi.fn(), set: vi.fn(), get: vi.fn(), del: vi.fn(),
            sadd: vi.fn(), srem: vi.fn(), geosearch: vi.fn(), exists: vi.fn(), sismember: vi.fn(),
            smembers: vi.fn(), ping: vi.fn(),
            eval: vi.fn(),
            multi: vi.fn(() => transaccion)
        }
    };
});

vi.mock('ioredis', () => ({ Redis: vi.fn(function () { return redisMock; }) }));

import { appendFile } from 'node:fs/promises';
import { app } from '../src/index.js';
import { cerrarObservabilidad, trazarRedis } from '../src/observabilidad.js';

const archivoLog = join(directorioLogs, 'app.log');
// La estimación exige las 4 coordenadas (si faltan responde 400): Plaza 25 de Mayo -> UTN FRRe
const RUTA_ESTIMACION =
    '/api/v1/rutas/estimacion' +
    '?origen_latitud=-27.4511&origen_longitud=-58.9867&destino_latitud=-27.4514&destino_longitud=-58.9790';
const ERROR = 2; // SpanStatusCode.ERROR
const SERVER = 1; // SpanKind.SERVER

async function exportarTrazas(): Promise<void> {
    await (trace.getTracerProvider() as any).getDelegate().forceFlush();
}

function spansDelPedido(requestId: string): any[] {
    const servidor = spansExportados.find(s => s.attributes['m4.request_id'] === requestId);
    if (!servidor) return [];
    const traceId = servidor.spanContext().traceId;
    return spansExportados.filter(s => s.spanContext().traceId === traceId);
}

function idPadre(span: any): string | undefined {
    return span.parentSpanContext?.spanId ?? span.parentSpanId;
}

async function lineasDelLog(): Promise<Array<Record<string, any>>> {
    // Espera a que se vacíe la cola de escritura del log.
    await new Promise(resolve => setTimeout(resolve, 50));
    return readFileSync(archivoLog, 'utf8').trim().split('\n').map(linea => JSON.parse(linea));
}

beforeEach(() => {
    vi.clearAllMocks();
});

afterAll(async () => {
    await cerrarObservabilidad();
});

describe('Logs a archivo', () => {
    // Va primero: es la primera escritura del proceso, la que encuentra el archivo lleno.
    it('rota app.log al superar los 10 MB', async () => {
        await request(app).get(RUTA_ESTIMACION).set('X-Request-ID', 'rotacion');
        const lineas = await lineasDelLog();

        expect(statSync(archivoLog + '.1').size).toBe(limiteArchivo);
        expect(lineas.some(linea => linea.request_id === 'rotacion')).toBe(true);
        expect(statSync(archivoLog).size).toBeLessThan(limiteArchivo);
    });

    it('si falla una escritura, la API responde igual y las siguientes se escriben', async () => {
        vi.mocked(appendFile).mockRejectedValueOnce(Object.assign(new Error('disco lleno'), { code: 'ENOSPC' }));

        const conFalla = await request(app).get(RUTA_ESTIMACION).set('X-Request-ID', 'escritura-fallida');
        expect(conFalla.status).toBe(200);
        await lineasDelLog();

        await request(app).get(RUTA_ESTIMACION).set('X-Request-ID', 'escritura-posterior');
        const lineas = await lineasDelLog();

        expect(lineas.some(linea => linea.request_id === 'escritura-fallida')).toBe(false);
        expect(lineas.some(linea => linea.request_id === 'escritura-posterior')).toBe(true);
    });
});

describe('Trazas', () => {
    it('estado operativo: span HTTP con los comandos de Redis como hijos', async () => {
        redisMock.hgetall.mockResolvedValue({});
        redisMock.hset.mockResolvedValue(5);

        await request(app)
            .put('/api/v1/conductores/5/estado-operativo')
            .set('X-Request-ID', 'traza-estado')
            .send({ event_id: '018f1f20-a128-739e-8af1-4caa35108a91', connected: true, available: true });
        await exportarTrazas();

        const spans = spansDelPedido('traza-estado');
        const servidor = spans.find(s => s.kind === SERVER);
        const lectura = spans.find(s => s.name === 'HGETALL');
        const escritura = spans.find(s => s.name === 'HSET');

        expect(servidor.name).toBe('PUT /api/v1/conductores/:conductor_id/estado-operativo');
        // Primera proyección operativa del conductor: 201
        expect(servidor.attributes).toMatchObject({ 'http.status_code': 201, 'http.method': 'PUT' });
        expect(lectura.attributes).toMatchObject({ 'db.system': 'redis', 'db.operation': 'HGETALL' });
        expect(escritura.attributes).toMatchObject({ 'db.system': 'redis', 'db.operation': 'HSET' });
        expect(idPadre(lectura)).toBe(servidor.spanContext().spanId);
        expect(idPadre(escritura)).toBe(servidor.spanContext().spanId);
        // Ya no consulta PostgreSQL
        expect(spans.find(s => s.name === 'SELECT m4.conductor')).toBeUndefined();
    });

    it('marca con error el span de Redis que falla y el span HTTP con 500', async () => {
        redisMock.smembers.mockRejectedValue(new Error('redis caído'));

        await request(app).get('/api/v1/conductores').set('X-Request-ID', 'traza-error');
        await exportarTrazas();

        const spans = spansDelPedido('traza-error');
        const servidor = spans.find(s => s.kind === SERVER);
        const redis = spans.filter(s => s.name === 'SMEMBERS');

        expect(servidor.status.code).toBe(ERROR);
        expect(servidor.attributes['http.status_code']).toBe(500);
        expect(redis.length).toBeGreaterThan(0);
        expect(redis.every(s => s.status.code === ERROR)).toBe(true);
    });

    it('continúa la traza que llega en el encabezado traceparent', async () => {
        const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';

        await request(app)
            .get('/api/v1/rutas/estimacion')
            .set('X-Request-ID', 'traza-propagada')
            .set('traceparent', `00-${traceId}-00f067aa0ba902b7-01`);
        await exportarTrazas();

        const servidor = spansDelPedido('traza-propagada').find(s => s.kind === SERVER);
        expect(servidor.spanContext().traceId).toBe(traceId);
        expect(idPadre(servidor)).toBe('00f067aa0ba902b7');
    });

    it('una ruta inexistente queda con el nombre del método', async () => {
        await request(app).get('/no-existe').set('X-Request-ID', 'traza-sin-ruta');
        await exportarTrazas();

        const servidor = spansDelPedido('traza-sin-ruta').find(s => s.kind === SERVER);
        expect(servidor.name).toBe('GET');
        expect(servidor.attributes['http.route']).toBe('<sin-ruta>');
    });

    it('no genera spans para las sondas de salud', async () => {
        redisMock.ping.mockResolvedValue('PONG');

        await request(app).get('/health/live').set('X-Request-ID', 'sonda-live');
        await request(app).get('/health/ready').set('X-Request-ID', 'sonda-ready');
        await exportarTrazas();

        expect(spansDelPedido('sonda-live')).toEqual([]);
        expect(spansDelPedido('sonda-ready')).toEqual([]);
    });

    it('cierra con error el span si el cliente corta antes de la respuesta', async () => {
        let responder: (valor: string[]) => void = () => {};
        redisMock.smembers.mockReturnValue(new Promise(resolve => { responder = resolve; }));

        await expect(
            request(app).get('/api/v1/conductores').set('X-Request-ID', 'traza-cortada').timeout(100)
        ).rejects.toThrow();
        await new Promise(resolve => setTimeout(resolve, 50));
        // Deja terminar el handler, que sigue corriendo después del corte, antes de exportar
        responder([]);
        await new Promise(resolve => setTimeout(resolve, 20));
        await exportarTrazas();

        const servidor = spansDelPedido('traza-cortada').find(s => s.kind === SERVER);
        expect(servidor.status.code).toBe(ERROR);
    });

    it('fuera de un pedido no crea spans de Redis', async () => {
        const antes = spansExportados.length;
        await expect(trazarRedis('GET', async () => 'valor')).resolves.toBe('valor');
        await exportarTrazas();
        expect(spansExportados.length).toBe(antes);
    });

    it('los logs del pedido llevan el ID de traza de OpenTelemetry', async () => {
        redisMock.smembers.mockRejectedValue(new Error('redis caído'));

        await request(app).get('/api/v1/conductores').set('X-Request-ID', 'log-con-traza');
        await exportarTrazas();
        const lineas = (await lineasDelLog()).filter(linea => linea.request_id === 'log-con-traza');
        const traceId = spansDelPedido('log-con-traza').find(s => s.kind === SERVER).spanContext().traceId;

        expect(lineas.length).toBe(2); // el console.error del endpoint y el cierre del pedido
        expect(lineas.every(linea => linea.otel_trace_id === traceId)).toBe(true);
    });
});

describe('Métricas', () => {
    function puntos(nombre: string): any[] {
        const ultima = metricasExportadas.at(-1);
        return ultima.scopeMetrics
            .flatMap((alcance: any) => alcance.metrics)
            .filter((metrica: any) => metrica.descriptor.name === nombre)
            .flatMap((metrica: any) => metrica.dataPoints);
    }

    function valor(nombre: string, atributos: Record<string, unknown> = {}): number {
        const punto = puntos(nombre).find(p =>
            Object.entries(atributos).every(([clave, esperado]) => p.attributes[clave] === esperado));
        return typeof punto?.value === 'number' ? punto.value : (punto?.value?.count ?? 0);
    }

    it('exporta las tres métricas del módulo, la latencia HTTP y el proceso', async () => {
        const ruta = '/api/v1/conductores/9/reserva';
        redisMock.hgetall.mockResolvedValue({}); // sin ubicación previa
        redisMock.geosearch.mockResolvedValue([]);

        // La reserva corre en un script Lua (eval): se simula lo que devuelve, [código HTTP, código interno, JSON]
        const respuestaScript = (codigoHttp: string, codigo: string, estado: string) =>
            [codigoHttp, codigo, JSON.stringify({ conductor_id: '9', solicitud_id: 's1', estado_temporal: estado })];
        const reservar = (clave: string, estado_temporal: string) =>
            request(app).post(ruta).set('Idempotency-Key', clave).send({ estado_temporal, solicitud_id: 's1' });

        await request(app).put('/api/v1/conductores/9/ubicacion')
            .send({ latitud: -27.45, longitud: -58.98, timestamp_ubicacion: '2026-11-08T10:00:00Z' });
        await request(app).get('/api/v1/conductores/cercanos?origen_latitud=-27.45&origen_longitud=-58.98&tipo_vehiculo=AUTO');

        redisMock.eval.mockResolvedValueOnce(respuestaScript('201', 'CREATED', 'RESERVADO'));
        await reservar('clave-1', 'RESERVADO');
        redisMock.eval.mockResolvedValueOnce(respuestaScript('200', 'ALREADY_RESERVED', 'RESERVADO'));
        await reservar('clave-2', 'RESERVADO');
        redisMock.eval.mockResolvedValueOnce(['409', 'CONDUCTOR_RESERVADO', '']);
        await reservar('clave-3', 'RESERVADO');
        redisMock.eval.mockResolvedValueOnce(respuestaScript('200', 'RELEASED', 'LIBERADO'));
        await reservar('clave-4', 'LIBERADO');
        // Liberar otra vez, sin reserva activa: responde 404 y no suma otra liberación
        redisMock.eval.mockResolvedValueOnce(['404', 'RESERVA_NO_ENCONTRADA', '']);
        await reservar('clave-5', 'LIBERADO');

        await (metrics.getMeterProvider() as any).forceFlush();

        expect(valor('m4_ubicaciones_procesadas_total')).toBeGreaterThanOrEqual(1);
        expect(valor('m4_busqueda_cercanos_duracion')).toBeGreaterThanOrEqual(1);
        expect(valor('m4_reservas_total', { resultado: 'creada' })).toBe(1);
        expect(valor('m4_reservas_total', { resultado: 'idempotente' })).toBe(1);
        expect(valor('m4_reservas_total', { resultado: 'conflicto' })).toBe(1);
        expect(valor('m4_reservas_total', { resultado: 'liberada' })).toBe(1);
        expect(valor('http.server.duration', {
            'http.route': '/api/v1/conductores/:conductor_id/reserva', 'http.status_code': 409
        })).toBe(1);
        expect(puntos('http.server.duration').some(p => p.attributes['http.route'] === '/health/live')).toBe(false);
        expect(valor('process_cpu')).toBeGreaterThan(0);
        expect(valor('process_resident_memory')).toBeGreaterThan(0);
    });
});