import type { Request, Response, NextFunction } from 'express';
import { jwtVerify, createRemoteJWKSet, type JWTPayload, type JWTVerifyOptions } from 'jose';
import { sendProblem } from '../errors/problem.js';

// Autenticación de los módulos que consumen M4 (RNF de seguridad).
// El contrato exige "Authorization: Bearer <JWT>" emitido por M1 en todas las
// rutas /api/v1; /health/live y /health/ready no exigen token.
//
// Configuración (variables de entorno), según cómo firme M1 los tokens:
//   JWT_SECRETO    -> clave compartida, algoritmo HS256
//   JWT_JWKS_URL   -> URL con las claves públicas de M1 (RS256 o ES256)
//   JWT_EMISOR     -> opcional: valor esperado del claim "iss"
//   JWT_AUDIENCIA  -> opcional: valor esperado del claim "aud"
// Si no hay JWT_SECRETO ni JWT_JWKS_URL, la autenticación queda desactivada:
// así M4 sigue funcionando con los clientes actuales hasta que M1 entregue la clave.

declare global {
    namespace Express {
        interface Request {
            auth?: JWTPayload;
        }
    }
}

const ALGORITMOS_SECRETO = ['HS256'];
const ALGORITMOS_JWKS = ['RS256', 'ES256'];

// Las claves públicas se descargan una sola vez por URL y se reutilizan.
const jwksPorUrl = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

// Se lee en cada pedido para que los tests puedan cambiar la configuración.
function leerConfiguracion() {
    return {
        secreto: process.env.JWT_SECRETO || '',
        jwksUrl: process.env.JWT_JWKS_URL || '',
        emisor: process.env.JWT_EMISOR || '',
        audiencia: process.env.JWT_AUDIENCIA || '',
    };
}

export function autenticacionActiva(): boolean {
    const { secreto, jwksUrl } = leerConfiguracion();
    return Boolean(secreto || jwksUrl);
}

async function verificarToken(token: string): Promise<JWTPayload> {
    const { secreto, jwksUrl, emisor, audiencia } = leerConfiguracion();
    const opciones: JWTVerifyOptions = {
        ...(emisor && { issuer: emisor }),
        ...(audiencia && { audience: audiencia }),
    };

    if (jwksUrl) {
        if (!jwksPorUrl.has(jwksUrl)) jwksPorUrl.set(jwksUrl, createRemoteJWKSet(new URL(jwksUrl)));
        const { payload } = await jwtVerify(token, jwksPorUrl.get(jwksUrl)!, { ...opciones, algorithms: ALGORITMOS_JWKS });
        return payload;
    }

    const clave = new TextEncoder().encode(secreto);
    const { payload } = await jwtVerify(token, clave, { ...opciones, algorithms: ALGORITMOS_SECRETO });
    return payload;
}

function noAutenticado(req: Request, res: Response, detail: string): Response {
    // RFC 6750: el 401 indica cómo autenticarse
    res.setHeader('WWW-Authenticate', 'Bearer');
    return sendProblem(req, res, {
        status: 401,
        title: 'No autenticado',
        detail,
    });
}

export async function autenticacion(req: Request, res: Response, next: NextFunction): Promise<Response | void> {
    if (!autenticacionActiva()) return next();

    const encabezado = req.header('Authorization') || '';
    const [esquema, token] = encabezado.split(' ');
    if (esquema?.toLowerCase() !== 'bearer' || !token) {
        return noAutenticado(req, res, 'Falta el token de acceso (Authorization: Bearer <JWT>).');
    }

    try {
        req.auth = await verificarToken(token);
        return next();
    } catch {
        // No se devuelve el motivo exacto (firma, vencimiento, emisor) para no dar pistas a un atacante
        return noAutenticado(req, res, 'El token de acceso no es válido o venció.');
    }
}