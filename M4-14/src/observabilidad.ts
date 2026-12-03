import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { format } from 'node:util';
import { appendFile, mkdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { context, isSpanContextValid, metrics, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import type { RequestHandler } from 'express';

const nombreServicio = process.env.OTEL_SERVICE_NAME?.trim() || 'm4-g14';
const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
const interfaz = 'm4-g14.observabilidad';
const otelDeshabilitado = ['true', '1', 'yes'].includes(process.env.OTEL_SDK_DISABLED?.trim().toLowerCase() ?? '');

const sdk = endpoint && !otelDeshabilitado ? new NodeSDK({
    autoDetectResources: false,
    resource: resourceFromAttributes({
        'service.name': nombreServicio,
        'service.namespace': 'm4',
        'deployment.environment': process.env.OTEL_ENVIRONMENT || 'local'
    }),
    metricReaders: [new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter(),
        exportIntervalMillis: Number(process.env.OTEL_METRIC_EXPORT_INTERVAL) || 10_000
    })],
    traceExporter: new OTLPTraceExporter(),
    logRecordProcessors: []
}) : undefined;

if (sdk) sdk.start();

const medidor = metrics.getMeter(interfaz);
const trazador = trace.getTracer(interfaz);

const duracionHttp = medidor.createHistogram('http.server.duration', {
    unit: 'ms',
    advice: { explicitBucketBoundaries: [0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10000] }
});
const duracionCercanos = medidor.createHistogram('m4_busqueda_cercanos_duracion', {
    unit: 's',
    advice: { explicitBucketBoundaries: [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2.5, 5, 10] }
});
const ubicaciones = medidor.createCounter('m4_ubicaciones_procesadas_total', { unit: '1' });
const reservas = medidor.createCounter('m4_reservas_total', { unit: '1' });

medidor.createObservableCounter('process_cpu', { unit: 's' }).addCallback(observacion => {
    const { user, system } = process.cpuUsage();
    observacion.observe((user + system) / 1_000_000);
});
medidor.createObservableGauge('process_resident_memory', { unit: 'By' }).addCallback(observacion => {
    observacion.observe(process.memoryUsage.rss());
});

export function registrarUbicacion(): void {
    ubicaciones.add(1);
}

export function registrarReserva(resultado: 'creada' | 'conflicto' | 'liberada' | 'idempotente'): void {
    reservas.add(1, { resultado });
}

export function registrarBusquedaCercanos(inicio: number): void {
    duracionCercanos.record((performance.now() - inicio) / 1000);
}

export function trazarRedis<T>(comando: string, ejecutar: () => Promise<T>): Promise<T> {
    return trazarCliente(comando, { 'db.system': 'redis', 'db.operation': comando }, ejecutar);
}

function trazarCliente<T>(nombre: string, atributos: Record<string, string>, ejecutar: () => Promise<T>): Promise<T> {
    if (!sdk || !trace.getActiveSpan()?.isRecording()) return ejecutar();

    return trazador.startActiveSpan(nombre, {
        kind: SpanKind.CLIENT,
        attributes: atributos
    }, async span => {
        try {
            return await ejecutar();
        } catch (error) {
            span.setStatus({ code: SpanStatusCode.ERROR });
            throw error;
        } finally {
            span.end();
        }
    });
}

const directorioLogs = process.env.LOG_DIR?.trim();
const archivoLogs = directorioLogs ? join(directorioLogs, 'app.log') : undefined;
const limiteArchivo = 10 * 1024 * 1024;
let bytesArchivo: number | undefined;
let pendientes = 0;
let escritura = Promise.resolve();
let errorLogInformado = false;

function guardarLog(datos: Record<string, string | number>): void {
    if (!archivoLogs || pendientes >= 1024) return;

    const linea = JSON.stringify(datos) + '\n';
    const bytes = Buffer.byteLength(linea);
    pendientes++;
    escritura = escritura.then(async () => {
        if (bytesArchivo === undefined) {
            await mkdir(directorioLogs, { recursive: true });
            bytesArchivo = await stat(archivoLogs).then(info => info.size, error => {
                if (error.code !== 'ENOENT') throw error;
                return 0;
            });
        }
        if (bytesArchivo + bytes > limiteArchivo) {
            await rename(archivoLogs, archivoLogs + '.1');
            bytesArchivo = 0;
        }
        await appendFile(archivoLogs, linea, { mode: 0o640 });
        bytesArchivo += bytes;
        errorLogInformado = false;
    }).catch(() => {
        if (!errorLogInformado) consolaOriginal.warn('[M4] No se pudo escribir el log de observabilidad');
        errorLogInformado = true;
        bytesArchivo = undefined;
    }).finally(() => {
        pendientes--;
    });
}

// ID de la solicitud en curso, para que los logs de la app queden asociados al pedido.
const solicitudActual = new AsyncLocalStorage<string>();
const consolaOriginal = { warn: console.warn.bind(console) };

function otelTraceIdActual(): string {
    const contextoSpan = trace.getActiveSpan()?.spanContext();
    return contextoSpan && isSpanContextValid(contextoSpan) ? contextoSpan.traceId : '0'.repeat(32);
}

// Los logs de la app (console.*) también van al archivo que lee Promtail, como en G03.
// Siguen saliendo por consola para docker logs.
if (archivoLogs) {
    const niveles = { log: 'INFO', info: 'INFO', warn: 'WARNING', error: 'ERROR' } as const;
    for (const metodo of Object.keys(niveles) as Array<keyof typeof niveles>) {
        const original = console[metodo].bind(console);
        console[metodo] = (...argumentos: unknown[]) => {
            original(...argumentos);
            const requestId = solicitudActual.getStore() ?? '';
            guardarLog({
                timestamp: new Date().toISOString(),
                service: nombreServicio,
                level: niveles[metodo],
                message: format(...argumentos),
                trace_id: requestId,
                request_id: requestId,
                otel_trace_id: otelTraceIdActual()
            });
        };
    }
}

const identificadorSeguro = /^[A-Za-z0-9._-]{1,128}$/;
const sinTelemetria = new Set(['/health/live', '/health/ready']);

export const observarHttp: RequestHandler = (req, res, next) => {
    const entrante = req.get('x-request-id');
    const requestId = entrante && identificadorSeguro.test(entrante) ? entrante : randomUUID();
    res.setHeader('x-request-id', requestId);

    const instrumentar = sdk && !sinTelemetria.has(req.path);
    const inicio = performance.now();
    const contextoPadre = instrumentar ? propagation.extract(context.active(), req.headers) : undefined;
    const span = instrumentar ? trazador.startSpan(req.method, {
        kind: SpanKind.SERVER,
        attributes: { 'http.method': req.method, 'm4.request_id': requestId }
    }, contextoPadre) : undefined;

    res.once('finish', () => {
        const ruta = typeof req.route?.path === 'string' ? req.route.path : '<sin-ruta>';
        const duracion = Math.round(performance.now() - inicio);
        const codigo = res.statusCode;
        const atributos = { 'http.route': ruta, 'http.method': req.method, 'http.status_code': codigo };
        if (instrumentar) duracionHttp.record(duracion, atributos);
        if (span) {
            span.updateName(ruta === '<sin-ruta>' ? req.method : req.method + ' ' + ruta);
            span.setAttributes(atributos);
            if (codigo >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
            span.end();
        }

        const contextoSpan = span?.spanContext();
        guardarLog({
            timestamp: new Date().toISOString(),
            service: nombreServicio,
            level: codigo >= 500 ? 'ERROR' : 'INFO',
            message: 'Petición HTTP finalizada',
            trace_id: requestId,
            request_id: requestId,
            otel_trace_id: contextoSpan && isSpanContextValid(contextoSpan) ? contextoSpan.traceId : '0'.repeat(32),
            http_route: ruta,
            http_method: req.method,
            http_status_code: codigo,
            duration_ms: duracion
        });
    });

    res.once('close', () => {
        if (span && !res.writableFinished) {
            span.setStatus({ code: SpanStatusCode.ERROR });
            span.end();
        }
    });

    solicitudActual.run(requestId, () => {
        if (span) context.with(trace.setSpan(contextoPadre, span), next);
        else next();
    });
};

export async function cerrarObservabilidad(): Promise<void> {
    await Promise.all([sdk ? sdk.shutdown() : undefined, escritura]);
}
