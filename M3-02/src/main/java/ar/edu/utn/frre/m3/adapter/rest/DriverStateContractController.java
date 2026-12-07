package ar.edu.utn.frre.m3.adapter.rest;

import ar.edu.utn.frre.m3.application.usecase.DriverOperationalStatusService;
import ar.edu.utn.frre.m3.application.usecase.UpdateDriverStateCommand;
import ar.edu.utn.frre.m3.application.usecase.UpdateDriverStateService;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.DriverOperationalState;
import ar.edu.utn.frre.m3.domain.Vehicle;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Lecturas del contrato M3 2.0.0 (igual en 3.0.0) que consume M4 al validar candidatos:
 * <ul>
 *   <li>{@code GET /api/v1/conductores/{id_conductor}/estado}</li>
 *   <li>{@code GET /api/v1/conductores/{id_conductor}/ubicacion}</li>
 *   <li>{@code GET /api/v1/conductores/{id_conductor}/vehiculos/{id_vehiculo}}</li>
 * </ul>
 * Sólo traduce al vocabulario del contrato (snake_case y valores en español). La regla de qué estado
 * corresponde vive en {@link DriverOperationalStatusService}. Quién puede leer lo decide
 * {@code DriverAuthorizationFilter}: el propio conductor, un operador o una identidad de servicio.
 *
 * <p>Errores: los traduce {@code ContractExceptionHandler} a {@code application/problem+json} (RFC 9457, AGENTS.md)
 * con los miembros {@code codigo} y {@code mensaje} que define el esquema {@code Error} del contrato.
 */
@RestController
@RequestMapping("/api/v1/conductores/{idConductor}")
public class DriverStateContractController {

    private static final ZoneId ARGENTINA = ZoneId.of("America/Argentina/Buenos_Aires");
    private static final Map<String, String> QUALIFICATION = Map.of(
            "PENDING", "PENDIENTE", "APPROVED", "APROBADA", "OBSERVED", "OBSERVADA",
            "SUSPENDED", "SUSPENDIDA", "REJECTED", "RECHAZADA");
    private static final Map<DriverOperationalState, String> STATE = Map.of(
            DriverOperationalState.OFFLINE, "DESCONECTADO", DriverOperationalState.CONNECTED, "CONECTADO",
            DriverOperationalState.AVAILABLE, "DISPONIBLE", DriverOperationalState.BUSY, "OCUPADO");

    private final DriverOperationalStatusService queries;
    private final UpdateDriverStateService updates;
    private final Clock clock;

    public DriverStateContractController(DriverOperationalStatusService queries, UpdateDriverStateService updates, Clock clock) {
        this.queries = queries;
        this.updates = updates;
        this.clock = clock;
    }

    @GetMapping("/estado")
    public ResponseEntity<EstadoConductor> estado(@PathVariable UUID idConductor) {
        var status = queries.status(idConductor);
        return ResponseEntity.ok().eTag(String.valueOf(status.driverVersion()))
                .body(new EstadoConductor(status.driverId(), STATE.get(status.state()), status.activeVehicleId(), utc(status.updatedAt())));
    }

    /**
     * Contrato M3 2.0.0 · {@code PATCH /conductores/{id_conductor}/estado}. Se lee como JSON libre para distinguir
     * {@code "id_vehiculo_activo": null} (quitar el vehículo) de no mandar el campo (conservarlo).
     */
    @PatchMapping("/estado")
    public ResponseEntity<EstadoConductor> actualizarEstado(@PathVariable UUID idConductor, @RequestBody JsonNode body,
            HttpServletRequest request) {
        if (body == null || !body.isObject() || body.isEmpty())
            throw new IllegalArgumentException("Indicá al menos un campo: estado, id_vehiculo_activo o la ubicación.");
        String estado = null;
        if (body.has("estado")) {
            if (!body.get("estado").isTextual()) throw new IllegalArgumentException("estado debe ser un texto.");
            estado = body.get("estado").asText();
        }
        boolean vehicleProvided = body.has("id_vehiculo_activo");
        UUID vehicleId = null;
        if (vehicleProvided && !body.get("id_vehiculo_activo").isNull()) {
            if (!body.get("id_vehiculo_activo").isTextual()) throw new IllegalArgumentException("id_vehiculo_activo debe ser un UUID.");
            vehicleId = UUID.fromString(body.get("id_vehiculo_activo").asText());
        }
        Double latitud = number(body, "latitud"), longitud = number(body, "longitud");
        Object actor = request.getAttribute("m3.actor");
        var status = updates.execute(new UpdateDriverStateCommand(idConductor, estado, vehicleProvided, vehicleId, latitud, longitud,
                actor == null ? "conductor" : actor.toString(), request.getHeader("X-Correlation-ID")));
        return ResponseEntity.ok().eTag(String.valueOf(status.driverVersion()))
                .body(new EstadoConductor(status.driverId(), STATE.get(status.state()), status.activeVehicleId(), utc(status.updatedAt())));
    }

    private static Double number(JsonNode body, String field) {
        if (!body.has(field) || body.get(field).isNull()) return null;
        if (!body.get(field).isNumber()) throw new IllegalArgumentException(field + " debe ser un número.");
        return body.get(field).asDouble();
    }

    @GetMapping("/ubicacion")
    public UbicacionConductor ubicacion(@PathVariable UUID idConductor) {
        var location = queries.location(idConductor);
        return new UbicacionConductor(location.driverId(), location.latitude(), location.longitude(),
                location.recordedAt() == null ? null : utc(location.recordedAt()));
    }

    @GetMapping("/vehiculos/{idVehiculo}")
    public Vehiculo vehiculo(@PathVariable UUID idConductor, @PathVariable UUID idVehiculo) {
        var view = queries.vehicle(idConductor, idVehiculo);
        Vehicle v = view.vehicle();
        boolean approved = "APPROVED".equals(v.getQualificationStatus());
        Instant now = clock.instant();
        return new Vehiculo(v.getId(), v.getDriverId(), v.getVehicleType(), v.getPlate(), v.getMake(), v.getModel(),
                v.getModelYear(), serviceTypes(v.getServiceCategories(), approved),
                view.currentDocuments().stream().filter(d -> VEHICLE_DOCUMENT.containsKey(d.getDocumentType())).map(d -> document(d, now)).toList(),
                QUALIFICATION.getOrDefault(v.getQualificationStatus(), v.getQualificationStatus()));
    }

    /** STANDARD, PREMIUM y PETS transportan pasajeros; DELIVERY corresponde a envíos. */
    public static List<TipoServicioHabilitado> serviceTypes(Set<String> categories, boolean approved) {
        if (categories == null) return List.of();
        var types = new LinkedHashSet<String>();
        for (String category : categories) types.add("DELIVERY".equals(category) ? "ENVIOS" : "PASAJEROS");
        return types.stream().map(type -> new TipoServicioHabilitado(type, approved)).toList();
    }

    /** Tipos de documento del vehículo en el contrato; cualquier otro tipo no se lista. */
    private static final Map<DocumentType, String> VEHICLE_DOCUMENT =
            ar.edu.utn.frre.m3.adapter.rest.contract.ContractMappings.VEHICLE_DOCUMENT;

    public static DocumentoVehiculo document(Document d, Instant now) {
        return new DocumentoVehiculo(d.getVehicleId(), VEHICLE_DOCUMENT.get(d.getDocumentType()), d.getDocumentNumber(), d.getIssuingEntity(),
                ar.edu.utn.frre.m3.adapter.rest.contract.ContractMappings.fecha(d.getIssuedAt()),
                ar.edu.utn.frre.m3.adapter.rest.contract.ContractMappings.fecha(d.getValidUntil()),
                ar.edu.utn.frre.m3.adapter.rest.contract.ContractMappings.urlArchivo(d),
                ar.edu.utn.frre.m3.adapter.rest.contract.ContractMappings.estadoDocumento(d, now));
    }

    private static String utc(Instant instant) {
        return instant.truncatedTo(ChronoUnit.MILLIS).toString();
    }

    public record EstadoConductor(@JsonProperty("id_conductor") UUID idConductor, String estado,
            @JsonProperty("id_vehiculo_activo") UUID idVehiculoActivo, String actualizado) {}

    public record UbicacionConductor(@JsonProperty("id_conductor") UUID idConductor, Double latitud, Double longitud,
            @JsonProperty("fecha_act_ubic") String fechaActUbic) {}

    public record TipoServicioHabilitado(String tipo, boolean habilitado) {}

    public record DocumentoVehiculo(@JsonProperty("id_vehiculo") UUID idVehiculo, String tipo, String numero,
            @JsonProperty("entidad_emisora") String entidadEmisora, @JsonProperty("fecha_emision") LocalDate fechaEmision,
            @JsonProperty("fecha_vencimiento") LocalDate fechaVencimiento, @JsonProperty("url_archivo") String urlArchivo,
            String estado) {}

    public record Vehiculo(UUID id, @JsonProperty("id_conductor") UUID idConductor, String tipo, String patente,
            String marca, String modelo, Integer anio, @JsonProperty("tipos_serv") List<TipoServicioHabilitado> tiposServ,
            List<DocumentoVehiculo> documentos, String habilitacion) {}
}
