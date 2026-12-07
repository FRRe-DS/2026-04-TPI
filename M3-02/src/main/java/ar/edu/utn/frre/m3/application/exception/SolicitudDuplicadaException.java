package ar.edu.utn.frre.m3.application.exception;

/** Contrato M3 2.0.0 · 409 SOLICITUD_DUPLICADA: ya existe esa oferta para el conductor con otros datos. */
public class SolicitudDuplicadaException extends RuntimeException {
    public SolicitudDuplicadaException(String mensaje) {
        super(mensaje);
    }
}
