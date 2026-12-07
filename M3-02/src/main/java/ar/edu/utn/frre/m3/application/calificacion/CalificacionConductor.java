package ar.edu.utn.frre.m3.application.calificacion;

import java.time.Instant;
import java.util.UUID;

/** Calificación que el pasajero le dio al conductor, registrada por M6 ({@code CalificacionConductor} del contrato M3 2.0.0). */
public record CalificacionConductor(UUID id, UUID idViaje, UUID idConductor, int puntaje, Instant fecha) {}
