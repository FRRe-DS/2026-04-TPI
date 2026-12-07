package ar.edu.utn.frre.m3.application.viaje;

import java.time.Instant;
import java.util.UUID;

/** Vínculo que informa {@code TripCreated} de M6: la solicitud de M5 ({@code requestId}) tiene el viaje {@code tripId}. */
public record TripLink(UUID requestId, UUID tripId, UUID driverId, Instant createdAt) {}
