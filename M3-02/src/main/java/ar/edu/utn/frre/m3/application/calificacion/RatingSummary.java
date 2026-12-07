package ar.edu.utn.frre.m3.application.calificacion;

/** {@code puntaje_promedio} y {@code cantidad_calificaciones} del conductor; {@code promedio} es null si no tiene calificaciones. */
public record RatingSummary(Double promedio, int cantidad) {}
