package ar.edu.utn.frre.m3.application.solicitud;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Puerto de salida: ofertas guardadas en {@code driver_offers}. */
public interface SolicitudRepository {
    Optional<Solicitud> findById(UUID id);
    Optional<Solicitud> findByIdSolicitudM5(UUID idSolicitudM5);
    Optional<Solicitud> findByDriverAndViaje(UUID driverId, UUID idViaje);
    List<Solicitud> findByDriver(UUID driverId);
    void insert(Solicitud solicitud);
    /** Guarda {@code updated} sólo si la versión guardada sigue siendo {@code expectedVersion}. */
    boolean updateIfVersion(Solicitud updated, long expectedVersion);
    /** Hay una oferta ACEPTADO del conductor cuyo {@code id_viaje} o {@code solicitud_id} de M5 es el valor dado. */
    boolean existsAccepted(UUID driverId, UUID idViajeOSolicitud);
    /** La oferta ACEPTADO del conductor para esa solicitud de M5 (la que completa {@code TripCreated} de M6). */
    default Optional<Solicitud> findAcceptedBySolicitudM5(UUID driverId, UUID solicitudIdM5) {
        return findByDriver(driverId).stream()
                .filter(s -> s.estado() == EstadoSolicitud.ACEPTADO && solicitudIdM5.equals(s.solicitudIdM5())).findFirst();
    }
}
