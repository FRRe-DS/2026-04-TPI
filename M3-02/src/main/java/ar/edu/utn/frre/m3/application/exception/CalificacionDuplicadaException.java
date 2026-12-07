package ar.edu.utn.frre.m3.application.exception;

/** Contrato M3 2.0.0 · 409 CALIFICACION_DUPLICADA: el viaje ya fue calificado con otro puntaje. */
public class CalificacionDuplicadaException extends RuntimeException {
    public CalificacionDuplicadaException(String mensaje) {
        super(mensaje);
    }
}
