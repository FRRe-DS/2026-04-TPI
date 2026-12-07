package ar.edu.utn.frre.m3.application.exception;

/** Contrato M3 3.0.1 · 422 LICENCIA_VIGENTE_REQUERIDA: el conductor no tiene una licencia vigente cargada. */
public class LicenciaVigenteRequeridaException extends RuntimeException {
    public LicenciaVigenteRequeridaException(String message) {
        super(message);
    }
}
