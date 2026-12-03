import type { Request, Response, NextFunction } from 'express';

export interface InvalidParam { name: string; reason: string }

export interface ProblemOptions {
    status: number;                    // 400-599, coincide con el HTTP
    title: string;                     // resumen estable del tipo de problema
    detail: string;                    // obligatorio en el contrato; sin secretos ni datos internos
    type?: string;                     // omitir => 'about:blank' (errores genéricos)
    code?: string;                     // solo errores de dominio, p. ej. CONDUCTOR_RESERVADO
    invalidParams?: InvalidParam[];    // errores de validación
    retryAfterSeconds?: number;        // 429 / 503
}

// Ruta sin query string: la query puede traer coordenadas (privacidad, RNF-19)
const pathOnly = (req: Request): string => req.originalUrl.split('?')[0];

export function logError(req: Request, err: unknown): void {
    console.error(JSON.stringify({
        level: 'error',
        trace_id: req.id,
        method: req.method,
        path: pathOnly(req),
        message: err instanceof Error ? err.message : String(err),
    }));
}

export function sendProblem(req: Request, res: Response, opts: ProblemOptions): Response {
    const body = {
        type: opts.type ?? 'about:blank',
        title: opts.title,
        status: opts.status,
        detail: opts.detail,
        instance: pathOnly(req),
        ...(opts.code && { code: opts.code }),
        trace_id: req.id,
        ...(opts.invalidParams && { invalid_params: opts.invalidParams }),
    };
    if (opts.retryAfterSeconds) res.setHeader('Retry-After', String(opts.retryAfterSeconds));
    return res.status(opts.status).type('application/problem+json').json(body);
}

export function notFoundHandler(req: Request, res: Response): Response {
    return sendProblem(req, res, {
        status: 404,
        title: 'Recurso no encontrado',
        detail: 'La ruta solicitada no existe.',
    });
}

// Middleware global (4 parámetros: así lo reconoce Express)
export function errorHandler(err: any, req: Request, res: Response, next: NextFunction): Response | void {
    if (res.headersSent) return next(err);

    // JSON malformado u otros rechazos 4xx de express.json()
    if (err?.type === 'entity.parse.failed' || (err?.status >= 400 && err?.status < 500)) {
        return sendProblem(req, res, {
            status: 400,
            title: 'Solicitud inválida',
            detail: 'El cuerpo de la petición no es un JSON válido.',
        });
    }

    logError(req, err);
    return sendProblem(req, res, {
        status: 500,
        title: 'Error interno',
        detail: 'Ocurrió un error inesperado.',
    });
}