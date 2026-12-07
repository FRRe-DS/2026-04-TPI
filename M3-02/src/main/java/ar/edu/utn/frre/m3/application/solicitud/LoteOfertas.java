package ar.edu.utn.frre.m3.application.solicitud;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Lote de ofertas de M5 ({@code LoteOfertasM3} de M5 1.5.3) recibido en {@code POST /api/v1/solicitudes/ofertas/lotes},
 * ruta acordada con M5 el 29/11/2026 con aval de la cátedra y del Grupo 15. Todas las ofertas comparten trayecto y vencimiento.
 */
public record LoteOfertas(UUID solicitudId, double origenLatitud, double origenLongitud, double destinoLatitud,
        double destinoLongitud, String tipoVehiculo, List<Oferta> ofertas, Instant venceEn) {

    public record Oferta(UUID ofertaId, UUID conductorId) {}
}
