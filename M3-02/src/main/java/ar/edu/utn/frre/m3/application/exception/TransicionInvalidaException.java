package ar.edu.utn.frre.m3.application.exception;

/** Contrato M3 2.0.0 · 409 TRANSICION_INVALIDA: la transición pedida no está permitida en el estado actual. */
public class TransicionInvalidaException extends RuntimeException {
    public TransicionInvalidaException(String mensaje) {
        super(mensaje);
    }
}
