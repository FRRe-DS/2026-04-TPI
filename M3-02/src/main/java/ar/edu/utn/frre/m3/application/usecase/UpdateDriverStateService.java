package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.TransicionInvalidaException;
import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.port.AuditLogRepository;
import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.OutboxRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.Vehicle;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotQualifiedException;
import ar.edu.utn.frre.m3.domain.exception.VehicleNotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Contrato M3 2.0.0 · {@code PATCH /conductores/{id_conductor}/estado}. El conductor (o un operador) informa su
 * estado, el vehículo activo y la ubicación:
 * <ul>
 *   <li>{@code DESCONECTADO} y {@code CONECTADO} se aceptan siempre, también desde {@code OCUPADO}.</li>
 *   <li>{@code DISPONIBLE} exige conductor, vehículo y documentos aprobados y vigentes.
 *       Desde {@code DESCONECTADO} también conecta; desde {@code OCUPADO} libera.</li>
 *   <li>Quitar el vehículo activo o cambiarlo por uno no aprobado estando DISPONIBLE pasa a CONECTADO.</li>
 *   <li>Latitud y longitud (siempre juntas) se guardan con la hora del servidor.</li>
 * </ul>
 * Cada cambio sube la versión del conductor y encola el aviso a M4 ({@code estado-operativo}).
 */
public class UpdateDriverStateService {

    private static final Set<String> REQUESTABLE = Set.of("DESCONECTADO", "CONECTADO", "DISPONIBLE", "OCUPADO");

    private final DriverRepository drivers;
    private final VehicleRepository vehicles;
    private final AvailabilityIntentRepository intents;
    private final OutboxRepository outbox;
    private final AuditLogRepository audit;
    private final UnitOfWork transactions;
    private final DriverOccupancyService occupancy;
    private final LocationSimulationService locations;
    private final DriverOperationalStatusService status;
    private final Clock clock;
    private final DocumentRepository documents;

    public UpdateDriverStateService(DriverRepository drivers, VehicleRepository vehicles, AvailabilityIntentRepository intents,
            OutboxRepository outbox, AuditLogRepository audit, UnitOfWork transactions, DriverOccupancyService occupancy,
            LocationSimulationService locations, DriverOperationalStatusService status, Clock clock, DocumentRepository documents) {
        this.drivers = Objects.requireNonNull(drivers);
        this.vehicles = Objects.requireNonNull(vehicles);
        this.intents = Objects.requireNonNull(intents);
        this.outbox = Objects.requireNonNull(outbox);
        this.audit = Objects.requireNonNull(audit);
        this.transactions = Objects.requireNonNull(transactions);
        this.occupancy = Objects.requireNonNull(occupancy);
        this.locations = Objects.requireNonNull(locations);
        this.status = Objects.requireNonNull(status);
        this.clock = Objects.requireNonNull(clock);
        this.documents = Objects.requireNonNull(documents);
    }

    public DriverOperationalStatusService.Status execute(UpdateDriverStateCommand c) {
        change(c);
        if (c.latitude() != null) locations.recordReportedLocation(c.driverId(), c.latitude(), c.longitude());
        return status.status(c.driverId());
    }

    /**
     * Aplica el estado pedido con las reglas de arriba, sin ubicación ni respuesta. Lo usa también la pantalla
     * "Disponibilidad" ({@link RequestAvailabilityService}), así las dos puertas deciden igual (hallazgo E4).
     * Si ya hay una transacción abierta, se suma a ella.
     */
    public void change(UpdateDriverStateCommand c) {
        validateShape(c);
        transactions.executeInTransaction(() -> apply(c));
    }

    private static void validateShape(UpdateDriverStateCommand c) {
        if (c.estado() == null && !c.vehicleProvided() && c.latitude() == null && c.longitude() == null)
            throw new IllegalArgumentException("Indicá al menos un campo: estado, id_vehiculo_activo o la ubicación.");
        if (c.estado() != null && !REQUESTABLE.contains(c.estado()))
            throw new IllegalArgumentException("estado debe ser DESCONECTADO, CONECTADO, DISPONIBLE u OCUPADO.");
        if ((c.latitude() == null) != (c.longitude() == null))
            throw new IllegalArgumentException("latitud y longitud se informan juntas.");
        if (c.latitude() != null && (!Double.isFinite(c.latitude()) || c.latitude() < -90 || c.latitude() > 90
                || !Double.isFinite(c.longitude()) || c.longitude() < -180 || c.longitude() > 180))
            throw new IllegalArgumentException("latitud debe estar entre -90 y 90 y longitud entre -180 y 180.");
    }

    private void apply(UpdateDriverStateCommand c) {
        UUID driverId = c.driverId();
        Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
        AvailabilityIntent intent = intents.findByDriverId(driverId).orElse(null);
        if (intent == null && c.estado() == null && !c.vehicleProvided()) return; // sólo ubicación

        UUID vehicleId = c.vehicleProvided() ? c.vehicleId() : intent == null ? null : intent.getVehicleId();
        Vehicle vehicle = vehicleId == null ? null : vehicles.findByIdAndDriverId(vehicleId, driverId)
                .orElseThrow(() -> new VehicleNotFoundException(vehicleId));
        boolean connected = intent != null && intent.isConnected();
        boolean available = intent != null && intent.isAvailable();

        if ("OCUPADO".equals(c.estado())) {
            boolean currentlyConnected = intent != null && intent.isConnected();
            boolean currentlyBusy = currentlyConnected && (intent.isOccupied() || locations.isOccupied(driverId));
            Vehicle currentVehicle = intent == null || intent.getVehicleId() == null ? null
                    : vehicles.findByIdAndDriverId(intent.getVehicleId(), driverId).orElse(null);
            boolean currentlyAvailable = currentlyConnected && !currentlyBusy && intent.isAvailable()
                    && DispatchQualification.isDispatchable(driver, currentVehicle);
            if (!currentlyBusy && !currentlyAvailable) {
                throw new TransicionInvalidaException("Sólo podés pasar a OCUPADO desde DISPONIBLE.");
            }
            if (currentlyBusy) {
                return; // Contrato 3.0.1: si ya está OCUPADO responde 200 sin cambios.
            }
            Instant now = clock.instant();
            if (c.vehicleProvided() && !Objects.equals(vehicleId, intent.getVehicleId())) {
                if (!DispatchQualification.isDispatchable(driver, vehicle)) {
                    throw new DriverNotQualifiedException(driverId, "El conductor debe estar habilitado y tener un vehículo activo habilitado.");
                }
                intent.update(vehicleId, true, true, now);
            }
            intent.occupy(now);
            AvailabilityIntent saved = intents.save(intent);
            driver.incrementVersion();
            drivers.save(driver);
            audit.append("AvailabilityIntent", saved.getId(), "OCCUPY", c.actor(), c.correlationId(),
                    "occupied=true, desiredVersion=" + saved.getDesiredVersion());
            outbox.enqueue(saved, c.correlationId());
            return;
        }

        if (c.estado() != null) {
            switch (c.estado()) {
                case "DESCONECTADO" -> { connected = false; available = false; }
                case "CONECTADO" -> { connected = true; available = false; }
                default -> {
                    if (!DispatchQualification.isDispatchable(driver, vehicle))
                        throw new DriverNotQualifiedException(driverId, "El conductor debe estar habilitado y tener un vehículo activo habilitado.");
                    validateDocuments(driverId, vehicle);
                    connected = true; available = true;
                }
            }
        } else if (available && !DispatchQualification.isDispatchable(driver, vehicle)) {
            available = false; // quitó el vehículo activo o lo cambió por uno no aprobado
        }

        Instant now = clock.instant();
        boolean changed;
        if (intent == null) {
            intent = AvailabilityIntent.create(driverId, vehicleId, connected, available, now);
            changed = true;
        } else {
            // Pedir cualquier estado quita la ocupación (OCUPADO → DISPONIBLE/CONECTADO/DESCONECTADO).
            boolean released = c.estado() != null && occupancy.releaseOnRequest(intent);
            boolean flagsChanged = connected != intent.isConnected() || available != intent.isAvailable()
                    || !Objects.equals(vehicleId, intent.getVehicleId());
            if (flagsChanged) intent.update(vehicleId, connected, available, now);
            changed = released || flagsChanged;
        }
        if (!changed) return;
        AvailabilityIntent saved = intents.save(intent);
        driver.incrementVersion();
        drivers.save(driver);
        audit.append("AvailabilityIntent", saved.getId(), "UPDATE_STATE", c.actor(), c.correlationId(),
                "connected=" + saved.isConnected() + ", available=" + saved.isAvailable() + ", occupied=" + saved.isOccupied()
                        + ", vehicleId=" + saved.getVehicleId() + ", desiredVersion=" + saved.getDesiredVersion());
        outbox.enqueue(saved, c.correlationId());
    }

    /** Reutiliza la validación documental de la habilitación antes de permitir DISPONIBLE. */
    private void validateDocuments(UUID driverId, Vehicle vehicle) {
        Instant now = clock.instant();
        var license = documents.findCurrentLicenseByDriverId(driverId).orElse(null);
        QualificationService.requireValid(license, now, "licencia");
        QualificationService.requireValid(documents.findCurrentByVehicleIdAndType(vehicle.getId(),
                ar.edu.utn.frre.m3.domain.DocumentType.INSURANCE).orElse(null), now, "seguro");
        QualificationService.requireValid(documents.findCurrentByVehicleIdAndType(vehicle.getId(),
                ar.edu.utn.frre.m3.domain.DocumentType.VEHICLE_REGISTRATION).orElse(null), now, "cédula");
        var service = ar.edu.utn.frre.m3.domain.ServiceType.valueOf(vehicle.getVehicleType());
        if (!license.getServiceTypes().contains(service) || !vehicle.getServiceTypes().contains(service.name()))
            throw new DriverNotQualifiedException(driverId, "La licencia y el vehículo deben permitir el servicio seleccionado.");
    }
}
