package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.application.calificacion.CalificacionConductor;
import ar.edu.utn.frre.m3.application.calificacion.DriverRatingService;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.usecase.CustomerRatingService;
import ar.edu.utn.frre.m3.domain.CustomerRating;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * Operaciones de calificación del contrato M3 3.0.1:
 * <ul>
 *   <li>{@code POST /api/v1/conductores/{id_conductor}/calificaciones}: M6/M2 registra el puntaje al conductor.</li>
 *   <li>{@code POST /api/v1/conductores/{id_conductor}/calificaciones-cliente}: el conductor califica al cliente.</li>
 * </ul>
 */
@RestController
public class CalificacionesContractController {

    private final DriverRatingService ratings;
    private final CustomerRatingService customerRatings;
    private final DriverRepository drivers;

    public CalificacionesContractController(DriverRatingService ratings, CustomerRatingService customerRatings, DriverRepository drivers) {
        this.ratings = ratings;
        this.customerRatings = customerRatings;
        this.drivers = drivers;
    }

    @PostMapping("/api/v1/conductores/{idConductor}/calificaciones")
    public ResponseEntity<CalificacionJson> calificar(@PathVariable UUID idConductor, @RequestBody JsonNode body) {
        ContractJson.requireObject(body);
        UUID idViaje = ContractJson.uuid(body, "id_viaje");
        int puntaje = ContractJson.integer(body, "puntaje");
        CalificacionConductor saved = ratings.rate(idConductor, idViaje, puntaje);
        return ResponseEntity.status(HttpStatus.CREATED).eTag(driverVersion(idConductor)).body(CalificacionJson.of(saved));
    }

    @PostMapping("/api/v1/conductores/{idConductor}/calificaciones-cliente")
    public ResponseEntity<CalificacionClienteJson> calificarCliente(@PathVariable UUID idConductor, @RequestBody JsonNode body) {
        ContractJson.requireObject(body);
        UUID idViaje = ContractJson.uuid(body, "id_viaje");
        UUID idCliente = ContractJson.uuid(body, "id_cliente");
        int puntaje = ContractJson.integer(body, "puntaje_cli");
        String comentario = null;
        if (body.has("comentario_cli") && !body.get("comentario_cli").isNull()) {
            JsonNode commentNode = body.get("comentario_cli");
            if (!commentNode.isTextual()) {
                throw new IllegalArgumentException("comentario_cli debe ser texto.");
            }
            comentario = commentNode.asText();
        }
        CustomerRating saved = customerRatings.rateFromContract(idConductor, idViaje, idCliente, puntaje, comentario);
        return ResponseEntity.status(HttpStatus.CREATED).eTag(driverVersion(idConductor)).body(CalificacionClienteJson.of(saved));
    }

    private String driverVersion(UUID driverId) {
        return Long.toString(drivers.findById(driverId).orElseThrow(() -> new DriverNotFoundException(driverId)).getVersion());
    }

    public record CalificacionJson(UUID id, @JsonProperty("id_viaje") UUID idViaje, @JsonProperty("id_conductor") UUID idConductor,
            int puntaje, String fecha) {
        static CalificacionJson of(CalificacionConductor c) {
            return new CalificacionJson(c.id(), c.idViaje(), c.idConductor(), c.puntaje(), ContractMappings.utc(c.fecha()));
        }
    }

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record CalificacionClienteJson(
            UUID id,
            @JsonProperty("id_viaje") UUID idViaje,
            @JsonProperty("id_conductor") UUID idConductor,
            @JsonProperty("id_cliente") UUID idCliente,
            @JsonProperty("puntaje_cli") int puntajeCli,
            @JsonProperty("comentario_cli") String comentarioCli,
            String fecha) {
        static CalificacionClienteJson of(CustomerRating r) {
            return new CalificacionClienteJson(r.id(), UUID.fromString(r.tripId()), r.driverId(),
                    UUID.fromString(r.clientId()), r.score(), r.comment(), ContractMappings.utc(r.createdAt()));
        }
    }
}
