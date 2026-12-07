package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.application.solicitud.DriverOfferService;
import ar.edu.utn.frre.m3.application.solicitud.EstadoSolicitud;
import ar.edu.utn.frre.m3.application.solicitud.LoteOfertas;
import ar.edu.utn.frre.m3.application.solicitud.Solicitud;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Solicitudes (ofertas de viaje) del contrato M3 3.0.1:
 * <ul>
 *   <li>{@code POST /api/v1/solicitudes/ofertas/lotes}: M5 entrega un lote de ofertas (200).</li>
 *   <li>{@code GET /api/v1/conductores/{id_conductor}/solicitudes?estado=}: el conductor ve sus ofertas ({@code PENDIENTE} | {@code VENCIDA}).</li>
 * </ul>
 */
@RestController
public class SolicitudesContractController {

    private final DriverOfferService offers;

    public SolicitudesContractController(DriverOfferService offers) {
        this.offers = offers;
    }

    @GetMapping("/api/v1/conductores/{idConductor}/solicitudes")
    public List<SolicitudJson> listar(@PathVariable UUID idConductor, @RequestParam(required = false) String estado) {
        EstadoSolicitud filtro = null;
        if (estado != null) {
            if (!"PENDIENTE".equals(estado) && !"VENCIDA".equals(estado)) {
                throw new IllegalArgumentException("estado debe ser PENDIENTE o VENCIDA.");
            }
            filtro = EstadoSolicitud.valueOf(estado);
        }
        return offers.listContract(idConductor, filtro).stream().map(SolicitudJson::of).toList();
    }

    @PostMapping("/api/v1/solicitudes/ofertas/lotes")
    public LoteRecibido recibirLote(@RequestBody JsonNode body) {
        ContractJson.requireObject(body);
        JsonNode items = body.get("ofertas");
        if (items == null || !items.isArray() || items.isEmpty()) {
            throw new IllegalArgumentException("ofertas debe ser una lista con al menos una oferta.");
        }
        List<LoteOfertas.Oferta> ofertas = new ArrayList<>();
        for (JsonNode item : items) {
            ContractJson.requireObject(item);
            ofertas.add(new LoteOfertas.Oferta(ContractJson.uuid(item, "oferta_id"), ContractJson.uuid(item, "conductor_id")));
        }
        String tipoVehiculo = ContractJson.text(body, "tipo_vehiculo");
        if (!"AUTO".equals(tipoVehiculo) && !"MOTO".equals(tipoVehiculo)) {
            throw new IllegalArgumentException("tipo_vehiculo debe ser AUTO o MOTO.");
        }
        var lote = new LoteOfertas(
                ContractJson.uuid(body, "solicitud_id"),
                ContractJson.number(body, "origen_latitud", -90, 90),
                ContractJson.number(body, "origen_longitud", -180, 180),
                ContractJson.number(body, "destino_latitud", -90, 90),
                ContractJson.number(body, "destino_longitud", -180, 180),
                tipoVehiculo,
                ofertas,
                ContractJson.instant(body, "vence_en"));
        List<Solicitud> registradas = offers.receiveBatch(lote);
        return new LoteRecibido(lote.solicitudId(), registradas.size());
    }

    public record SolicitudJson(
            @JsonProperty("oferta_id") UUID ofertaId,
            @JsonProperty("solicitud_id") UUID solicitudId,
            @JsonProperty("id_conductor") UUID idConductor,
            @JsonProperty("tipo_vehiculo") String tipoVehiculo,
            @JsonProperty("origen_latitud") double origenLatitud,
            @JsonProperty("origen_longitud") double origenLongitud,
            @JsonProperty("destino_latitud") double destinoLatitud,
            @JsonProperty("destino_longitud") double destinoLongitud,
            String estado,
            @JsonProperty("vence_en") String venceEn) {
        static SolicitudJson of(Solicitud s) {
            return new SolicitudJson(
                    s.idSolicitudM5(),
                    s.solicitudIdM5(),
                    s.driverId(),
                    s.tipoVehiculo() != null ? s.tipoVehiculo() : "AUTO",
                    s.origen().latitud(),
                    s.origen().longitud(),
                    s.destino().latitud(),
                    s.destino().longitud(),
                    s.estado().name(),
                    ContractMappings.utc(s.venceEn()));
        }
    }

    public record LoteRecibido(
            @JsonProperty("solicitud_id") UUID solicitudId,
            @JsonProperty("ofertas_recibidas") int ofertasRecibidas) {}
}
