package ar.edu.utn.frre.m3.application.exception;

/** Contrato M3 3.0.1 · 409 PATENTE_DUPLICADA: ya existe un vehículo con esa patente. */
public class PatenteDuplicadaException extends RuntimeException {
    public PatenteDuplicadaException(String message) {
        super(message);
    }
}
