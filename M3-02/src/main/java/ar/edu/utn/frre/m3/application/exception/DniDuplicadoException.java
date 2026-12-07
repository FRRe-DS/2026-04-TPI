package ar.edu.utn.frre.m3.application.exception;

/** Contrato M3 3.0.1 · 409 DNI_DUPLICADO: ya existe un conductor con ese DNI. */
public class DniDuplicadoException extends RuntimeException {
    public DniDuplicadoException(String message) {
        super(message);
    }
}
