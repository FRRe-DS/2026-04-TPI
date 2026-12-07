package ar.edu.utn.frre.m3.application.solicitud;

import java.time.Instant;
import java.util.UUID;

/** Datos de {@code SolicitudCreate} del contrato M3 2.0.0 ({@code POST /conductores/{id}/solicitudes}). */
public record NuevaSolicitud(UUID idSolicitudM5, UUID idViaje, UUID solicitudIdM5, String tipoServicio,
        PuntoViaje origen, PuntoViaje destino, Instant venceEn) {}
