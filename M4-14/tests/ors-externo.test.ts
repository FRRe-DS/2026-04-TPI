import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calcularRutaORS, geocodificarDireccionORS } from '../src/mapas.js';

// La clave se carga sola desde .env (ver vitest.config.ts). Sin clave, todo el bloque se saltea.
const tieneApiKey = Boolean(process.env.ORS_API_KEY && process.env.ORS_API_KEY.trim().length > 10);

// mapas.ts, ante CUALQUIER error de HeiGIT (clave inválida, cuota, timeout, sin internet),
// responde con su plan B local. Por eso un resultado "correcto" no prueba que se haya llamado al servidor real:
// espiamos fetch para verificar que HeiGIT realmente respondió 200.
type LlamadaHttp = { url: string; status: number; error?: string };
let llamadas: LlamadaHttp[] = [];

function exigirRespuestaRealDeHeigit(): void {
    expect(llamadas, 'No se hizo ninguna llamada HTTP a HeiGIT (¿se usó el plan B local?)').toHaveLength(1);
    const { url, status, error } = llamadas[0];
    expect(error, `No hubo respuesta de HeiGIT (timeout o sin conexión a internet): ${error}`).toBeUndefined();
    expect(url.startsWith(process.env.ORS_BASE_URL ?? 'https://api.heigit.org')).toBe(true);
    expect(
        status,
        `HeiGIT respondió HTTP ${status}: 401/403 = clave inválida, 429 = cuota agotada, 5xx = servidor caído`
    ).toBe(200);
}

describe.runIf(tieneApiKey)('Prueba REAL contra servidor externo HeiGIT (api.heigit.org)', () => {
    beforeEach(() => {
        llamadas = [];
        const fetchReal = globalThis.fetch;
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args: Parameters<typeof fetch>) => {
            try {
                const respuesta = await fetchReal(...args);
                llamadas.push({ url: String(args[0]), status: respuesta.status });
                return respuesta;
            } catch (e) {
                llamadas.push({ url: String(args[0]), status: 0, error: String(e) });
                throw e;
            }
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('Ruta real 1: Plaza 25 de Mayo -> UTN FRRe (Resistencia)', async () => {
        const res = await calcularRutaORS(-27.4511, -58.9867, -27.4514, -58.9790, 'AUTO');
        console.log('Respuesta real HeiGIT (Plaza -> UTN):', res);

        exigirRespuestaRealDeHeigit();
        expect(res.fuente).toBe('openrouteservice');
        expect(res.distancia_estimada_km).toBeGreaterThanOrEqual(0.8);
        expect(res.distancia_estimada_km).toBeLessThanOrEqual(2.2);
        expect(res.eta_minutos).toBeGreaterThanOrEqual(1);
        expect(res.eta_minutos).toBeLessThanOrEqual(7);
    });

    it('Ruta real 2: Plaza 25 de Mayo -> Shopping Sarmiento (Resistencia)', async () => {
        const res = await calcularRutaORS(-27.4511, -58.9867, -27.4368, -58.9698, 'AUTO');
        console.log('Respuesta real HeiGIT (Plaza -> Shopping):', res);

        exigirRespuestaRealDeHeigit();
        expect(res.fuente).toBe('openrouteservice');
        expect(res.distancia_estimada_km).toBeGreaterThanOrEqual(2.3);
        expect(res.distancia_estimada_km).toBeLessThanOrEqual(3.5);
        expect(res.eta_minutos).toBeGreaterThanOrEqual(4);
        expect(res.eta_minutos).toBeLessThanOrEqual(9);
    });

    it('Ruta real 3: Plaza 25 de Mayo -> Aeropuerto Internacional Resistencia (Ruta 11)', async () => {
        // Coordenada exacta sobre Ruta Nacional 11 en el acceso al aeropuerto
        const res = await calcularRutaORS(-27.4511, -58.9867, -27.4492, -59.0436, 'AUTO');
        console.log('Respuesta real HeiGIT (Plaza -> Aeropuerto):', res);

        exigirRespuestaRealDeHeigit();
        expect(res.fuente).toBe('openrouteservice');
        expect(res.distancia_estimada_km).toBeGreaterThanOrEqual(6.5);
        expect(res.distancia_estimada_km).toBeLessThanOrEqual(11.5);
        expect(res.eta_minutos).toBeGreaterThanOrEqual(9);
        expect(res.eta_minutos).toBeLessThanOrEqual(18);
    });

    it('Geocodificación real: "French 414, Resistencia, Argentina" en Pelias (HeiGIT)', async () => {
        const coincidencias = await geocodificarDireccionORS('French 414', 'Resistencia', 'Argentina');
        console.log('Respuesta real Pelias (French 414):', coincidencias);

        // "French 414" también está en el catálogo local de mapas.ts: sin esta verificación,
        // este test pasaría aunque Pelias nunca hubiera respondido.
        exigirRespuestaRealDeHeigit();
        expect(coincidencias.length).toBeGreaterThan(0);
        expect(coincidencias[0].latitud).toBeCloseTo(-27.45, 1);
        expect(coincidencias[0].longitud).toBeCloseTo(-58.98, 1);
    });
});