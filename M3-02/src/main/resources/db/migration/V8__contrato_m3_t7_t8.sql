-- =============================================================
-- V8: alineación de T7 y T8 con los contratos de la cátedra
--     (M3 2.0.0, M4 G03 1.0.0, M5 G04 1.5.3, M6 1.0.0)
-- =============================================================

-- OCUPADO del contrato M3 2.0.0: lo asigna M3 cuando M5 confirma la aceptación.
ALTER TABLE availability_intents ADD COLUMN occupied BOOLEAN NOT NULL DEFAULT FALSE;

-- El contrato permite un conductor conectado sin vehículo activo (id_vehiculo_activo: null).
ALTER TABLE availability_intents ALTER COLUMN vehicle_id DROP NOT NULL;

-- Última ubicación de cada conductor (contrato M3 2.0.0: "la ubicación persistida"). Sobrevive a un reinicio.
CREATE TABLE driver_locations (
    driver_id   UUID PRIMARY KEY REFERENCES drivers(id),
    latitude    DOUBLE PRECISION NOT NULL,
    longitude   DOUBLE PRECISION NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL
);

-- Ofertas de M5 a los conductores ("solicitudes" del contrato M3 2.0.0). Llegan de a una
-- (POST /conductores/{id}/solicitudes) o por lote (POST /solicitudes/ofertas/lotes, acuerdo con M5 del 29/11).
-- id_viaje es NULL cuando la oferta llegó por lote (M5 todavía no creó el viaje en M6); el UNIQUE ignora los NULL.
CREATE TABLE driver_offers (
    id              UUID PRIMARY KEY,
    driver_id       UUID NOT NULL REFERENCES drivers(id),
    id_solicitud_m5 UUID NOT NULL UNIQUE,
    id_viaje        UUID,
    solicitud_id_m5 UUID,
    tipo_servicio   VARCHAR(20) NOT NULL,
    origen_lat      DOUBLE PRECISION NOT NULL,
    origen_lon      DOUBLE PRECISION NOT NULL,
    origen_dir      VARCHAR(300),
    destino_lat     DOUBLE PRECISION NOT NULL,
    destino_lon     DOUBLE PRECISION NOT NULL,
    destino_dir     VARCHAR(300),
    estado          VARCHAR(20) NOT NULL,
    vence_en        TIMESTAMPTZ NOT NULL,
    respuesta       VARCHAR(20),
    hora_rta        TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL,
    version         BIGINT NOT NULL,
    UNIQUE (driver_id, id_viaje)
);
CREATE INDEX idx_driver_offers_driver ON driver_offers(driver_id, created_at);
