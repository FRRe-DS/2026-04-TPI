const ORS_BASE_URL = process.env.ORS_BASE_URL || 'https://api.heigit.org';
const ORS_TIMEOUT_MS = Number(process.env.ORS_TIMEOUT_MS || 4000);

export interface ResultadoRuta {
    distancia_estimada_km: number;
    eta_minutos: number;
    calculado_en: string;
    fuente: 'openrouteservice' | 'estimacion_local';
}

export interface CoincidenciaGeocodificacion {
    latitud: number;
    longitud: number;
    etiqueta: string;
    confianza: number;
}

// Plan B matemático (Haversine * 1.3 para simular calles urbanas) si ORS falla o no hay key
function calcularRutaFallback(
    origenLat: number,
    origenLon: number,
    destinoLat: number,
    destinoLon: number,
    tipoVehiculo: string
): ResultadoRuta {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(destinoLat - origenLat);
    const dLon = toRad(destinoLon - origenLon);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(origenLat)) * Math.cos(toRad(destinoLat)) * Math.sin(dLon / 2) ** 2;

    const distanciaLinealKm = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distanciaUrbanaKm = Number((distanciaLinealKm * 1.3).toFixed(2));
    const velocidadKmh = tipoVehiculo.toUpperCase() === 'MOTO' ? 35 : 25;
    const etaMinutos = Math.max(1, Math.round((distanciaUrbanaKm / velocidadKmh) * 60));

    return {
        distancia_estimada_km: distanciaUrbanaKm,
        eta_minutos: etaMinutos,
        calculado_en: new Date().toISOString(),
        fuente: 'estimacion_local'
    };
}

// 1. Calcular distancia y ETA real por calles usando OpenRouteService (HeiGIT)
export async function calcularRutaORS(
    origenLat: number,
    origenLon: number,
    destinoLat: number,
    destinoLon: number,
    tipoVehiculo = 'AUTO'
): Promise<ResultadoRuta> {
    const apiKey = process.env.ORS_API_KEY?.trim();

    if (!apiKey) {
        return calcularRutaFallback(origenLat, origenLon, destinoLat, destinoLon, tipoVehiculo);
    }

    try {
        // IMPORTANTE: OpenRouteService exige las coordenadas en orden longitud,latitud
        const url =
            `${ORS_BASE_URL}/openrouteservice/v2/directions/driving-car` +
            `?start=${origenLon},${origenLat}&end=${destinoLon},${destinoLat}`;

        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Authorization: apiKey,
                Accept: 'application/geo+json, application/json'
            },
            signal: AbortSignal.timeout(ORS_TIMEOUT_MS)
        });

        if (!response.ok) {
            throw new Error(`ORS respondió HTTP ${response.status}`);
        }

        const data = (await response.json()) as {
            features?: Array<{
                properties?: {
                    summary?: { distance?: number; duration?: number };
                };
            }>;
        };

        const summary = data.features?.[0]?.properties?.summary;
        if (!summary || typeof summary.distance !== 'number' || typeof summary.duration !== 'number') {
            throw new Error('Respuesta de ORS sin summary válido');
        }

        // ORS devuelve distance en metros y duration en segundos
        const distanciaKm = Number((summary.distance / 1000).toFixed(2));
        const factorVehiculo = tipoVehiculo.toUpperCase() === 'MOTO' ? 0.85 : 1;
        const etaMinutos = Math.max(1, Math.round((summary.duration / 60) * factorVehiculo));

        return {
            distancia_estimada_km: distanciaKm,
            eta_minutos: etaMinutos,
            calculado_en: new Date().toISOString(),
            fuente: 'openrouteservice'
        };
    } catch {
        // Si HeiGIT tarda más de ORS_TIMEOUT_MS o devuelve error, responde el fallback sin romper la API
        return calcularRutaFallback(origenLat, origenLon, destinoLat, destinoLon, tipoVehiculo);
    }
}

// Catálogo local de Resistencia como respaldo para geocodificación
const CATALOGO_LOCAL: Array<{ claves: string[]; latitud: number; longitud: number; etiqueta: string }> = [
    {
        claves: ['plaza 25 de mayo', '25 de mayo'],
        latitud: -27.4511,
        longitud: -58.9867,
        etiqueta: 'Plaza 25 de Mayo, Resistencia, Chaco, Argentina'
    },
    {
        claves: ['utn', 'french 414', 'frre'],
        latitud: -27.4514,
        longitud: -58.9790,
        etiqueta: 'UTN FRRe, French 414, Resistencia, Chaco, Argentina'
    },
    {
        claves: ['shopping sarmiento', 'sarmiento 2600'],
        latitud: -27.4368,
        longitud: -58.9698,
        etiqueta: 'Shopping Sarmiento, Av. Sarmiento 2600, Resistencia, Chaco, Argentina'
    },
    {
        claves: ['aeropuerto'],
        latitud: -27.4455,
        longitud: -59.0561,
        etiqueta: 'Aeropuerto Internacional Resistencia, Chaco, Argentina'
    }
];

function geocodificarFallback(direccion: string, localidad: string, pais: string): CoincidenciaGeocodificacion[] {
    const normalizada = direccion.trim().toLowerCase();
    const encontrada = CATALOGO_LOCAL.find((item) =>
        item.claves.some((clave) => normalizada.includes(clave))
    );

    if (encontrada) {
        return [
            {
                latitud: encontrada.latitud,
                longitud: encontrada.longitud,
                etiqueta: encontrada.etiqueta,
                confianza: 0.9
            }
        ];
    }

    return [
        {
            latitud: -27.4511,
            longitud: -58.9867,
            etiqueta: `${direccion}, ${localidad}, ${pais}`,
            confianza: 0.5
        }
    ];
}

// 2. Convertir dirección de texto en coordenadas usando Pelias (HeiGIT)
export async function geocodificarDireccionORS(
    direccion: string,
    localidad = 'Resistencia',
    pais = 'Argentina'
): Promise<CoincidenciaGeocodificacion[]> {
    const apiKey = process.env.ORS_API_KEY?.trim();

    if (!apiKey) {
        return geocodificarFallback(direccion, localidad, pais);
    }

    try {
        const consulta = `${direccion}, ${localidad}, ${pais}`;
        const url = `${ORS_BASE_URL}/pelias/v1/search?text=${encodeURIComponent(consulta)}&size=3`;

        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Authorization: apiKey,
                Accept: 'application/json'
            },
            signal: AbortSignal.timeout(ORS_TIMEOUT_MS)
        });

        if (!response.ok) {
            throw new Error(`Pelias respondió HTTP ${response.status}`);
        }

        const data = (await response.json()) as {
            features?: Array<{
                geometry?: { coordinates?: [number, number] };
                properties?: { label?: string; confidence?: number };
            }>;
        };

        const coincidencias = (data.features || [])
            .filter((f) => Array.isArray(f.geometry?.coordinates) && f.geometry!.coordinates!.length >= 2)
            .map((f) => {
                const [lon, lat] = f.geometry!.coordinates!;
                return {
                    latitud: lat,
                    longitud: lon,
                    etiqueta: f.properties?.label || consulta,
                    confianza: typeof f.properties?.confidence === 'number' ? f.properties.confidence : 0.85
                };
            });

        if (coincidencias.length === 0) {
            return geocodificarFallback(direccion, localidad, pais);
        }

        return coincidencias;
    } catch {
        return geocodificarFallback(direccion, localidad, pais);
    }
}