package ar.edu.utn.frre.m3.application.solicitud;

import java.util.UUID;

/**
 * Puerto de salida hacia M5 1.5.3 ({@code POST /api/v1/ofertas/{oferta_id}/responder}) para confirmar la aceptación.
 * Lanza {@link OfferNotValidatedException} si M5 no valida la aceptación (404, 409, 410) e
 * {@code IntegrationUnavailableException} si no responde a tiempo o devuelve otro error.
 */
public interface M5OfferResponsePort {
    void confirmAcceptance(UUID ofertaId, UUID solicitudId, UUID conductorId);
}
