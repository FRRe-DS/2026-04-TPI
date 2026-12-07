package ar.edu.utn.frre.m3.application.usecase;

import java.util.UUID;

/**
 * Pedido de {@code PATCH /conductores/{id}/estado} (contrato M3 2.0.0). {@code estado} puede ser null (no se pidió);
 * {@code vehicleProvided} distingue "no vino el campo" (se conserva el vehículo) de {@code null} explícito (se quita).
 */
public record UpdateDriverStateCommand(UUID driverId, String estado, boolean vehicleProvided, UUID vehicleId,
        Double latitude, Double longitude, String actor, String correlationId) {}
