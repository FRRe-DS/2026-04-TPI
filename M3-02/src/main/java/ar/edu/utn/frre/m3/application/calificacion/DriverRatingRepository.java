package ar.edu.utn.frre.m3.application.calificacion;

import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/** Puerto de salida: calificaciones al conductor ({@code driver_ratings}, una por conductor y viaje). */
public interface DriverRatingRepository {
    Optional<CalificacionConductor> findByDriverAndViaje(UUID driverId, UUID idViaje);
    /** Devuelve {@code false} si ya había una calificación de ese conductor para ese viaje (otro pedido ganó). */
    boolean insert(CalificacionConductor calificacion);
    RatingSummary summary(UUID driverId);

    /**
     * Resumen de calificaciones de cada conductor pedido (sin calificaciones: promedio null y cantidad 0).
     * {@code GET /conductores} la usa para no consultar conductor por conductor; el adaptador de base la resuelve con
     * una sola consulta.
     */
    default Map<UUID, RatingSummary> summaries(Collection<UUID> driverIds) {
        Map<UUID, RatingSummary> byDriver = new HashMap<>();
        driverIds.forEach(id -> byDriver.put(id, summary(id)));
        return byDriver;
    }
}
