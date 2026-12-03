import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';
const VALID_ID = /^[A-Za-z0-9._-]{1,128}$/;

declare global {
    namespace Express {
        interface Request {
            id: string;
        }
    }
}

export function requestId(req: Request, res: Response, next: NextFunction): void {
    // Si un middleware anterior (observarHttp) ya eligió el ID y lo puso en la respuesta,
    // se reutiliza: así el cliente, los logs y los errores usan el mismo identificador.
    const yaAsignado = res.getHeader(REQUEST_ID_HEADER);
    const incoming = req.header(REQUEST_ID_HEADER);

    let id: string;
    if (typeof yaAsignado === 'string' && VALID_ID.test(yaAsignado)) id = yaAsignado;
    else if (incoming && VALID_ID.test(incoming)) id = incoming;
    else id = randomUUID();

    req.id = id;
    res.setHeader(REQUEST_ID_HEADER, id);
    next();
}