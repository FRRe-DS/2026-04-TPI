package ar.edu.utn.frre.m3.application.viaje;

import ar.edu.utn.frre.m3.application.location.GeoPosition;
import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.solicitud.Solicitud;
import ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository;
import ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * T8 · Eventos de viaje de M6 por RabbitMQ (contrato M6 3.0.0): {@code TripCreated}, {@code TripCompleted} y
 * {@code TripCancelled}. Cada evento se procesa una sola vez (por {@code eventId}).
 *
 * <p>Con el fin o la cancelación, el conductor pasa de OCUPADO a CONECTADO sólo si el evento es de su viaje <b>actual</b>
 * (la oferta ACEPTADO más reciente). Vale como prueba: el {@code tripId} es el {@code id_viaje} de la oferta, o el
 * {@code TripCreated} vinculó ese viaje a la solicitud de M5 de la oferta, o (cancelación) el {@code requestId} es esa
 * solicitud. Si no se puede comprobar, no se libera: un aviso atrasado del viaje anterior no puede liberarlo en medio del
 * siguiente, y si hay dudas el conductor sale con "Quedar disponible".
 */
public class TripEventService {

    private static final Logger log = LoggerFactory.getLogger(TripEventService.class);

    private final ProcessedEventRepository processed;
    private final TripLinkRepository links;
    private final SolicitudRepository offers;
    private final DriverOccupancyService occupancy;
    private final LocationSimulationService locations;
    private final UnitOfWork transactions;
    private final Clock clock;

    public TripEventService(ProcessedEventRepository processed, TripLinkRepository links, SolicitudRepository offers,
            DriverOccupancyService occupancy, LocationSimulationService locations, UnitOfWork transactions, Clock clock) {
        this.processed = Objects.requireNonNull(processed);
        this.links = Objects.requireNonNull(links);
        this.offers = Objects.requireNonNull(offers);
        this.occupancy = Objects.requireNonNull(occupancy);
        this.locations = Objects.requireNonNull(locations);
        this.transactions = Objects.requireNonNull(transactions);
        this.clock = Objects.requireNonNull(clock);
    }

    /** {@code TripCompleted} o {@code TripCancelled}. {@code requestIdOrNull} sólo viene en la cancelación. */
    public TripEventOutcome tripFinished(UUID eventId, String eventType, UUID driverId, UUID tripId, UUID requestIdOrNull,
            GeoPosition finalPositionOrNull, String correlationId) {
        Objects.requireNonNull(tripId, "tripId");
        String correlation = correlationId == null || correlationId.isBlank() ? eventId.toString() : correlationId;
        TripEventOutcome outcome;
        try {
            outcome = transactions.executeInTransaction(() -> {
                if (!processed.markProcessed(eventId, eventType, clock.instant())) return TripEventOutcome.DUPLICATE;
                return switch (occupancy.finishTrip(driverId, () -> isCurrentTrip(driverId, tripId, requestIdOrNull), correlation)) {
                    case RELEASED -> TripEventOutcome.RELEASED;
                    case NOT_OCCUPIED -> TripEventOutcome.NOT_OCCUPIED;
                    case NOT_CURRENT_TRIP -> TripEventOutcome.NOT_CURRENT_TRIP;
                };
            });
        } catch (DriverNotFoundException unknown) {
            log.warn("[M6-EVENTOS] {} event={} conductor={} desconocido en M3: se ignora", eventType, eventId, driverId);
            return TripEventOutcome.UNKNOWN_DRIVER;
        }
        if (outcome == TripEventOutcome.NOT_CURRENT_TRIP) {
            log.warn("[M6-EVENTOS] {} event={} viaje={} no es el viaje actual del conductor={} (o no se pudo comprobar): sigue OCUPADO",
                    eventType, eventId, tripId, driverId);
        }
        if (outcome == TripEventOutcome.RELEASED) {
            locations.setOccupied(driverId, false); // Set en memoria del flujo viejo (obsoleto)
            if (finalPositionOrNull != null) relocate(driverId, finalPositionOrNull);
        }
        log.info("[M6-EVENTOS] {} event={} viaje={} conductor={} → {}", eventType, eventId, tripId, driverId, outcome);
        return outcome;
    }

    /** {@code TripCreated}: vincula la solicitud de M5 con el viaje de M6 y completa el {@code id_viaje} de la oferta aceptada. */
    public TripEventOutcome tripCreated(UUID eventId, UUID driverId, UUID requestId, UUID tripId) {
        TripEventOutcome outcome = transactions.executeInTransaction(() -> {
            Instant now = clock.instant();
            if (!processed.markProcessed(eventId, "TripCreated", now)) return TripEventOutcome.DUPLICATE;
            if (!links.link(new TripLink(requestId, tripId, driverId, now))) {
                Optional<TripLink> saved = links.findByRequestId(requestId);
                if (saved.isPresent() && !saved.get().tripId().equals(tripId)) return TripEventOutcome.LINK_CONFLICT;
            }
            offers.findAcceptedBySolicitudM5(driverId, requestId)
                    .filter(offer -> offer.idViaje() == null)
                    .ifPresent(offer -> offers.updateIfVersion(offer.withIdViaje(tripId), offer.version()));
            return TripEventOutcome.LINKED;
        });
        if (outcome == TripEventOutcome.LINK_CONFLICT) {
            log.warn("[M6-EVENTOS] TripCreated event={} solicitud={} ya estaba vinculada a otro viaje: no se pisa", eventId, requestId);
        }
        log.info("[M6-EVENTOS] TripCreated event={} solicitud={} viaje={} conductor={} → {}", eventId, requestId, tripId, driverId, outcome);
        return outcome;
    }

    private boolean isCurrentTrip(UUID driverId, UUID tripId, UUID requestIdOrNull) {
        Optional<Solicitud> current = Solicitud.latestAccepted(offers.findByDriver(driverId));
        if (current.isEmpty()) return false;
        Solicitud offer = current.get();
        if (tripId.equals(offer.idViaje())) return true;
        if (offer.solicitudIdM5() == null) return false;
        if (offer.solicitudIdM5().equals(requestIdOrNull)) return true;
        return links.findByTripId(tripId)
                .filter(link -> link.driverId().equals(driverId) && link.requestId().equals(offer.solicitudIdM5()))
                .isPresent();
    }

    /** Última ubicación = el punto donde terminó el viaje. Si falla (por ejemplo M4 caído), el conductor ya quedó liberado. */
    private void relocate(UUID driverId, GeoPosition end) {
        try {
            locations.recordReportedLocation(driverId, end.latitude(), end.longitude());
        } catch (RuntimeException ex) {
            log.warn("[M6-EVENTOS] conductor={} liberado, pero no se pudo guardar la ubicación final", driverId);
        }
    }
}
