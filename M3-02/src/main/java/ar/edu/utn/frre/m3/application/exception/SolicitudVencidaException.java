package ar.edu.utn.frre.m3.application.exception;

/** Contrato M3 2.0.0 · 410 SOLICITUD_VENCIDA: la oferta ya venció. */
public class SolicitudVencidaException extends RuntimeException {
    public SolicitudVencidaException(String mensaje) {
        super(mensaje);
    }
}
