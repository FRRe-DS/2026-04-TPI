package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.adapter.rest.DriverStateContractController;
import ar.edu.utn.frre.m3.application.usecase.ContractOnboardingService;
import ar.edu.utn.frre.m3.application.usecase.DriverDirectoryService;
import ar.edu.utn.frre.m3.application.usecase.QualificationService;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.DriverOperationalState;
import ar.edu.utn.frre.m3.domain.PersonalInfo;
import ar.edu.utn.frre.m3.domain.QualificationDecision;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.Vehicle;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Operaciones de alta, habilitación administrativa, documentación y vehículos del contrato común M3 3.0.1.
 */
@RestController
@RequestMapping("/api/v1/conductores")
public class ConductorContractController {

    private static final Pattern DNI_PATTERN = Pattern.compile("^[0-9]{7,8}$");
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");

    private final ContractOnboardingService onboarding;
    private final QualificationService qualification;
    private final DriverDirectoryService directory;
    private final Clock clock;

    public ConductorContractController(ContractOnboardingService onboarding, QualificationService qualification,
            DriverDirectoryService directory, Clock clock) {
        this.onboarding = onboarding;
        this.qualification = qualification;
        this.directory = directory;
        this.clock = clock;
    }

    @PostMapping
    public ResponseEntity<Conductor> crear(@RequestBody JsonNode body) {
        ContractJson.requireObject(body);
        String dni = ContractJson.text(body, "dni").trim();
        if (!DNI_PATTERN.matcher(dni).matches()) {
            throw new IllegalArgumentException("dni debe tener 7 u 8 dígitos numéricos.");
        }
        String nombre = ContractJson.textMax(body, "nombre", 100);
        String apellido = ContractJson.textMax(body, "apellido", 100);
        String telefono = ContractJson.textMax(body, "telefono", 30);
        String email = ContractJson.textMax(body, "email", 255);
        if (!EMAIL_PATTERN.matcher(email).matches()) {
            throw new IllegalArgumentException("email no tiene un formato válido.");
        }
        Driver created = onboarding.createDriver(dni, nombre, apellido, telefono, email);
        PersonalInfo info = created.getPersonalInfo();
        Conductor payload = new Conductor(created.getId(), info.getDni(), info.getFirstName(), info.getLastName(),
                info.getPhone(), info.getEmail(), List.of(), List.of(),
                ContractMappings.habilitacion(created.getQualificationStatus().name()),
                ContractMappings.STATE.get(DriverOperationalState.OFFLINE), null, 0);
        return ResponseEntity.created(URI.create("/api/v1/conductores/" + created.getId())).body(payload);
    }

    @GetMapping("/{idConductor}/habilitacion")
    public HabilitacionResumen obtenerHabilitacion(@PathVariable UUID idConductor) {
        List<QualificationDecision> eventos = qualification.historyContract(idConductor, null);
        String estado = ContractMappings.habilitacion(directory.get(idConductor).driver().getQualificationStatus().name());
        return new HabilitacionResumen(idConductor, estado, eventos.stream().map(HabilitacionHistorialItem::of).toList());
    }

    @PostMapping("/{idConductor}/habilitacion")
    public HabilitacionEventos resolverHabilitacion(@PathVariable UUID idConductor, @RequestBody JsonNode body) {
        AccionSolicitud accion = parseAccion(body);
        List<QualificationDecision> eventos = qualification.decideContract(idConductor, null, accion.status(), accion.motivo());
        return new HabilitacionEventos(idConductor, ContractMappings.habilitacion(accion.status().name()),
                eventos.stream().map(HabilitacionEventoJson::of).toList());
    }

    @PostMapping("/{idConductor}/documentacion")
    public ResponseEntity<DriverDirectoryContractController.DocumentoConductor> registrarDocumentacion(
            @PathVariable UUID idConductor, @RequestBody JsonNode body) {
        ContractJson.requireObject(body);
        if (!"LICENCIA".equals(ContractJson.text(body, "tipo"))) {
            throw new IllegalArgumentException("tipo debe ser LICENCIA.");
        }
        String numero = ContractJson.textMax(body, "numero", 50);
        String categoria = ContractJson.optionalTextMax(body, "categoria", 10);
        if (categoria != null && categoria.isBlank()) {
            throw new IllegalArgumentException("categoria no puede estar vacía.");
        }
        LocalDate emision = ContractJson.localDate(body, "fecha_emision");
        LocalDate vencimiento = ContractJson.localDate(body, "fecha_vencimiento");
        String url = ContractMappings.normalizeHttpUrl(ContractJson.text(body, "url_archivo"));
        Document saved = onboarding.registerDriverLicense(idConductor, numero, categoria, emision, vencimiento, url);
        return ResponseEntity.created(URI.create("/api/v1/conductores/" + idConductor + "/documentacion"))
                .body(DriverDirectoryContractController.DocumentoConductor.of(saved, clock.instant()));
    }

    @PostMapping("/{idConductor}/vehiculos")
    public ResponseEntity<DriverStateContractController.Vehiculo> registrarVehiculo(
            @PathVariable UUID idConductor, @RequestBody JsonNode body) {
        ContractJson.requireObject(body);
        String tipo = ContractJson.text(body, "tipo");
        String patente = ContractJson.text(body, "patente").trim().replace(" ", "");
        if (patente.isEmpty() || patente.length() > 10) {
            throw new IllegalArgumentException("patente debe tener entre 1 y 10 caracteres.");
        }
        String marca = ContractJson.textMax(body, "marca", 80);
        String modelo = ContractJson.textMax(body, "modelo", 80);
        int anio = ContractJson.integer(body, "anio");
        List<String> tiposServ = ContractJson.nonEmptyTextList(body, "tipos_serv");
        Vehicle created = onboarding.registerVehicle(idConductor, tipo, patente, marca, modelo, anio, tiposServ);
        DriverStateContractController.Vehiculo payload = new DriverStateContractController.Vehiculo(
                created.getId(), created.getDriverId(), created.getVehicleType(), created.getPlate(),
                created.getMake(), created.getModel(), created.getModelYear(),
                DriverStateContractController.serviceTypes(created.getServiceCategories(), false),
                List.of(), ContractMappings.habilitacion(created.getQualificationStatus()));
        return ResponseEntity.created(URI.create("/api/v1/conductores/" + idConductor + "/vehiculos/" + created.getId()))
                .body(payload);
    }

    @GetMapping("/{idConductor}/vehiculos")
    public List<DriverDirectoryContractController.VehiculoResumen> listarVehiculos(
            @PathVariable UUID idConductor,
            @RequestParam(required = false) String tipo,
            @RequestParam(required = false) String habilitacion) {
        if (tipo != null && !"AUTO".equals(tipo) && !"MOTO".equals(tipo)) {
            throw new IllegalArgumentException("tipo debe ser AUTO o MOTO.");
        }
        QualificationStatus statusFilter = null;
        if (habilitacion != null) {
            statusFilter = ContractMappings.QUALIFICATION_BY_NAME.get(habilitacion);
            if (statusFilter == null) {
                throw new IllegalArgumentException("habilitacion debe ser PENDIENTE, OBSERVADA, APROBADA, SUSPENDIDA o RECHAZADA.");
            }
        }
        return onboarding.listVehicles(idConductor, tipo, statusFilter).stream()
                .map(DriverDirectoryContractController.VehiculoResumen::of)
                .toList();
    }

    @GetMapping("/{idConductor}/vehiculos/{idVehiculo}/tipos-servicio")
    public List<DriverStateContractController.TipoServicioHabilitado> listarTiposServicio(
            @PathVariable UUID idConductor, @PathVariable UUID idVehiculo) {
        Vehicle vehicle = onboarding.getVehicle(idConductor, idVehiculo);
        return DriverStateContractController.serviceTypes(vehicle.getServiceCategories(),
                "APPROVED".equals(vehicle.getQualificationStatus()));
    }

    @PostMapping("/{idConductor}/vehiculos/{idVehiculo}/documentacion")
    public ResponseEntity<DriverStateContractController.DocumentoVehiculo> registrarDocumentacionVehiculo(
            @PathVariable UUID idConductor, @PathVariable UUID idVehiculo, @RequestBody JsonNode body) {
        ContractJson.requireObject(body);
        DocumentType type = ContractMappings.VEHICLE_DOCUMENT_BY_NAME.get(ContractJson.text(body, "tipo"));
        if (type == null) {
            throw new IllegalArgumentException("tipo debe ser SEGURO, CEDULA_VERDE o VTV.");
        }
        String numero = ContractJson.textMax(body, "numero", 50);
        String entidad = ContractJson.optionalTextMax(body, "entidad_emisora", 255);
        LocalDate emision = ContractJson.localDate(body, "fecha_emision");
        LocalDate vencimiento = ContractJson.localDate(body, "fecha_vencimiento");
        String url = ContractMappings.normalizeHttpUrl(ContractJson.text(body, "url_archivo"));
        Document saved = onboarding.registerVehicleDocument(idConductor, idVehiculo, type, numero, entidad, emision, vencimiento, url);
        return ResponseEntity.created(URI.create("/api/v1/conductores/" + idConductor + "/vehiculos/" + idVehiculo + "/documentacion"))
                .body(DriverStateContractController.document(saved, clock.instant()));
    }

    @PostMapping("/{idConductor}/vehiculos/{idVehiculo}/habilitacion")
    public HabilitacionVehiculoEventos resolverHabilitacionVehiculo(
            @PathVariable UUID idConductor, @PathVariable UUID idVehiculo, @RequestBody JsonNode body) {
        AccionSolicitud accion = parseAccion(body);
        List<QualificationDecision> eventos = qualification.decideContract(idConductor, idVehiculo, accion.status(), accion.motivo());
        return new HabilitacionVehiculoEventos(idVehiculo, ContractMappings.habilitacion(accion.status().name()),
                eventos.stream().map(HabilitacionEventoJson::of).toList());
    }

    private static AccionSolicitud parseAccion(JsonNode body) {
        ContractJson.requireObject(body);
        QualificationStatus status = ContractMappings.ACCION_TO_STATUS.get(ContractJson.text(body, "accion"));
        if (status == null) {
            throw new IllegalArgumentException("accion debe ser APROBAR, OBSERVAR, SUSPENDER o RECHAZAR.");
        }
        String motivo = ContractJson.text(body, "motivo");
        return new AccionSolicitud(status, motivo);
    }

    private record AccionSolicitud(QualificationStatus status, String motivo) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Conductor(UUID id, String dni, String nombre, String apellido, String telefono, String email,
            List<DriverDirectoryContractController.DocumentoConductor> documentos,
            List<DriverDirectoryContractController.VehiculoResumen> vehiculos,
            String habilitacion, String estado,
            @JsonProperty("puntaje_promedio") Double puntajePromedio,
            @JsonProperty("cantidad_calificaciones") int cantidadCalificaciones) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record HabilitacionHistorialItem(String estado, String motivo, @JsonProperty("id_operador") UUID idOperador, String fecha) {
        static HabilitacionHistorialItem of(QualificationDecision d) {
            return new HabilitacionHistorialItem(ContractMappings.habilitacion(d.newStatus().name()), d.reason(),
                    d.operatorId(), ContractMappings.utc(d.occurredAt()));
        }
    }

    public record HabilitacionResumen(@JsonProperty("id_conductor") UUID idConductor, String estado,
            List<HabilitacionHistorialItem> historial) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record HabilitacionEventoJson(UUID id, String accion, @JsonProperty("estado_anterior") String estadoAnterior,
            @JsonProperty("estado_nuevo") String estadoNuevo, String motivo, @JsonProperty("id_operador") UUID idOperador, String fecha) {
        static HabilitacionEventoJson of(QualificationDecision d) {
            String prev = d.previousStatus() == null ? null : ContractMappings.habilitacion(d.previousStatus().name());
            return new HabilitacionEventoJson(d.id(), ContractMappings.accion(d), prev,
                    ContractMappings.habilitacion(d.newStatus().name()), d.reason(), d.operatorId(), ContractMappings.utc(d.occurredAt()));
        }
    }

    public record HabilitacionEventos(@JsonProperty("id_conductor") UUID idConductor, String estado,
            List<HabilitacionEventoJson> eventos) {}

    public record HabilitacionVehiculoEventos(@JsonProperty("id_vehiculo") UUID idVehiculo, String estado,
            List<HabilitacionEventoJson> eventos) {}
}
