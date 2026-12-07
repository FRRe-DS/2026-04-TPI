package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.domain.DriverOperationalState;

/**
 * Filtros de {@code GET /conductores} (contrato M3 2.0.0), combinados con "y". Cada uno puede ser null (no se filtra).
 * {@code tipoVehiculo}: AUTO o MOTO. {@code tipoServicio}: PASAJEROS o ENVIOS (al menos un vehículo APROBADO con ese servicio).
 */
public record DriverFilter(DriverOperationalState estado, Boolean habilitado, String tipoVehiculo, String tipoServicio) {}
