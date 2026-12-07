package ar.edu.utn.frre.m3.application.solicitud;

/** Origen o destino de un viaje ({@code PuntoViaje} del contrato M3 2.0.0). {@code direccion} puede ser null. */
public record PuntoViaje(double latitud, double longitud, String direccion) {}
