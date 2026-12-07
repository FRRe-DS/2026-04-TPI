package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.application.usecase.DriverDirectoryService;
import ar.edu.utn.frre.m3.application.usecase.DriverFilter;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DriverOperationalState;
import ar.edu.utn.frre.m3.domain.PersonalInfo;
import ar.edu.utn.frre.m3.domain.Vehicle;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Contrato M3 2.0.0 · {@code GET /api/v1/conductores} (operador y servicio, con filtros) y {@code GET /api/v1/conductores/{id}}.
 * Responde {@code ConductorConUbicacion}. {@code latitud} y {@code longitud} se aceptan (juntas y en rango) pero no filtran;
 * el parámetro {@code disponible} de la versión 1.0.0 responde 400.
 */
@RestController
public class DriverDirectoryContractController {

    private static final Map<String, DriverOperationalState> ESTADOS = Map.of(
            "DESCONECTADO", DriverOperationalState.OFFLINE, "CONECTADO", DriverOperationalState.CONNECTED,
            "DISPONIBLE", DriverOperationalState.AVAILABLE, "OCUPADO", DriverOperationalState.BUSY);

    private final DriverDirectoryService directory;
    private final Clock clock;

    public DriverDirectoryContractController(DriverDirectoryService directory, Clock clock) {
        this.directory = directory;
        this.clock = clock;
    }

    @GetMapping("/api/v1/conductores")
    public List<ConductorConUbicacion> listar(@RequestParam Map<String, String> params) {
        if (params.containsKey("disponible")) throw new IllegalArgumentException("El parámetro disponible ya no existe; usá estado.");
        validateCoordinates(params.get("latitud"), params.get("longitud"));
        DriverOperationalState estado = null;
        if (params.get("estado") != null) {
            estado = ESTADOS.get(params.get("estado"));
            if (estado == null) throw new IllegalArgumentException("estado debe ser DESCONECTADO, CONECTADO, DISPONIBLE u OCUPADO.");
        }
        Boolean habilitado = null;
        if (params.get("habilitado") != null) {
            if (!List.of("true", "false").contains(params.get("habilitado"))) throw new IllegalArgumentException("habilitado debe ser true o false.");
            habilitado = Boolean.valueOf(params.get("habilitado"));
        }
        String tipoVehiculo = params.get("tipo_vehiculo");
        if (tipoVehiculo != null && !List.of("AUTO", "MOTO").contains(tipoVehiculo)) throw new IllegalArgumentException("tipo_vehiculo debe ser AUTO o MOTO.");
        String tipoServicio = params.get("tipo_servicio");
        if (tipoServicio != null && !List.of("PASAJEROS", "ENVIOS").contains(tipoServicio)) throw new IllegalArgumentException("tipo_servicio debe ser PASAJEROS o ENVIOS.");
        Instant now = clock.instant();
        return directory.list(new DriverFilter(estado, habilitado, tipoVehiculo, tipoServicio)).stream().map(v -> of(v, now)).toList();
    }

    @GetMapping("/api/v1/conductores/{idConductor}")
    public ConductorConUbicacion obtener(@PathVariable UUID idConductor) {
        return of(directory.get(idConductor), clock.instant());
    }

    private static void validateCoordinates(String latitud, String longitud) {
        if (latitud == null && longitud == null) return;
        if (latitud == null || longitud == null) throw new IllegalArgumentException("latitud y longitud se informan juntas.");
        try {
            double lat = Double.parseDouble(latitud), lon = Double.parseDouble(longitud);
            if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw new IllegalArgumentException("Coordenadas fuera de rango.");
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("latitud y longitud deben ser números.");
        }
    }

    private static ConductorConUbicacion of(DriverDirectoryService.DriverView v, Instant now) {
        PersonalInfo info = v.driver().getPersonalInfo();
        var location = v.location();
        List<DocumentoConductor> docs = v.license() == null ? List.of() : List.of(DocumentoConductor.of(v.license(), now));
        return new ConductorConUbicacion(v.driver().getId(), blank(info == null ? null : info.getDni()),
                blank(info == null ? v.driver().getDisplayName() : info.getFirstName()), blank(info == null ? null : info.getLastName()),
                blank(info == null ? null : info.getPhone()), blank(info == null ? null : info.getEmail()), docs,
                v.vehicles().stream().map(VehiculoResumen::of).toList(),
                ContractMappings.habilitacion(v.driver().getQualificationStatus() == null ? null : v.driver().getQualificationStatus().name()),
                ContractMappings.STATE.get(v.status().state()), v.rating().promedio(), v.rating().cantidad(), v.status().activeVehicleId(),
                location.latitude(), location.longitude(), ContractMappings.utc(location.recordedAt()));
    }

    private static String blank(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record ConductorConUbicacion(UUID id, String dni, String nombre, String apellido, String telefono, String email,
            List<DocumentoConductor> documentos, List<VehiculoResumen> vehiculos, String habilitacion, String estado,
            @JsonProperty("puntaje_promedio") Double puntajePromedio, @JsonProperty("cantidad_calificaciones") int cantidadCalificaciones,
            @JsonProperty("id_vehiculo_activo") UUID idVehiculoActivo, Double latitud, Double longitud,
            @JsonProperty("fecha_act_ubic") String fechaActUbic) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record DocumentoConductor(String tipo, String numero, String categoria, @JsonProperty("fecha_emision") LocalDate fechaEmision,
            @JsonProperty("fecha_vencimiento") LocalDate fechaVencimiento, @JsonProperty("url_archivo") String urlArchivo,
            @JsonProperty("id_conductor") UUID idConductor, String estado) {
        static DocumentoConductor of(Document d, Instant now) {
            return new DocumentoConductor("LICENCIA", d.getDocumentNumber(), d.getCategory(), ContractMappings.fecha(d.getIssuedAt()),
                    ContractMappings.fecha(d.getValidUntil()), ContractMappings.urlArchivo(d), d.getDriverId(), ContractMappings.estadoDocumento(d, now));
        }
    }

    public record VehiculoResumen(UUID id, String tipo, String patente, String marca, String modelo, Integer anio, String habilitacion) {
        static VehiculoResumen of(Vehicle v) {
            return new VehiculoResumen(v.getId(), v.getVehicleType(), v.getPlate(), v.getMake(), v.getModel(), v.getModelYear(),
                    ContractMappings.habilitacion(v.getQualificationStatus()));
        }
    }
}
