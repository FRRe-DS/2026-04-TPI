package ar.edu.utn.frre.m3.application.solicitud;

import java.time.Instant;
import java.util.Collection;
import java.util.Comparator;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Oferta de viaje que M5 le hizo a un conductor, guardada en M3 ({@code Solicitud} del contrato M3 3.0.1).
 *
 * @param idSolicitudM5 id de la oferta en M5 ({@code oferta_id} del lote)
 * @param idViaje       id del viaje en M6; null si llegó por lote (M5 todavía no creó el viaje)
 * @param solicitudIdM5 id de la solicitud en M5 ({@code solicitud_id} del lote)
 * @param tipoVehiculo  tipo de vehículo del lote ({@code AUTO} o {@code MOTO})
 * @param version       contador para aplicar cambios sólo si nadie más la modificó
 */
public record Solicitud(UUID id, UUID driverId, UUID idSolicitudM5, UUID idViaje, UUID solicitudIdM5, String tipoServicio,
        PuntoViaje origen, PuntoViaje destino, EstadoSolicitud estado, Instant venceEn, String respuesta, Instant horaRta,
        Instant createdAt, long version, String tipoVehiculo) {

    public Solicitud(UUID id, UUID driverId, UUID idSolicitudM5, UUID idViaje, UUID solicitudIdM5, String tipoServicio,
            PuntoViaje origen, PuntoViaje destino, EstadoSolicitud estado, Instant venceEn, String respuesta, Instant horaRta,
            Instant createdAt, long version) {
        this(id, driverId, idSolicitudM5, idViaje, solicitudIdM5, tipoServicio, origen, destino, estado, venceEn,
                respuesta, horaRta, createdAt, version, "AUTO");
    }

    Solicitud withAnswer(EstadoSolicitud nuevo, String respuesta, Instant horaRta) {
        return new Solicitud(id, driverId, idSolicitudM5, idViaje, solicitudIdM5, tipoServicio, origen, destino, nuevo, venceEn,
                respuesta, horaRta, createdAt, version + 1, tipoVehiculo);
    }

    /** La oferta ACEPTADO más reciente (por {@code hora_rta}, o por {@code created_at} si no tiene): el viaje actual del conductor. */
    public static Optional<Solicitud> latestAccepted(Collection<Solicitud> offers) {
        return offers.stream().filter(s -> s.estado() == EstadoSolicitud.ACEPTADO)
                .max(Comparator.comparing(s -> s.horaRta() == null ? s.createdAt() : s.horaRta()));
    }

    /** La misma oferta con el viaje de M6 que informó {@code TripCreated} (T8). */
    public Solicitud withIdViaje(UUID viaje) {
        return new Solicitud(id, driverId, idSolicitudM5, viaje, solicitudIdM5, tipoServicio, origen, destino, estado, venceEn,
                respuesta, horaRta, createdAt, version + 1, tipoVehiculo);
    }

    boolean expiredAt(Instant now) {
        return !venceEn.isAfter(now);
    }

    /** Mismos datos de negocio (para reconocer un reenvío idéntico de M5). */
    boolean sameOfferAs(Solicitud other) {
        return driverId.equals(other.driverId) && idSolicitudM5.equals(other.idSolicitudM5)
                && Objects.equals(idViaje, other.idViaje) && Objects.equals(solicitudIdM5, other.solicitudIdM5)
                && tipoServicio.equals(other.tipoServicio) && Objects.equals(tipoVehiculo, other.tipoVehiculo)
                && origen.equals(other.origen) && destino.equals(other.destino)
                && venceEn.equals(other.venceEn);
    }
}
