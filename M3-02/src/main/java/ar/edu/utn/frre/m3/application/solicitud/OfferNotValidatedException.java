package ar.edu.utn.frre.m3.application.solicitud;

/** M5 no validó la aceptación (otra respuesta ganó, la oferta venció o no existe en M5). */
public class OfferNotValidatedException extends RuntimeException {
    public OfferNotValidatedException(String mensaje) {
        super(mensaje);
    }
}
