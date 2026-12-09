import express from 'express';
import type { Request, Response } from 'express';
import { Redis } from 'ioredis';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yamljs';
import path from 'path';
import { fileURLToPath } from 'url';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import {
    cerrarObservabilidad, observarHttp, registrarBusquedaCercanos, registrarReserva,
    registrarUbicacion, trazarRedis
} from './observabilidad.js';
import { requestId, REQUEST_ID_HEADER } from './middleware/requestId.js';
import { autenticacion, autenticacionActiva } from './middleware/autenticacion.js';
import { sendProblem, logError, notFoundHandler, errorHandler } from './errors/problem.js';
import { calcularRutaORS, geocodificarDireccionORS } from './mapas.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(observarHttp);
app.use(requestId);
app.use(express.json());
app.use(express.static(path.join(__dirname, '../front')));

// Todas las rutas de negocio exigen JWT de M1 (si está configurado); /health y /docs quedan libres
app.use('/api/v1', autenticacion);

const PORT = Number(process.env.PORT) || 3000;
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";

const UBICACION_TTL_SEGUNDOS =
    Number(process.env.UBICACION_TTL_SEGUNDOS) || 30;
const HOLD_DURACION_SEGUNDOS =
    Number(process.env.HOLD_DURACION_SEGUNDOS) || 600; // 10 minutos de reserva temporal según contrato

const M3_BASE_URL = process.env.M3_BASE_URL || "";
const M3_TIMEOUT_MS = Number(process.env.M3_TIMEOUT_MS) || 2000;
const IDEMPOTENCIA_TTL_SEGUNDOS =
    Number(process.env.IDEMPOTENCIA_TTL_SEGUNDOS) || 10800;

const RADIOS_BUSQUEDA_KM = [5, 6.5, 8, 9.5] as const;


// M4 guarda solo estado temporal (ubicaciones, estado operativo, reservas): todo esta en Redis
const redisClient = new Redis(REDIS_URL);
redisClient.on('error', (error) => {
    console.warn(`[M4][redis] ${error.message || String(error)} (reintentando...)`);
});

// Cargar el archivo OpenAPI
const swaggerDocument = YAML.load(path.join(__dirname, '../contracts/openapi.yml'));

// Helpers compartidos de validación (por el contrato M4)
const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ISO 8601 / RFC 3339 con segundos y zona horaria (Z o ±hh:mm)
const FORMATO_FECHA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function esObjetoJson(valor: unknown): valor is Record<string, unknown> {
    return Boolean(valor) && typeof valor === 'object' && !Array.isArray(valor);
}

function esFechaHoraValida(valor: unknown): valor is string {
    return typeof valor === 'string' && FORMATO_FECHA_HORA.test(valor) && Number.isFinite(Date.parse(valor));
}

function validarCoordenadaQuery(valor: unknown, nombre: string, min: number, max: number): string | null {
    if (typeof valor !== 'string' || valor.trim() === '') {
        return `El parámetro ${nombre} es obligatorio.`;
    }
    const numero = Number(valor);
    if (!Number.isFinite(numero) || numero < min || numero > max) {
        return `${nombre} debe ser un número entre ${min} y ${max}.`;
    }
    return null;
}

// ACTUALIZAR UBICACIÓN VIGENTE
const CAMPOS_UBICACION = new Set(['latitud', 'longitud', 'timestamp_ubicacion']);

app.put('/api/v1/conductores/:conductor_id/ubicacion', async (req: Request, res: Response): Promise<any> => {
    const conductor_id = String(req.params.conductor_id);
    const body = req.body;

    if (!esObjetoJson(body)) {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: 'El cuerpo debe ser un objeto JSON.'
        });
    }

    const campoAjeno = Object.keys(body).find(campo => !CAMPOS_UBICACION.has(campo));
    if (campoAjeno) {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: `El campo ${campoAjeno} no está permitido.`
        });
    }

    // Validar coordenadas
    if (
        typeof body.latitud !== 'number' || !Number.isFinite(body.latitud) ||
        body.latitud < -90 || body.latitud > 90
    ) {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: 'latitud es obligatoria y debe ser un número entre -90 y 90.'
        });
    }

    if (
        typeof body.longitud !== 'number' || !Number.isFinite(body.longitud) ||
        body.longitud < -180 || body.longitud > 180
    ) {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: 'longitud es obligatoria y debe ser un número entre -180 y 180.'
        });
    }

    // Validar timestamp_ubicacion (obligatorio, ISO 8601 con zona horaria)
    if (!esFechaHoraValida(body.timestamp_ubicacion)) {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: 'timestamp_ubicacion es obligatorio y debe tener formato ISO 8601 con zona horaria.'
        });
    }

    const latitud = body.latitud;
    const longitud = body.longitud;
    const timestamp_ubicacion = new Date(body.timestamp_ubicacion).toISOString();

    try {
        const ubicacionKey = `conductor:${conductor_id}:ubicacion`;

        // Leer la ubicación anterior antes de guardar
        const previa = await trazarRedis('HGETALL', () => redisClient.hgetall(ubicacionKey));
        const existia = Boolean(previa && Object.keys(previa).length > 0);

        if (existia && previa.timestamp_ubicacion) {
            const nuevoTs = Date.parse(timestamp_ubicacion);
            const viejoTs = Date.parse(previa.timestamp_ubicacion);

            // Paquete atrasado: no sobreescribir
            if (nuevoTs < viejoTs) {
                return sendProblem(req, res, {
                    status: 409,
                    type: '/errores/ubicacion-atrasada',
                    title: 'Conflicto de ubicación',
                    detail: 'La ubicación recibida es más antigua que la vigente.',
                    code: 'UBICACION_ATRASADA'
                });
            }

            // Mismo timestamp con coordenadas distintas
            if (
                nuevoTs === viejoTs &&
                (Number(previa.latitud) !== latitud || Number(previa.longitud) !== longitud)
            ) {
                return sendProblem(req, res, {
                    status: 409,
                    type: '/errores/ubicacion-conflicto',
                    title: 'Conflicto de ubicación',
                    detail: 'Ya existe una ubicación con el mismo timestamp y coordenadas distintas.',
                    code: 'UBICACION_CONFLICTO'
                });
            }
        }

        const recibida_en = new Date().toISOString();
        const expira_en = new Date(Date.now() + UBICACION_TTL_SEGUNDOS * 1000).toISOString();

        // Guardado atómico: hash de ubicación + TTL + índice geoespacial
        const resultadoTx = await trazarRedis('MULTI', () => redisClient
            .multi()
            .hset(ubicacionKey, {
                latitud: String(latitud),
                longitud: String(longitud),
                timestamp_ubicacion,
                recibida_en
            })
            .expire(ubicacionKey, UBICACION_TTL_SEGUNDOS)
            .geoadd('conductores_geo', longitud, latitud, conductor_id)
            .exec());

        if (!resultadoTx || resultadoTx.some(([err]) => err)) {
            throw new Error('Falló la transacción de ubicación en Redis');
        }
        registrarUbicacion();

        return res.status(existia ? 200 : 201).json({
            conductor_id,
            timestamp_ubicacion,
            recibida_en,
            vigente: true,
            expira_en
        });
    } catch (error) {
        logError(req, error);
        return sendProblem(req, res, {
            status: 500,
            title: 'Error interno',
            detail: 'No se pudo actualizar la ubicación.',
        });
    }
});


// ACTUALIZAR ESTADO OPERATIVO
// M3 informa si el conductor está conectado y disponible. El estado se guarda en el hash
// conductor:{id}:estado (ya no en los sets conductores:disponibles:{tipo}). La habilitación
// y el tipo de vehículo los consulta GET /conductores/cercanos a M3, no esta ruta.

const CAMPOS_ESTADO_OPERATIVO = new Set(['event_id', 'connected', 'available', 'timestamp_evento']);

function validarEstadoOperativo(body: unknown): string | null {
    if (!esObjetoJson(body)) return 'El cuerpo debe ser un objeto JSON.';
    const ajeno = Object.keys(body).find(campo => !CAMPOS_ESTADO_OPERATIVO.has(campo));
    if (ajeno) return `El campo ${ajeno} no está permitido.`;
    if (typeof body.connected !== 'boolean') return 'connected es obligatorio y debe ser true o false.';
    if (typeof body.available !== 'boolean') return 'available es obligatorio y debe ser true o false.';
    if (body.event_id !== undefined && (typeof body.event_id !== 'string' || !FORMATO_UUID.test(body.event_id))) {
        return 'event_id debe ser un UUID.';
    }
    if (body.timestamp_evento !== undefined && !esFechaHoraValida(body.timestamp_evento)) {
        return 'timestamp_evento debe ser una fecha y hora ISO 8601 con zona horaria.';
    }
    return null;
}

app.put('/api/v1/conductores/:conductor_id/estado-operativo', async (req: Request, res: Response): Promise<any> => {
    const conductor_id = String(req.params.conductor_id);
    const body = req.body;

    const invalido = validarEstadoOperativo(body);
    if (invalido) {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: invalido,
        });
    }

    const event_id: string | undefined = body.event_id;
    const connected: boolean = body.connected;
    // Si connected es false, se guarda available=false aunque el body diga true (contrato)
    const available: boolean = connected ? body.available : false;

    const estadoKey = `conductor:${conductor_id}:estado`;
    const eventoKey = event_id ? `conductor:${conductor_id}:evento:${event_id}` : null;
    // Huella del contenido del evento: permite saber si un event_id repetido trae el mismo body
    const huella = createHash('sha256')
        .update(JSON.stringify([body.connected, body.available, body.timestamp_evento ?? null]))
        .digest('hex');

    try {
        // El mismo event_id con el mismo body devuelve la respuesta original sin reprocesar
        if (eventoKey) {
            const previo = await trazarRedis('GET', () => redisClient.get(eventoKey));
            if (previo) {
                const registrado = JSON.parse(previo);
                if (registrado.huella !== huella) {
                    return sendProblem(req, res, {
                        status: 422,
                        type: '/errores/event-id-reutilizado',
                        title: 'Solicitud no procesable',
                        detail: 'El event_id ya se usó con un contenido distinto.',
                        code: 'EVENT_ID_REUTILIZADO',
                    });
                }
                return res.status(registrado.status).json(registrado.respuesta);
            }
        }

        const recibido_en = new Date().toISOString();
        // Si M3 no informa timestamp_evento, se usa la hora actual
        const timestamp_evento = body.timestamp_evento ? new Date(body.timestamp_evento).toISOString() : recibido_en;

        // Control de orden, un evento más viejo que el estado vigente no lo sobreescribe
        const vigente = await trazarRedis('HGETALL', () => redisClient.hgetall(estadoKey));
        const existe = Boolean(vigente && Object.keys(vigente).length > 0);
        if (existe && vigente.timestamp_evento && Date.parse(timestamp_evento) < Date.parse(vigente.timestamp_evento)) {
            return sendProblem(req, res, {
                status: 409,
                type: '/errores/evento-fuera-de-orden',
                title: 'Evento fuera de orden',
                detail: 'El evento es anterior al estado operativo vigente del conductor.',
                code: 'EVENTO_FUERA_DE_ORDEN',
            });
        }

        await trazarRedis('HSET', () => redisClient.hset(estadoKey, {
            connected: String(connected),
            available: String(available),
            event_id: event_id ?? '',
            timestamp_evento,
            recibido_en,
        }));

        // 201 si es la primera vez; 200 si reemplaza una existente
        const status = existe ? 200 : 201;
        const respuesta = {
            conductor_id,
            ...(event_id && { event_id }),
            connected,
            available,
            ...(body.timestamp_evento && { actualizado_en: timestamp_evento }),
            recibido_en,
        };

        if (eventoKey) {
            await trazarRedis('SET', () => redisClient.set(
                eventoKey, JSON.stringify({ huella, status, respuesta }), 'EX', IDEMPOTENCIA_TTL_SEGUNDOS
            ));
        }

        return res.status(status).json(respuesta);
    } catch (error) {
        logError(req, error);
        return sendProblem(req, res, {
            status: 500,
            title: 'Error interno',
            detail: 'No se pudo actualizar el estado operativo.',
        });
    }
});


interface VehiculoM3 {
    id?: unknown;
    tipo?: unknown;
    habilitacion?: unknown;
}

interface ConductorM3 {
    id?: unknown;
    habilitacion?: unknown;
    id_vehiculo_activo?: unknown;
    vehiculos?: unknown;
}

class M3UnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'M3UnavailableError';
    }
}

// M3 devuelve la habilitación en español ('APROBADA'),
// mientras que M4 la menciona en inglés ('APPROVED').
// Aceptamos ambos para evitar acoplarse a un cambio de idioma sin exponer el campo en la respuesta de M4.
function esHabilitacionAprobada(valor: unknown): boolean {
    if (typeof valor !== 'string') return false;
    const normalizada = valor.trim().toUpperCase();
    return normalizada === 'APROBADA' || normalizada === 'APPROVED';
}

function esConductorValidoEnM3(
    conductor: ConductorM3 | null,
    tipoVehiculoPedido: string
): boolean {
    if (!conductor) return false;
    if (!esHabilitacionAprobada(conductor.habilitacion)) return false;

    if (typeof conductor.id_vehiculo_activo !== 'string' || conductor.id_vehiculo_activo.trim() === '') {
        return false;
    }

    if (!Array.isArray(conductor.vehiculos)) {
        return false;
    }

    const vehiculoActivo = conductor.vehiculos.find((v): v is VehiculoM3 => (
        Boolean(v) &&
        typeof v === 'object' &&
        (v as VehiculoM3).id === conductor.id_vehiculo_activo
    ));

    if (!vehiculoActivo) return false;

    const tipoValido =
        typeof vehiculoActivo.tipo === 'string' &&
        vehiculoActivo.tipo.trim().toUpperCase() === tipoVehiculoPedido;

    return tipoValido && esHabilitacionAprobada(vehiculoActivo.habilitacion);
}

async function consultarConductoresM3(
    ids: string[],
    requestIdActual: string
): Promise<Array<ConductorM3 | null>> {
    const baseUrl = M3_BASE_URL.trim().replace(/\/+$/, '');
    if (!baseUrl) {
        throw new M3UnavailableError('M3_BASE_URL no está configurado.');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), M3_TIMEOUT_MS);

    try {
        return await Promise.all(
            ids.map(async (id): Promise<ConductorM3 | null> => {
                const url = `${baseUrl}/conductores/${encodeURIComponent(id)}`;
                const respuesta = await fetch(url, {
                    method: 'GET',
                    headers: {
                        Accept: 'application/json',
                        [REQUEST_ID_HEADER]: requestIdActual,
                    },
                    signal: controller.signal,
                });

                // Si el conductor ya no existe en M3, se descarta sin tirar 503
                if (respuesta.status === 404) {
                    return null;
                }

                if (!respuesta.ok) {
                    throw new M3UnavailableError(
                        `M3 respondió HTTP ${respuesta.status} al consultar el conductor ${id}.`
                    );
                }

                const datos: unknown = await respuesta.json();
                if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
                    throw new M3UnavailableError(
                        `M3 devolvió una respuesta inválida para el conductor ${id}.`
                    );
                }

                return datos as ConductorM3;
            })
        );
    } catch (error) {
        if (!controller.signal.aborted) {
            controller.abort();
        }
        if (error instanceof M3UnavailableError) {
            throw error;
        }
        const motivo = error instanceof Error ? error.message : 'Error desconocido al consultar M3';
        throw new M3UnavailableError(`Fallo de comunicación o timeout con M3: ${motivo}`);
    } finally {
        clearTimeout(timeout);
    }
}

// BUSCAR CONDUCTORES CERCANOS
app.get('/api/v1/conductores/cercanos', async (req: Request, res: Response): Promise<any> => {
const errorCoord =
        validarCoordenadaQuery(req.query.origen_latitud, 'origen_latitud', -90, 90) ??
        validarCoordenadaQuery(req.query.origen_longitud, 'origen_longitud', -180, 180);

    if (errorCoord) {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: errorCoord
        });
    }

    const qTipo = req.query.tipo_vehiculo;
    if (typeof qTipo !== 'string' || qTipo.trim() === '') {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: 'El parámetro tipo_vehiculo es obligatorio.'
        });
    }

    const origenLat = Number(req.query.origen_latitud);
    const origenLon = Number(req.query.origen_longitud);
    const qLimite = req.query.limite;

    const tipoVehiculo = qTipo.trim().toUpperCase();
    if (tipoVehiculo !== 'AUTO' && tipoVehiculo !== 'MOTO') {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: 'tipo_vehiculo debe ser AUTO o MOTO.'
        });
    }

    let limite = 20;
    if (qLimite !== undefined) {
        if (typeof qLimite !== 'string' || qLimite.trim() === '') {
            return sendProblem(req, res, {
                status: 400,
                title: 'Solicitud inválida',
                detail: 'limite debe ser un número entero entre 1 y 100.'
            });
        }

        const limiteRecibido = Number(qLimite);
        if (!Number.isInteger(limiteRecibido) || limiteRecibido < 1 || limiteRecibido > 100) {
            return sendProblem(req, res, {
                status: 400,
                title: 'Solicitud inválida',
                detail: 'limite debe ser un número entero entre 1 y 100.'
            });
        }

        limite = limiteRecibido;
    }

    const inicioBusqueda = performance.now();
    try {
        let radioAplicadoKm: number = RADIOS_BUSQUEDA_KM[RADIOS_BUSQUEDA_KM.length - 1];

        // Evita revisar dos veces al mismo conductor si se amplía el radio
        const idsRevisados = new Set<string>();

        const conductores: Array<{
            conductor_id: string;
            distancia_origen_km: number;
            eta_retiro_minutos: number;
            tipo_vehiculo: string;
        }> = [];

        // Radios progresivos: 5 -> 6.5 -> 8 -> 9.5 km
        for (const radioActual of RADIOS_BUSQUEDA_KM) {
            radioAplicadoKm = radioActual;

            const resultados: any = await trazarRedis('GEOSEARCH', () =>
                redisClient.geosearch(
                    'conductores_geo',
                    'FROMLONLAT',
                    origenLon,
                    origenLat,
                    'BYRADIUS',
                    radioActual,
                    'km',
                    'ASC',
                    'WITHDIST'
                )
            );

            if (!Array.isArray(resultados) || resultados.length === 0) {
                continue;
            }

            // Conductores que todavía no evaluamos en un radio menor
            const candidatosNuevos: Array<{ conductorId: string; distancia: number }> = [];
            for (const item of resultados) {
                const conductorId = String(item[0]);
                const distancia = parseFloat(String(item[1]));

                if (!idsRevisados.has(conductorId) && !Number.isNaN(distancia)) {
                    idsRevisados.add(conductorId);
                    candidatosNuevos.push({ conductorId, distancia });
                }
            }

            if (candidatosNuevos.length === 0) {
                continue;
            }

            // Pipeline de Redis: todas las consultas de estado en un solo viaje
            const pipe = redisClient.pipeline();
            for (const cand of candidatosNuevos) {
                pipe.exists(`conductor:${cand.conductorId}:ubicacion`);
                pipe.hgetall(`conductor:${cand.conductorId}:estado`);
                pipe.exists(`conductor:${cand.conductorId}:reserva`);
            }

            const resultadosPipe = await trazarRedis('PIPELINE', () => pipe.exec());

            const idsVencidos: string[] = [];
            const prefiltradosRedis: Array<{ conductorId: string; distancia: number }> = [];

            for (let i = 0; i < candidatosNuevos.length; i++) {
                const cand = candidatosNuevos[i];
                const base = i * 3;

                const [errUbic, existeUbic] = resultadosPipe?.[base] ?? [null, 0];
                const [errEstado, estadoHash] = resultadosPipe?.[base + 1] ?? [null, {}];
                const [errReserva, existeReserva] = resultadosPipe?.[base + 2] ?? [null, 0];

                if (errUbic || errEstado || errReserva) {
                    continue;
                }

                const ubicacionVigente = Number(existeUbic) === 1;
                if (!ubicacionVigente) {
                    idsVencidos.push(cand.conductorId);
                    continue;
                }

                const estado = (estadoHash ?? {}) as Record<string, string>;
                const estaConectado = estado.connected === 'true';
                const estaDisponible = estado.available === 'true';
                const estaReservado = Number(existeReserva) === 1;

                if (estaConectado && estaDisponible && !estaReservado) {
                    prefiltradosRedis.push(cand);
                }
            }

            // Limpieza perezosa: si hubo conductores con TTL vencido, los sacamos de conductores_geo
            if (idsVencidos.length > 0) {
                await trazarRedis('ZREM', () =>
                    redisClient.zrem('conductores_geo', ...idsVencidos)
                );
            }

            // Si nadie pasó el prefiltro de Redis en este radio, ampliamos sin molestar a M3
            if (prefiltradosRedis.length === 0) {
                continue;
            }

            // Validar habilitación y vehículo activo en M3 en paralelo
            const datosM3 = await consultarConductoresM3(
                prefiltradosRedis.map(c => c.conductorId),
                req.id
            );

            for (let i = 0; i < prefiltradosRedis.length; i++) {
                const cand = prefiltradosRedis[i];
                const conductorM3 = datosM3[i];

                if (esConductorValidoEnM3(conductorM3, tipoVehiculo)) {
                    conductores.push({
                        conductor_id: cand.conductorId,
                        distancia_origen_km: Number(cand.distancia.toFixed(2)),
                        eta_retiro_minutos: Math.max(1, Math.round(cand.distancia * 3)),
                        tipo_vehiculo: tipoVehiculo,
                    });
                }
            }

            // Cortamos el bucle recién si quedó al menos un candidato válido tras validar con M3
            if (conductores.length > 0) {
                break;
            }
        }

        conductores.sort((a, b) => a.distancia_origen_km - b.distancia_origen_km);

        res.setHeader('Cache-Control', 'no-store');

        return res.status(200).json({
            conductores: conductores.slice(0, limite),
            radio_aplicado_km: radioAplicadoKm,
            generado_en: new Date().toISOString()
        });
    } catch (error) {
        logError(req, error);
        if (error instanceof M3UnavailableError) {
            return sendProblem(req, res, {
                status: 503,
                type: '/errores/m3-no-disponible',
                title: 'Dependencia no disponible',
                detail: 'No se pudo validar la habilitación o el vehículo de los conductores con M3.',
                code: 'M3_UNAVAILABLE',
            });
        }
        return sendProblem(req, res, {
            status: 500,
            title: 'Error interno',
            detail: 'No se pudo buscar conductores cercanos.',
        });
    } finally {
        registrarBusquedaCercanos(inicioBusqueda);
    }
});


// RESERVA TEMPORAL O LIBERACIÓN
const CAMPOS_RESERVA = new Set(['estado_temporal', 'solicitud_id']);

const LUA_RESERVA_IDEMPOTENTE = `
-- KEYS[1] = idempotencia:{idempotency_key}
-- KEYS[2] = conductor:{conductor_id}:reserva (Hash)
-- KEYS[3] = reserva_cerrada:{conductor_id}:{solicitud_id}
-- KEYS[4] = reserva_ciclo:{conductor_id}:{solicitud_id} (marca que el ciclo existio, cubre vencimiento sin liberacion)
-- ARGV[1] = estado_temporal ("RESERVADO" o "LIBERADO")
-- ARGV[2] = conductor_id
-- ARGV[3] = solicitud_id
-- ARGV[4] = request_hash (SHA-256)
-- ARGV[5] = actualizado_en (ISO)
-- ARGV[6] = expira_en (ISO)
-- ARGV[7] = hold_ttl (600)
-- ARGV[8] = idempotencia_ttl (10800)

-- 1. Verificar si la Idempotency-Key ya existe (ventana de 3 horas)
if redis.call("EXISTS", KEYS[1]) == 1 then
    local saved_hash = redis.call("HGET", KEYS[1], "request_hash")
    if saved_hash ~= ARGV[4] then
        return {"422", "IDEMPOTENCY_PAYLOAD_MISMATCH", ""}
    end
    local saved_status = redis.call("HGET", KEYS[1], "status_code")
    local saved_body = redis.call("HGET", KEYS[1], "response_body")
    return {saved_status, "IDEMPOTENT_REPLAY", saved_body}
end

-- 2. Lógica atómica de RESERVADO
if ARGV[1] == "RESERVADO" then
    -- Una reserva ya liberada (cerrada) no se vuelve a abrir con la misma solicitud
    if redis.call("EXISTS", KEYS[3]) == 1 then
        return {"409", "SOLICITUD_YA_CERRADA", ""}
    end

    local current_holder = redis.call("HGET", KEYS[2], "solicitud_id")
    if current_holder == ARGV[3] then
        -- Misma solicitud_id con otra Idempotency-Key mientras sigue activa:
        -- 200 con la reserva original, sin extender el TTL
        local orig_actualizado = redis.call("HGET", KEYS[2], "actualizado_en") or ARGV[5]
        local orig_expira = redis.call("HGET", KEYS[2], "expira_en") or ARGV[6]
        local response_json = cjson.encode({
            conductor_id = ARGV[2],
            solicitud_id = ARGV[3],
            estado_temporal = "RESERVADO",
            actualizado_en = orig_actualizado,
            expira_en = orig_expira,
            idempotente = true
        })

        redis.call("HSET", KEYS[1],
            "request_hash", ARGV[4],
            "status_code", "200",
            "response_body", response_json
        )
        redis.call("EXPIRE", KEYS[1], tonumber(ARGV[8]))

        return {"200", "ALREADY_RESERVED", response_json}
    end

    -- Si la solicitud ya tuvo un ciclo y hoy no es la titular activa, significa que venció: no se reabre
    if redis.call("EXISTS", KEYS[4]) == 1 then
        return {"409", "SOLICITUD_YA_CERRADA", ""}
    end

    -- Si otro viaje mantiene al conductor reservado -> 409
    if current_holder then
        return {"409", "CONDUCTOR_RESERVADO", ""}
    end

    -- Crear nueva reserva temporal como Hash con TTL fijo de 10 minutos y registrar el ciclo (3 horas)
    redis.call("HSET", KEYS[2],
        "solicitud_id", ARGV[3],
        "estado_temporal", "RESERVADO",
        "actualizado_en", ARGV[5],
        "expira_en", ARGV[6]
    )
    redis.call("EXPIRE", KEYS[2], tonumber(ARGV[7]))
    redis.call("SET", KEYS[4], "1", "EX", tonumber(ARGV[8]))

    local response_json = cjson.encode({
        conductor_id = ARGV[2],
        solicitud_id = ARGV[3],
        estado_temporal = "RESERVADO",
        actualizado_en = ARGV[5],
        expira_en = ARGV[6],
        idempotente = false
    })

    redis.call("HSET", KEYS[1],
        "request_hash", ARGV[4],
        "status_code", "201",
        "response_body", response_json
    )
    redis.call("EXPIRE", KEYS[1], tonumber(ARGV[8]))

    return {"201", "CREATED", response_json}
end

-- 3. Lógica atómica de LIBERADO
if ARGV[1] == "LIBERADO" then
    local result_code = "RELEASED"
    local es_idempotente = false

    if redis.call("EXISTS", KEYS[3]) == 1 then
        -- Ya estaba cerrada explícitamente: idempotente 200 sin afectar posibles reservas nuevas de otra solicitud
        result_code = "ALREADY_CLOSED"
        es_idempotente = true
    else
        local current_holder = redis.call("HGET", KEYS[2], "solicitud_id")
        if current_holder == ARGV[3] then
            -- Libera la reserva activa y marca la combinación conductor + solicitud como cerrada
            redis.call("DEL", KEYS[2])
            redis.call("SET", KEYS[3], "1", "EX", tonumber(ARGV[8]))
        elseif redis.call("EXISTS", KEYS[4]) == 1 then
            -- La reserva existió y venció por TTL: se marca cerrada y responde 200 idempotente
            redis.call("SET", KEYS[3], "1", "EX", tonumber(ARGV[8]))
            result_code = "ALREADY_CLOSED"
            es_idempotente = true
        elseif current_holder then
            return {"409", "SOLICITUD_NO_COINCIDE", ""}
        else
            -- Sin reserva activa, cerrada ni vencida: nunca existió para esta combinación
            return {"404", "RESERVA_NO_ENCONTRADA", ""}
        end
    end

    local response_json = cjson.encode({
        conductor_id = ARGV[2],
        solicitud_id = ARGV[3],
        estado_temporal = "LIBERADO",
        actualizado_en = ARGV[5],
        idempotente = es_idempotente
    })

    redis.call("HSET", KEYS[1],
        "request_hash", ARGV[4],
        "status_code", "200",
        "response_body", response_json
    )
    redis.call("EXPIRE", KEYS[1], tonumber(ARGV[8]))

    return {"200", result_code, response_json}
end
`;

app.post('/api/v1/conductores/:conductor_id/reserva', async (req: Request, res: Response): Promise<any> => {
    const conductor_id = String(req.params.conductor_id);

    // 1. Header Idempotency-Key obligatorio (1 a 255 caracteres según contrato)
    const rawIdempotencyKey = req.header('Idempotency-Key');
    const idempotencyKey = typeof rawIdempotencyKey === 'string' ? rawIdempotencyKey.trim() : '';
    if (!idempotencyKey || idempotencyKey.length > 255) {
        return sendProblem(req, res, {
            status: 400,
            type: '/errores/idempotency-key-requerida',
            title: 'Header Idempotency-Key obligatorio',
            detail: 'Debe enviar una clave única de entre 1 y 255 caracteres en el header Idempotency-Key.',
            code: 'IDEMPOTENCY_KEY_REQUERIDA'
        });
    }

    // 2. Validar body: objeto JSON sin campos extra, estado_temporal y solicitud_id obligatorios (400 si fallan)
    const body = req.body;
    if (!esObjetoJson(body)) {
        return sendProblem(req, res, {
            status: 400,
            type: '/errores/datos-reserva-invalidos',
            title: 'Datos de reserva inválidos',
            detail: 'El cuerpo debe ser un objeto JSON.',
            code: 'VALIDACION_RESERVA'
        });
    }

    const campoAjeno = Object.keys(body).find(campo => !CAMPOS_RESERVA.has(campo));
    if (campoAjeno) {
        return sendProblem(req, res, {
            status: 400,
            type: '/errores/datos-reserva-invalidos',
            title: 'Datos de reserva inválidos',
            detail: `El campo ${campoAjeno} no está permitido.`,
            code: 'VALIDACION_RESERVA'
        });
    }

    const estado_temporal = typeof body.estado_temporal === 'string'
        ? body.estado_temporal.trim().toUpperCase()
        : '';
    const solicitud_id = typeof body.solicitud_id === 'string'
        ? body.solicitud_id.trim()
        : '';

    if ((estado_temporal !== 'RESERVADO' && estado_temporal !== 'LIBERADO') || !solicitud_id) {
        return sendProblem(req, res, {
            status: 400,
            type: '/errores/datos-reserva-invalidos',
            title: 'Datos de reserva inválidos',
            detail: 'estado_temporal debe ser RESERVADO o LIBERADO y solicitud_id es obligatorio.',
            code: 'VALIDACION_RESERVA'
        });
    }

    // 3. Calcular Hash SHA-256 del pedido (conductor, estado y solicitud)
    const requestHash = createHash('sha256')
        .update(JSON.stringify({ conductor_id, estado_temporal, solicitud_id }))
        .digest('hex');

    const actualizado_en = new Date().toISOString();
    const expira_en = new Date(Date.now() + HOLD_DURACION_SEGUNDOS * 1000).toISOString();

    try {
        // 4. Ejecución atómica en Redis mediante Script Lua
        const result = (await trazarRedis('EVAL', () => redisClient.eval(
            LUA_RESERVA_IDEMPOTENTE,
            4,
            `idempotencia:${idempotencyKey}`,
            `conductor:${conductor_id}:reserva`,
            `reserva_cerrada:${conductor_id}:${solicitud_id}`,
            `reserva_ciclo:${conductor_id}:${solicitud_id}`,
            estado_temporal,
            conductor_id,
            solicitud_id,
            requestHash,
            actualizado_en,
            expira_en,
            String(HOLD_DURACION_SEGUNDOS),
            String(IDEMPOTENCIA_TTL_SEGUNDOS)
        ))) as [string, string, string];

        const statusCode = Number(result[0]);
        const code = result[1];
        const rawJson = result[2];

        // 5a. Misma Idempotency-Key con distinto payload -> 422
        if (code === 'IDEMPOTENCY_PAYLOAD_MISMATCH') {
            return sendProblem(req, res, {
                status: 422,
                type: '/errores/idempotencia-conflicto',
                title: 'Idempotency-Key reutilizada con payload diferente',
                detail: 'La clave de idempotencia ya fue utilizada con otros parámetros.',
                code: 'IDEMPOTENCY_PAYLOAD_MISMATCH'
            });
        }

        // 5b. Conflictos de reserva existentes -> 409
        if (code === 'CONDUCTOR_RESERVADO') {
            registrarReserva('conflicto');
            return sendProblem(req, res, {
                status: 409,
                type: '/errores/conductor-reservado',
                title: 'Conductor no disponible para reserva',
                detail: 'El conductor ya está reservado por otra solicitud.',
                code: 'CONDUCTOR_RESERVADO'
            });
        }

        if (code === 'SOLICITUD_YA_CERRADA') {
            registrarReserva('conflicto');
            return sendProblem(req, res, {
                status: 409,
                type: '/errores/solicitud-ya-cerrada',
                title: 'Solicitud ya cerrada',
                detail: 'La reserva de esta solicitud ya fue liberada o venció y no se puede volver a abrir.',
                code: 'SOLICITUD_YA_CERRADA'
            });
        }

        // Liberar sin reserva activa ni cerrada para esta combinación -> 404
        if (code === 'RESERVA_NO_ENCONTRADA') {
            return sendProblem(req, res, {
                status: 404,
                type: '/errores/reserva-no-encontrada',
                title: 'Reserva no encontrada',
                detail: 'No existe una reserva para este conductor y esta solicitud.',
                code: 'RESERVA_NO_ENCONTRADA'
            });
        }

        if (code === 'SOLICITUD_NO_COINCIDE') {
            registrarReserva('conflicto');
            return sendProblem(req, res, {
                status: 409,
                type: '/errores/conflicto-reserva',
                title: 'Conflicto al liberar',
                detail: 'La solicitud_id no coincide con la reserva actual.',
                code: 'SOLICITUD_NO_COINCIDE'
            });
        }

        // 5c. Respuesta exitosa o replay idempotente
        const parsed = JSON.parse(rawJson);
        if (code === 'IDEMPOTENT_REPLAY') {
            parsed.idempotente = true;
            registrarReserva('idempotente');
        } else if (code === 'CREATED') {
            registrarReserva('creada');
        } else if (code === 'RELEASED') {
            registrarReserva('liberada');
        } else if (code === 'ALREADY_RESERVED' || code === 'ALREADY_CLOSED') {
            registrarReserva('idempotente');
        }

        return res.status(statusCode).json(parsed);
    } catch (error) {
        logError(req, error);
        return sendProblem(req, res, {
            status: 500,
            title: 'Error interno',
            detail: 'Error interno al procesar reserva.'
        });
    }
});


// ============================================================================
// 5. ESTIMACIÓN DE RUTAS, GEOCODIFICACIÓN Y HEALTHCHECKS
// ============================================================================
app.get('/api/v1/rutas/estimacion', async (req: Request, res: Response): Promise<any> => {
    const origenLat = parseFloat(String(req.query.origen_latitud ?? 'NaN'));
    const origenLon = parseFloat(String(req.query.origen_longitud ?? 'NaN'));
    const destinoLat = parseFloat(String(req.query.destino_latitud ?? 'NaN'));
    const destinoLon = parseFloat(String(req.query.destino_longitud ?? 'NaN'));
    const tipoVehiculo = String(req.query.tipo_vehiculo ?? 'AUTO').toUpperCase();

    if (
        !Number.isFinite(origenLat) || origenLat < -90 || origenLat > 90 ||
        !Number.isFinite(origenLon) || origenLon < -180 || origenLon > 180 ||
        !Number.isFinite(destinoLat) || destinoLat < -90 || destinoLat > 90 ||
        !Number.isFinite(destinoLon) || destinoLon < -180 || destinoLon > 180
    ) {
        return sendProblem(
            req,
            res,
            {
                status: 400,
                title: 'Coordenadas de origen o destino inválidas',
                detail: 'Se requieren origen_latitud, origen_longitud, destino_latitud y destino_longitud válidos.'
            }
        );
    }

    const resultado = await calcularRutaORS(
        origenLat,
        origenLon,
        destinoLat,
        destinoLon,
        tipoVehiculo
    );

    return res.status(200).json(resultado);
});

app.post('/api/v1/geocodificaciones', async (req: Request, res: Response): Promise<any> => {
    const body = req.body || {};
    const direccion = String(body.direccion ?? '').trim();
    const localidad = String(body.localidad ?? 'Resistencia').trim();
    const pais = String(body.pais ?? 'Argentina').trim();

    if (!direccion) {
        return sendProblem(
            req,
            res,
            {
                status: 400,
                type: '/errores/direccion-invalida',
                title: 'Dirección requerida',
                detail: 'El campo direccion es obligatorio para geocodificar.'
            }
        );
    }

    const coincidencias = await geocodificarDireccionORS(direccion, localidad, pais);
    return res.status(200).json({ coincidencias });
});

// ENDPOINTS DE SALUD 
app.get('/health/live', (req: Request, res: Response) => {
    return res.status(200).json({ status: 'UP' });
});

app.get('/health/ready', async (req: Request, res: Response): Promise<any> => {
    try {
        await redisClient.ping();
        return res.status(200).json({ status: 'READY' });
    } catch (e) {
        logError(req, e);
        return sendProblem(req, res, {
            status: 503,
            title: 'Servicio no disponible',
            detail: 'La instancia no está lista para atender solicitudes.',
        });
    }
});

//ENDPOINT HTML
app.get('/api/v1/conductores', async (req: Request, res: Response): Promise<any> => {
    try {
        // El índice GEO es compartido con /conductores/cercanos. No usar los sets obsoletos.
        const ids = await trazarRedis('ZRANGE', () => redisClient.zrange('conductores_geo', '0', '-1'));
        const pipe = redisClient.pipeline();
        for (const id of ids) {
            pipe.hgetall(`conductor:${id}:ubicacion`);
            pipe.hgetall(`conductor:${id}:estado`);
            pipe.exists(`conductor:${id}:reserva`);
        }
        const resultados = ids.length ? (await trazarRedis('PIPELINE', () => pipe.exec()) ?? []) : [];
        const candidatos: Array<{id: string; latitud: number; longitud: number}> = [];
        for (let i = 0; i < ids.length; i++) {
            const [errUbic, ubic] = resultados[i * 3] ?? [null, {}];
            const [errEstado, est] = resultados[i * 3 + 1] ?? [null, {}];
            const [errReserva, reserva] = resultados[i * 3 + 2] ?? [null, 1];
            if (errUbic || errEstado || errReserva) continue;
            const u = (ubic ?? {}) as Record<string, string>;
            const estado = (est ?? {}) as Record<string, string>;
            if (!u.latitud || !u.longitud || estado.connected !== 'true' || estado.available !== 'true' || Number(reserva) !== 0) continue;
            const latitud = Number(u.latitud), longitud = Number(u.longitud);
            if (!Number.isFinite(latitud) || !Number.isFinite(longitud) || Math.abs(latitud) > 90 || Math.abs(longitud) > 180) continue;
            candidatos.push({id: ids[i], latitud, longitud});
        }
        const conductores: Array<{conductor_id: string; tipo_vehiculo: string; latitud: number; longitud: number}> = [];
        // Consultas acotadas para no saturar M3. Un 404 descarta mocks residuales.
        for (let i = 0; i < candidatos.length; i += 20) {
            const lote = candidatos.slice(i, i + 20);
            const datos = await consultarConductoresM3(lote.map(c => c.id), req.id);
            for (let j = 0; j < lote.length; j++) {
                const tipo = ['AUTO', 'MOTO'].find(t => esConductorValidoEnM3(datos[j], t));
                if (tipo) conductores.push({conductor_id: lote[j].id, tipo_vehiculo: tipo, latitud: lote[j].latitud, longitud: lote[j].longitud});
            }
        }

        return res.status(200).json({
            conductores,
            generado_en: new Date().toISOString()
        });
    } catch (error) {
        logError(req, error);
        return sendProblem(req, res, {
            status: error instanceof M3UnavailableError ? 503 : 500,
            title: error instanceof M3UnavailableError ? 'Servicio no disponible' : 'Error interno',
            detail: 'No se pudo listar los conductores.',
        });
    }
});

// Montar la interfaz de Swagger
app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));
app.use(notFoundHandler);
app.use(errorHandler);

// Inicialización del servidor
if (process.env.NODE_ENV !== 'test') {
    const servidor = app.listen(PORT, () => {
        console.log(`[M4] Servidor TypeScript ejecutándose en el puerto ${PORT}`);
        if (!autenticacionActiva()) {
            console.warn('[M4] Autenticación JWT DESACTIVADA: falta configurar JWT_SECRETO o JWT_JWKS_URL');
        }
    });
    const detener = () => servidor.close(() => {
        void cerrarObservabilidad().catch(() => {
            console.warn('[M4] No se pudo cerrar OpenTelemetry correctamente');
        }).finally(() => process.exit());
    });
    process.once('SIGTERM', detener);
    process.once('SIGINT', detener);
}

export { app };