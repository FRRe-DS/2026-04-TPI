-- =============================================================
-- V11: soporte completo para el contrato común M3 3.0.1
-- =============================================================
ALTER TABLE drivers ALTER COLUMN email TYPE VARCHAR(255);

ALTER TABLE documents ADD COLUMN IF NOT EXISTS categoria VARCHAR(10);
ALTER TABLE documents ALTER COLUMN issuing_entity TYPE VARCHAR(255);
ALTER TABLE documents ALTER COLUMN storage_reference TYPE VARCHAR(500);

ALTER TABLE vehicles ALTER COLUMN make TYPE VARCHAR(80);
ALTER TABLE vehicles ALTER COLUMN model TYPE VARCHAR(80);

ALTER TABLE driver_offers ADD COLUMN IF NOT EXISTS tipo_vehiculo VARCHAR(20);
