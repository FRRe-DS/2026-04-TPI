package ar.edu.utn.frre.m3.application.viaje;

import java.util.Optional;
import java.util.UUID;

/** Vínculos solicitud de M5 → viaje de M6 → conductor, guardados con {@code TripCreated}. */
public interface TripLinkRepository {
    /** Guarda el vínculo. Devuelve {@code false} si la solicitud ya tenía uno (no lo pisa). */
    boolean link(TripLink link);
    Optional<TripLink> findByTripId(UUID tripId);
    Optional<TripLink> findByRequestId(UUID requestId);
}
