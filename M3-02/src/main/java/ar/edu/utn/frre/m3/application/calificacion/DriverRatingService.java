package ar.edu.utn.frre.m3.application.calificacion;

import ar.edu.utn.frre.m3.application.exception.CalificacionDuplicadaException;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import java.time.Clock;
import java.util.Collection;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Objects;
import java.util.UUID;

/**
 * Contrato M3 3.0.1 · {@code POST /conductores/{id_conductor}/calificaciones}. La invoca M2 (rol servicio) cuando el
 * pasajero califica un viaje. M3 no consulta a M2 ni a M6 y valida sólo lo que tiene:
 * <ul>
 *   <li>{@code puntaje} entre 1 y 5 (si no, 422 DATOS_INVALIDOS);</li>
 *   <li>que el conductor exista (si no, 404 NO_ENCONTRADO);</li>
 *   <li>que no esté calificado con otro puntaje (409 CALIFICACION_DUPLICADA). Un reenvío idéntico devuelve la existente.</li>
 * </ul>
 */
public class DriverRatingService {

    private final DriverRatingRepository ratings;
    private final SolicitudRepository offers;
    private final DriverRepository drivers;
    private final Clock clock;

    public DriverRatingService(DriverRatingRepository ratings, SolicitudRepository offers, DriverRepository drivers, Clock clock) {
        this.ratings = Objects.requireNonNull(ratings);
        this.offers = Objects.requireNonNull(offers);
        this.drivers = Objects.requireNonNull(drivers);
        this.clock = Objects.requireNonNull(clock);
    }

    public CalificacionConductor rate(UUID driverId, UUID idViaje, int puntaje) {
        if (puntaje < 1 || puntaje > 5) throw new DomainValidationException("puntaje debe estar entre 1 y 5.");
        if (drivers.findById(driverId).isEmpty()) throw new DriverNotFoundException(driverId);
        var existing = ratings.findByDriverAndViaje(driverId, idViaje);
        if (existing.isPresent()) return replay(existing.get(), puntaje);
        CalificacionConductor nueva = new CalificacionConductor(UUID.randomUUID(), idViaje, driverId, puntaje, clock.instant());
        if (ratings.insert(nueva)) return nueva;
        // Otro pedido igual ganó la carrera: se aplica la misma regla contra el que quedó guardado.
        return replay(ratings.findByDriverAndViaje(driverId, idViaje).orElseThrow(), puntaje);
    }

    public RatingSummary summary(UUID driverId) {
        return ratings.summary(driverId);
    }

    /** Resumen de cada conductor pedido, con una sola consulta (para {@code GET /conductores}). */
    public Map<UUID, RatingSummary> summaries(Collection<UUID> driverIds) {
        return ratings.summaries(driverIds);
    }

    private static CalificacionConductor replay(CalificacionConductor saved, int puntaje) {
        if (saved.puntaje() != puntaje) throw new CalificacionDuplicadaException("El viaje ya fue calificado con otro puntaje.");
        return saved;
    }
}
