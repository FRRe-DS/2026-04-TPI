package ar.edu.utn.frre.m3.application.location;

import java.time.Instant;
import java.util.UUID;

/** Última ubicación guardada de un conductor ({@code fecha_act_ubic} del contrato M3 2.0.0 = {@code recordedAt}). */
public record DriverLocation(UUID driverId, double latitude, double longitude, Instant recordedAt) {}
