-- =============================================================
-- V10: eventos de viaje de M6 por RabbitMQ (contrato M6 3.0.0)
-- =============================================================
-- Cada evento (TripCreated, TripCompleted, TripCancelled) se procesa una sola vez: M6 pide deduplicar por eventId.
CREATE TABLE processed_events (
    event_id     UUID PRIMARY KEY,
    event_type   VARCHAR(40) NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL
);

-- Qué solicitud de M5 (requestId de M6) corresponde a qué viaje de M6 y a qué conductor. Se guarda con TripCreated,
-- llegue antes o después de que la oferta quede ACEPTADO. Sirve para saber si un fin o una cancelación es del viaje
-- actual del conductor y para que la calificación de M6 (con su tripId) encuentre la oferta.
CREATE TABLE trip_links (
    request_id UUID PRIMARY KEY,
    trip_id    UUID NOT NULL UNIQUE,
    driver_id  UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);
