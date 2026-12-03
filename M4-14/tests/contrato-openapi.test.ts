import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import YAML from 'yamljs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Mock de Redis y M3_BASE_URL antes de importar la app (index.ts los lee al cargarse)
const { redisMock, txMock, pipeMock } = vi.hoisted(() => {
    process.env.M3_BASE_URL = 'http://m3.test';

    const txMock = { hset: vi.fn(), expire: vi.fn(), geoadd: vi.fn(), exec: vi.fn() };
    const pipeMock = { exists: vi.fn(), hgetall: vi.fn(), exec: vi.fn() };

    return {
        txMock,
        pipeMock,
        redisMock: {
            get: vi.fn(),
            set: vi.fn(),
            hgetall: vi.fn(),
            hset: vi.fn(),
            multi: vi.fn(),
            pipeline: vi.fn(),
            geosearch: vi.fn(),
            zrem: vi.fn(),
            eval: vi.fn(),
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

// Validador liviano contra contracts/openapi.yml (sin dependencias externas)

interface RefOpenApi {
    $ref: string;
}

interface SchemaOpenApi {
    $ref?: string;
    type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean';
    format?: string;
    const?: unknown;
    enum?: unknown[];
    required?: string[];
    properties?: Record<string, SchemaOpenApi>;
    additionalProperties?: boolean | SchemaOpenApi;
    items?: SchemaOpenApi;
    minimum?: number;
    maximum?: number;
    exclusiveMinimum?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
}

interface HeaderOpenApi {
    $ref?: string;
    required?: boolean;
    schema?: SchemaOpenApi;
}

interface RespuestaOpenApi {
    $ref?: string;
    headers?: Record<string, HeaderOpenApi | RefOpenApi>;
    content?: Record<string, { schema?: SchemaOpenApi }>;
}

interface OperacionOpenApi {
    responses?: Record<string, RespuestaOpenApi | RefOpenApi>;
}

interface DocumentoOpenApi {
    openapi: string;
    paths: Record<string, Record<string, OperacionOpenApi>>;
    components?: Record<string, Record<string, unknown>>;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const contratoOpenApi = YAML.load(path.join(__dirname, '../contracts/openapi.yml')) as DocumentoOpenApi;

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REGEX_FECHA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function resolverRef<T>(spec: DocumentoOpenApi, nodo: T | RefOpenApi): T {
    if (!nodo || typeof nodo !== 'object' || !('$ref' in nodo) || typeof nodo.$ref !== 'string') {
        return nodo as T;
    }

    const ref = nodo.$ref;
    if (!ref.startsWith('#/')) {
        throw new Error(`Referencia externa no soportada: ${ref}`);
    }

    let actual: unknown = spec;
    for (const segmento of ref.slice(2).split('/')) {
        if (!actual || typeof actual !== 'object' || !(segmento in actual)) {
            throw new Error(`Referencia OpenAPI rota: ${ref}`);
        }
        actual = (actual as Record<string, unknown>)[segmento];
    }

    return resolverRef(spec, actual as T | RefOpenApi);
}

function validarContraSchema(
    spec: DocumentoOpenApi,
    schemaCrudo: SchemaOpenApi,
    valor: unknown,
    rutaJson = '$'
): string[] {
    const schema = resolverRef<SchemaOpenApi>(spec, schemaCrudo);
    const errores: string[] = [];

    if (schema.const !== undefined && valor !== schema.const) {
        errores.push(`${rutaJson}: se esperaba el valor constante ${JSON.stringify(schema.const)}, llegó ${JSON.stringify(valor)}`);
        return errores;
    }

    if (schema.enum && !schema.enum.includes(valor)) {
        errores.push(`${rutaJson}: valor ${JSON.stringify(valor)} no permitido (enum: ${schema.enum.join(', ')})`);
    }

    if (schema.type === 'boolean') {
        if (typeof valor !== 'boolean') {
            errores.push(`${rutaJson}: se esperaba boolean, llegó ${typeof valor}`);
        }
        return errores;
    }

    if (schema.type === 'string') {
        if (typeof valor !== 'string') {
            errores.push(`${rutaJson}: se esperaba string, llegó ${typeof valor}`);
            return errores;
        }
        if (typeof schema.minLength === 'number' && valor.length < schema.minLength) {
            errores.push(`${rutaJson}: longitud ${valor.length} menor al mínimo ${schema.minLength}`);
        }
        if (typeof schema.maxLength === 'number' && valor.length > schema.maxLength) {
            errores.push(`${rutaJson}: longitud ${valor.length} mayor al máximo ${schema.maxLength}`);
        }
        if (schema.pattern && !new RegExp(schema.pattern).test(valor)) {
            errores.push(`${rutaJson}: "${valor}" no cumple el patrón ${schema.pattern}`);
        }
        if (schema.format === 'uuid' && !REGEX_UUID.test(valor)) {
            errores.push(`${rutaJson}: "${valor}" no tiene formato UUID válido`);
        }
        if (schema.format === 'date-time' && (!REGEX_FECHA_HORA.test(valor) || !Number.isFinite(Date.parse(valor)))) {
            errores.push(`${rutaJson}: "${valor}" no tiene formato date-time ISO 8601 con zona horaria`);
        }
        if (schema.format === 'uri-reference' && (valor.length === 0 || /\s/.test(valor))) {
            errores.push(`${rutaJson}: "${valor}" no tiene formato uri-reference válido`);
        }
        return errores;
    }

    if (schema.type === 'number' || schema.type === 'integer') {
        if (typeof valor !== 'number' || !Number.isFinite(valor)) {
            errores.push(`${rutaJson}: se esperaba ${schema.type}, llegó ${typeof valor}`);
            return errores;
        }
        if (schema.type === 'integer' && !Number.isInteger(valor)) {
            errores.push(`${rutaJson}: se esperaba entero, llegó ${valor}`);
        }
        if (typeof schema.minimum === 'number' && valor < schema.minimum) {
            errores.push(`${rutaJson}: ${valor} es menor al mínimo ${schema.minimum}`);
        }
        if (typeof schema.maximum === 'number' && valor > schema.maximum) {
            errores.push(`${rutaJson}: ${valor} es mayor al máximo ${schema.maximum}`);
        }
        if (typeof schema.exclusiveMinimum === 'number' && valor <= schema.exclusiveMinimum) {
            errores.push(`${rutaJson}: ${valor} debe ser estrictamente mayor que ${schema.exclusiveMinimum}`);
        }
        return errores;
    }

    if (schema.type === 'array') {
        if (!Array.isArray(valor)) {
            errores.push(`${rutaJson}: se esperaba array`);
            return errores;
        }
        if (schema.items) {
            for (let i = 0; i < valor.length; i++) {
                errores.push(...validarContraSchema(spec, schema.items, valor[i], `${rutaJson}[${i}]`));
            }
        }
        return errores;
    }

    if (schema.type === 'object') {
        if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
            errores.push(`${rutaJson}: se esperaba objeto JSON`);
            return errores;
        }
        const objeto = valor as Record<string, unknown>;
        const propiedades = schema.properties ?? {};

        for (const campoObligatorio of schema.required ?? []) {
            if (objeto[campoObligatorio] === undefined) {
                errores.push(`${rutaJson}.${campoObligatorio}: propiedad obligatoria ausente`);
            }
        }

        for (const [clave, valorCampo] of Object.entries(objeto)) {
            if (clave in propiedades) {
                errores.push(...validarContraSchema(spec, propiedades[clave], valorCampo, `${rutaJson}.${clave}`));
            } else if (schema.additionalProperties === false) {
                errores.push(`${rutaJson}.${clave}: propiedad no permitida (additionalProperties: false)`);
            }
        }
        return errores;
    }

    return errores;
}

function validarRespuestaContraOpenApi(opciones: {
    ruta: string;
    metodo: 'get' | 'put' | 'post';
    statusEsperado: number;
    respuesta: request.Response;
}): void {
    const { ruta, metodo, statusEsperado, respuesta } = opciones;
    const pathItem = contratoOpenApi.paths[ruta];
    expect(pathItem, `La ruta ${ruta} no existe en contracts/openapi.yml`).toBeDefined();

    const operacion = pathItem[metodo];
    expect(operacion, `El método ${metodo.toUpperCase()} ${ruta} no existe en contracts/openapi.yml`).toBeDefined();

    const respuestaCruda = operacion.responses?.[String(statusEsperado)];
    expect(
        respuestaCruda,
        `El status ${statusEsperado} no está documentado en ${metodo.toUpperCase()} ${ruta}`
    ).toBeDefined();

    expect(respuesta.status).toBe(statusEsperado);

    const respuestaSpec = resolverRef<RespuestaOpenApi>(contratoOpenApi, respuestaCruda as RespuestaOpenApi | RefOpenApi);
    const errores: string[] = [];

    // 1. Validar encabezados documentados (X-Request-Id y headers con const son obligatorios)
    for (const [nombreHeader, definicion] of Object.entries(respuestaSpec.headers ?? {})) {
        const headerSpec = resolverRef<HeaderOpenApi>(contratoOpenApi, definicion);
        const nombreLower = nombreHeader.toLowerCase();
        const valorHeader = respuesta.headers[nombreLower];
        const esObligatorio =
            nombreLower === 'x-request-id' ||
            headerSpec.required === true ||
            headerSpec.schema?.const !== undefined;

        if (valorHeader === undefined) {
            if (esObligatorio) {
                errores.push(`headers.${nombreHeader}: encabezado obligatorio ausente`);
            }
            continue;
        }

        if (headerSpec.schema) {
            const valorTipado = headerSpec.schema.type === 'integer' ? Number(valorHeader) : valorHeader;
            errores.push(
                ...validarContraSchema(contratoOpenApi, headerSpec.schema, valorTipado, `headers.${nombreHeader}`)
            );
        }
    }

    // 2. Validar Content-Type y esquema del cuerpo JSON
    if (respuestaSpec.content) {
        const [mediaTypeEsperado, contenido] = Object.entries(respuestaSpec.content)[0];
        const contentType = respuesta.headers['content-type'] ?? '';
        if (!contentType.includes(mediaTypeEsperado)) {
            errores.push(`headers.content-type: se esperaba "${mediaTypeEsperado}", llegó "${contentType}"`);
        }

        if (contenido.schema) {
            errores.push(...validarContraSchema(contratoOpenApi, contenido.schema, respuesta.body, '$'));
        }

        if (mediaTypeEsperado === 'application/problem+json' && respuesta.body?.status !== statusEsperado) {
            errores.push(`$.status: debe coincidir con el código HTTP ${statusEsperado}`);
        }
    }

    expect(errores, `Incumplimientos de contrato en ${metodo.toUpperCase()} ${ruta} (${statusEsperado})`).toEqual([]);
}

function recolectarRefs(nodo: unknown, acumulador: string[] = []): string[] {
    if (!nodo || typeof nodo !== 'object') return acumulador;
    if (Array.isArray(nodo)) {
        for (const item of nodo) recolectarRefs(item, acumulador);
        return acumulador;
    }
    for (const [clave, valor] of Object.entries(nodo as Record<string, unknown>)) {
        if (clave === '$ref' && typeof valor === 'string') {
            acumulador.push(valor);
        } else {
            recolectarRefs(valor, acumulador);
        }
    }
    return acumulador;
}


// Configuración de pruebas

const CONDUCTOR_ID = '018f1f20-7b4a-7cc2-9d41-66382a18cc5a';
const SOLICITUD_ID = '018f1f20-a128-739e-8af1-4caa35108a91';
const EVENT_ID = '018f1f20-c330-7a11-8c01-9f32018d2201';
const fetchMock = vi.fn();

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('JWT_SECRETO', '');
    vi.stubEnv('JWT_JWKS_URL', '');
    vi.stubEnv('ORS_API_KEY', '');

    redisMock.get.mockResolvedValue(null);
    redisMock.set.mockResolvedValue('OK');
    redisMock.hgetall.mockResolvedValue({});
    redisMock.hset.mockResolvedValue(5);
    redisMock.multi.mockReturnValue(txMock);
    txMock.hset.mockReturnValue(txMock);
    txMock.expire.mockReturnValue(txMock);
    txMock.geoadd.mockReturnValue(txMock);
    txMock.exec.mockResolvedValue([[null, 1], [null, 1], [null, 1]]);
    redisMock.pipeline.mockReturnValue(pipeMock);
    redisMock.geosearch.mockResolvedValue([]);
    redisMock.zrem.mockResolvedValue(1);
    redisMock.ping.mockResolvedValue('PONG');

    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});


// 1. Integridad estructural de contracts/openapi.yml y del validador liviano

describe('Integridad de contracts/openapi.yml y del validador liviano', () => {
    it('carga la especificación OpenAPI 3.1.0 con los 8 endpoints acordados', () => {
        expect(contratoOpenApi.openapi).toBe('3.1.0');
        expect(Object.keys(contratoOpenApi.paths).sort()).toEqual([
            '/api/v1/conductores/cercanos',
            '/api/v1/conductores/{conductor_id}/estado-operativo',
            '/api/v1/conductores/{conductor_id}/reserva',
            '/api/v1/conductores/{conductor_id}/ubicacion',
            '/api/v1/geocodificaciones',
            '/api/v1/rutas/estimacion',
            '/health/live',
            '/health/ready'
        ]);
    });

    it('todas las referencias $ref internas de contracts/openapi.yml se resuelven correctamente', () => {
        const refs = recolectarRefs(contratoOpenApi);
        expect(refs.length).toBeGreaterThan(20);
        for (const ref of refs) {
            expect(() => resolverRef(contratoOpenApi, { $ref: ref })).not.toThrow();
        }
    });

    it('el validador rechaza propiedades adicionales no permitidas (additionalProperties: false)', () => {
        const errores = validarContraSchema(
            contratoOpenApi,
            { $ref: '#/components/schemas/Candidato' },
            {
                conductor_id: CONDUCTOR_ID,
                distancia_origen_km: 1.2,
                eta_retiro_minutos: 4,
                tipo_vehiculo: 'AUTO',
                latitud: -27.4511
            }
        );

        expect(errores).toContain('$.latitud: propiedad no permitida (additionalProperties: false)');
    });

    it('el validador detecta valores fuera de enum, tipos erróneos y formatos inválidos', () => {
        // Caso documentado: EstimacionRuta solo admite proveedor_mapa o estimacion_local en openapi.yml
        const erroresRuta = validarContraSchema(
            contratoOpenApi,
            { $ref: '#/components/schemas/EstimacionRuta' },
            {
                distancia_estimada_km: 1.05,
                eta_minutos: 2.5,
                calculado_en: 'fecha-invalida',
                fuente: 'openrouteservice'
            }
        );

        expect(erroresRuta.some(e => e.includes('$.eta_minutos'))).toBe(true);
        expect(erroresRuta.some(e => e.includes('$.calculado_en'))).toBe(true);
        expect(erroresRuta.some(e => e.includes('$.fuente'))).toBe(true);
    });
});



// 2. Validación de respuestas exitosas (200 / 201) contra contracts/openapi.yml

describe('Contrato OpenAPI — respuestas exitosas (200 / 201)', () => {
    it('PUT /api/v1/conductores/{conductor_id}/ubicacion cumple el contrato en 201 (creación)', async () => {
        const respuesta = await request(app)
            .put(`/api/v1/conductores/${CONDUCTOR_ID}/ubicacion`)
            .send({
                latitud: -27.4511,
                longitud: -58.9867,
                timestamp_ubicacion: '2026-12-02T10:00:00Z'
            });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/ubicacion',
            metodo: 'put',
            statusEsperado: 201,
            respuesta
        });
    });

    it('PUT /api/v1/conductores/{conductor_id}/ubicacion cumple el contrato en 200 (actualización)', async () => {
        redisMock.hgetall.mockResolvedValue({
            latitud: '-27.4511',
            longitud: '-58.9867',
            timestamp_ubicacion: '2026-12-02T09:59:50.000Z'
        });

        const respuesta = await request(app)
            .put(`/api/v1/conductores/${CONDUCTOR_ID}/ubicacion`)
            .send({
                latitud: -27.4514,
                longitud: -58.9790,
                timestamp_ubicacion: '2026-12-02T10:00:00-03:00'
            });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/ubicacion',
            metodo: 'put',
            statusEsperado: 200,
            respuesta
        });
    });

    it('PUT /api/v1/conductores/{conductor_id}/estado-operativo cumple el contrato en 201 (con campos opcionales)', async () => {
        const respuesta = await request(app)
            .put(`/api/v1/conductores/${CONDUCTOR_ID}/estado-operativo`)
            .send({
                event_id: EVENT_ID,
                connected: true,
                available: true,
                timestamp_evento: '2026-12-02T10:00:00Z'
            });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/estado-operativo',
            metodo: 'put',
            statusEsperado: 201,
            respuesta
        });
    });

    it('PUT /api/v1/conductores/{conductor_id}/estado-operativo cumple el contrato en 200 (connected=false -> available=false)', async () => {
        redisMock.hgetall.mockResolvedValue({
            connected: 'true',
            available: 'true',
            timestamp_evento: new Date(Date.now() - 60_000).toISOString()
        });

        const respuesta = await request(app)
            .put(`/api/v1/conductores/${CONDUCTOR_ID}/estado-operativo`)
            .send({ connected: false, available: true });

        expect(respuesta.body.available).toBe(false);
        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/estado-operativo',
            metodo: 'put',
            statusEsperado: 200,
            respuesta
        });
    });

    it('GET /api/v1/conductores/cercanos cumple el contrato en 200 con candidatos (incluye Cache-Control: no-store)', async () => {
        redisMock.geosearch.mockResolvedValue([[CONDUCTOR_ID, '1.25']]);
        pipeMock.exec.mockResolvedValue([
            [null, 1],
            [null, { connected: 'true', available: 'true' }],
            [null, 0]
        ]);
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                id: CONDUCTOR_ID,
                habilitacion: 'APROBADA',
                id_vehiculo_activo: 'veh-1',
                vehiculos: [{ id: 'veh-1', tipo: 'AUTO', habilitacion: 'APROBADA' }]
            })
        });

        const respuesta = await request(app)
            .get('/api/v1/conductores/cercanos')
            .query({ origen_latitud: '-27.4511', origen_longitud: '-58.9867', tipo_vehiculo: 'AUTO' });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/cercanos',
            metodo: 'get',
            statusEsperado: 200,
            respuesta
        });
    });

    it('GET /api/v1/conductores/cercanos cumple el contrato en 200 sin candidatos (radio_aplicado_km=9.5)', async () => {
        const respuesta = await request(app)
            .get('/api/v1/conductores/cercanos')
            .query({ origen_latitud: '-27.4511', origen_longitud: '-58.9867', tipo_vehiculo: 'MOTO' });

        expect(respuesta.body.conductores).toEqual([]);
        expect(respuesta.body.radio_aplicado_km).toBe(9.5);
        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/cercanos',
            metodo: 'get',
            statusEsperado: 200,
            respuesta
        });
    });

    it('POST /api/v1/conductores/{conductor_id}/reserva cumple el contrato en 201 (RESERVADO)', async () => {
        redisMock.eval.mockResolvedValue([
            '201',
            'CREATED',
            JSON.stringify({
                conductor_id: CONDUCTOR_ID,
                solicitud_id: SOLICITUD_ID,
                estado_temporal: 'RESERVADO',
                actualizado_en: '2026-12-02T10:00:00.000Z',
                expira_en: '2026-12-02T10:10:00.000Z',
                idempotente: false
            })
        ]);

        const respuesta = await request(app)
            .post(`/api/v1/conductores/${CONDUCTOR_ID}/reserva`)
            .set('Idempotency-Key', 'idem-contrato-201')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_ID });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/reserva',
            metodo: 'post',
            statusEsperado: 201,
            respuesta
        });
    });

    it('POST /api/v1/conductores/{conductor_id}/reserva cumple el contrato en 200 (LIBERADO sin expira_en)', async () => {
        redisMock.eval.mockResolvedValue([
            '200',
            'RELEASED',
            JSON.stringify({
                conductor_id: CONDUCTOR_ID,
                solicitud_id: SOLICITUD_ID,
                estado_temporal: 'LIBERADO',
                actualizado_en: '2026-12-02T10:02:00.000Z',
                idempotente: false
            })
        ]);

        const respuesta = await request(app)
            .post(`/api/v1/conductores/${CONDUCTOR_ID}/reserva`)
            .set('Idempotency-Key', 'idem-contrato-200')
            .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_ID });

        expect(respuesta.body.expira_en).toBeUndefined();
        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/reserva',
            metodo: 'post',
            statusEsperado: 200,
            respuesta
        });
    });

    it('GET /api/v1/rutas/estimacion cumple el contrato en 200 (modo estimacion_local)', async () => {
        const respuesta = await request(app)
            .get('/api/v1/rutas/estimacion')
            .query({
                origen_latitud: '-27.4511',
                origen_longitud: '-58.9867',
                destino_latitud: '-27.4514',
                destino_longitud: '-58.9790',
                tipo_vehiculo: 'AUTO'
            });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/rutas/estimacion',
            metodo: 'get',
            statusEsperado: 200,
            respuesta
        });
    });

    it('POST /api/v1/geocodificaciones cumple el contrato en 200', async () => {
        const respuesta = await request(app)
            .post('/api/v1/geocodificaciones')
            .send({ direccion: 'French 414', localidad: 'Resistencia', pais: 'AR' });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/geocodificaciones',
            metodo: 'post',
            statusEsperado: 200,
            respuesta
        });
    });

    it('GET /health/live cumple el contrato en 200', async () => {
        const respuesta = await request(app).get('/health/live');

        validarRespuestaContraOpenApi({
            ruta: '/health/live',
            metodo: 'get',
            statusEsperado: 200,
            respuesta
        });
    });

    it('GET /health/ready cumple el contrato en 200', async () => {
        const respuesta = await request(app).get('/health/ready');

        validarRespuestaContraOpenApi({
            ruta: '/health/ready',
            metodo: 'get',
            statusEsperado: 200,
            respuesta
        });
    });
});


// 3. Validación de respuestas de error RFC 7807 contra contracts/openapi.yml

describe('Contrato OpenAPI — respuestas de error RFC 7807 (application/problem+json)', () => {
    it('PUT /ubicacion responde 400 Problem Details ante latitud fuera de rango', async () => {
        const respuesta = await request(app)
            .put(`/api/v1/conductores/${CONDUCTOR_ID}/ubicacion`)
            .send({ latitud: 95, longitud: -58.9867, timestamp_ubicacion: '2026-12-02T10:00:00Z' });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/ubicacion',
            metodo: 'put',
            statusEsperado: 400,
            respuesta
        });
    });

    it('PUT /ubicacion responde 409 Problem Details ante ubicación atrasada', async () => {
        redisMock.hgetall.mockResolvedValue({
            latitud: '-27.4511',
            longitud: '-58.9867',
            timestamp_ubicacion: '2026-12-02T10:05:00.000Z'
        });

        const respuesta = await request(app)
            .put(`/api/v1/conductores/${CONDUCTOR_ID}/ubicacion`)
            .send({ latitud: -27.4514, longitud: -58.9790, timestamp_ubicacion: '2026-12-02T10:00:00Z' });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/ubicacion',
            metodo: 'put',
            statusEsperado: 409,
            respuesta
        });
    });

    it('PUT /estado-operativo responde 409 Problem Details ante evento fuera de orden', async () => {
        redisMock.hgetall.mockResolvedValue({
            connected: 'true',
            available: 'true',
            timestamp_evento: '2026-12-02T10:05:00.000Z'
        });

        const respuesta = await request(app)
            .put(`/api/v1/conductores/${CONDUCTOR_ID}/estado-operativo`)
            .send({ connected: true, available: false, timestamp_evento: '2026-12-02T10:00:00Z' });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/estado-operativo',
            metodo: 'put',
            statusEsperado: 409,
            respuesta
        });
    });

    it('PUT /estado-operativo responde 422 Problem Details ante event_id reutilizado con otro body', async () => {
        redisMock.get.mockResolvedValue(
            JSON.stringify({ huella: 'huella-anterior-distinta', status: 201, respuesta: {} })
        );

        const respuesta = await request(app)
            .put(`/api/v1/conductores/${CONDUCTOR_ID}/estado-operativo`)
            .send({ event_id: EVENT_ID, connected: true, available: false });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/estado-operativo',
            metodo: 'put',
            statusEsperado: 422,
            respuesta
        });
    });

    it('GET /cercanos responde 401 Problem Details si JWT está activo y falta el token', async () => {
        vi.stubEnv('JWT_SECRETO', 'secreto-contrato-openapi-con-32-caracteres');

        const respuesta = await request(app)
            .get('/api/v1/conductores/cercanos')
            .query({ origen_latitud: '-27.4511', origen_longitud: '-58.9867', tipo_vehiculo: 'AUTO' });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/cercanos',
            metodo: 'get',
            statusEsperado: 401,
            respuesta
        });
    });

    it('GET /cercanos responde 503 Problem Details si M3 no responde', async () => {
        redisMock.geosearch.mockResolvedValue([[CONDUCTOR_ID, '1.25']]);
        pipeMock.exec.mockResolvedValue([
            [null, 1],
            [null, { connected: 'true', available: 'true' }],
            [null, 0]
        ]);
        fetchMock.mockRejectedValue(new Error('M3 inaccesible'));

        const respuesta = await request(app)
            .get('/api/v1/conductores/cercanos')
            .query({ origen_latitud: '-27.4511', origen_longitud: '-58.9867', tipo_vehiculo: 'AUTO' });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/cercanos',
            metodo: 'get',
            statusEsperado: 503,
            respuesta
        });
    });

    it('POST /reserva responde 404, 409 y 422 cumpliendo Problem Details', async () => {
        const ruta = `/api/v1/conductores/${CONDUCTOR_ID}/reserva`;

        redisMock.eval.mockResolvedValueOnce(['404', 'RESERVA_NO_ENCONTRADA', '']);
        const res404 = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-404')
            .send({ estado_temporal: 'LIBERADO', solicitud_id: SOLICITUD_ID });
        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/reserva',
            metodo: 'post',
            statusEsperado: 404,
            respuesta: res404
        });

        redisMock.eval.mockResolvedValueOnce(['409', 'CONDUCTOR_RESERVADO', '']);
        const res409 = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-409')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_ID });
        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/reserva',
            metodo: 'post',
            statusEsperado: 409,
            respuesta: res409
        });

        redisMock.eval.mockResolvedValueOnce(['422', 'IDEMPOTENCY_PAYLOAD_MISMATCH', '']);
        const res422 = await request(app)
            .post(ruta)
            .set('Idempotency-Key', 'idem-422')
            .send({ estado_temporal: 'RESERVADO', solicitud_id: SOLICITUD_ID });
        validarRespuestaContraOpenApi({
            ruta: '/api/v1/conductores/{conductor_id}/reserva',
            metodo: 'post',
            statusEsperado: 422,
            respuesta: res422
        });
    });

    it('GET /rutas/estimacion responde 400 Problem Details si faltan coordenadas', async () => {
        const respuesta = await request(app).get('/api/v1/rutas/estimacion');

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/rutas/estimacion',
            metodo: 'get',
            statusEsperado: 400,
            respuesta
        });
    });

    it('POST /geocodificaciones responde 400 Problem Details si direccion está vacía', async () => {
        const respuesta = await request(app).post('/api/v1/geocodificaciones').send({ direccion: '' });

        validarRespuestaContraOpenApi({
            ruta: '/api/v1/geocodificaciones',
            metodo: 'post',
            statusEsperado: 400,
            respuesta
        });
    });

    it('GET /health/ready responde 503 Problem Details si Redis no contesta', async () => {
        redisMock.ping.mockRejectedValue(new Error('Redis desconectado'));

        const respuesta = await request(app).get('/health/ready');

        validarRespuestaContraOpenApi({
            ruta: '/health/ready',
            metodo: 'get',
            statusEsperado: 503,
            respuesta
        });
    });
});