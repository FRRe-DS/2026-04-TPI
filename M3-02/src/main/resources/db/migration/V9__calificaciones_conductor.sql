-- =============================================================
-- V9: calificaciones al conductor (contrato M3 2.0.0,
--     POST /conductores/{id_conductor}/calificaciones, la invoca M6)
-- =============================================================
-- Una calificación por conductor y viaje. id_viaje es el id del viaje en M6 o, si la oferta llegó por lote,
-- el solicitud_id de M5 (que M6 guarda como requestId).
CREATE TABLE driver_ratings (
    id        UUID PRIMARY KEY,
    driver_id UUID NOT NULL REFERENCES drivers(id),
    id_viaje  UUID NOT NULL,
    puntaje   INTEGER NOT NULL CHECK (puntaje BETWEEN 1 AND 5),
    fecha     TIMESTAMPTZ NOT NULL,
    UNIQUE (driver_id, id_viaje)
);
