package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.DriverOperationalState;
import ar.edu.utn.frre.m3.domain.Vehicle;
import ar.edu.utn.frre.m3.domain.exception.VehicleNotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;

/**
 * Consultas de sólo lectura que M4 hace a M3 para validar candidatos (contrato M3 2.0.0):
 * estado operativo, última ubicación y vehículo del conductor.
 *
 * <p>No modifica datos. {@code DISPONIBLE} se informa sólo si en este momento se cumple la regla del contrato
 * M3 2.0.0 ({@link DispatchQualification}): conductor aprobado y vehículo activo aprobado. Si dejó de cumplirse
 * después de conectarse (por ejemplo suspendieron el auto), se informa {@code CONECTADO}. {@code OCUPADO} sale de
 * la intención guardada ({@code occupied}).
 */
public class DriverOperationalStatusService {

    public record Status(UUID driverId, DriverOperationalState state, UUID activeVehicleId, Instant updatedAt, long driverVersion) {}
    public record LastLocation(UUID driverId, Double latitude, Double longitude, Instant recordedAt) {}
    public record VehicleView(Vehicle vehicle, List<Document> currentDocuments) {}

    private final DriverRepository drivers;
    private final AvailabilityIntentRepository intents;
    private final VehicleRepository vehicles;
    private final DocumentRepository documents;
    private final LocationSimulationService locations;
    private final Clock clock;

    public DriverOperationalStatusService(DriverRepository drivers, AvailabilityIntentRepository intents,
            VehicleRepository vehicles, DocumentRepository documents, LocationSimulationService locations, Clock clock) {
        this.drivers = Objects.requireNonNull(drivers);
        this.intents = Objects.requireNonNull(intents);
        this.vehicles = Objects.requireNonNull(vehicles);
        this.documents = Objects.requireNonNull(documents);
        this.locations = Objects.requireNonNull(locations);
        this.clock = Objects.requireNonNull(clock);
    }

    public Status status(UUID driverId) {
        Driver driver = requireDriver(driverId);
        AvailabilityIntent intent = intents.findByDriverId(driverId).orElse(null);
        return statusOf(driver, intent, vehicleId -> vehicles.findByIdAndDriverId(vehicleId, driverId).orElse(null));
    }

    /**
     * Estado de varios conductores con una sola consulta de intenciones ({@code GET /conductores}). Misma regla que
     * {@link #status}; el vehículo activo se busca entre los vehículos ya leídos de cada conductor.
     */
    Map<UUID, Status> statuses(List<Driver> drivers, Map<UUID, List<Vehicle>> vehiclesByDriver) {
        Map<UUID, AvailabilityIntent> intentByDriver = new HashMap<>();
        intents.findByDriverIds(drivers.stream().map(Driver::getId).toList())
                .forEach(intent -> intentByDriver.put(intent.getDriverId(), intent));
        Map<UUID, Status> byDriver = new HashMap<>();
        for (Driver driver : drivers) {
            List<Vehicle> own = vehiclesByDriver.getOrDefault(driver.getId(), List.of());
            byDriver.put(driver.getId(), statusOf(driver, intentByDriver.get(driver.getId()),
                    vehicleId -> own.stream().filter(car -> vehicleId.equals(car.getId())).findFirst().orElse(null)));
        }
        return byDriver;
    }

    public LastLocation location(UUID driverId) {
        requireDriver(driverId);
        return lastLocation(driverId, locations.currentLocation(driverId));
    }

    /** Última ubicación de varios conductores, con una sola consulta para los que no están en memoria ({@code GET /conductores}). */
    Map<UUID, LastLocation> locations(Collection<UUID> driverIds) {
        Map<UUID, LocationSimulationService.LocationSnapshot> known = locations.currentLocations(driverIds);
        Map<UUID, LastLocation> byDriver = new HashMap<>();
        driverIds.forEach(id -> byDriver.put(id, lastLocation(id, known.get(id))));
        return byDriver;
    }

    private static LastLocation lastLocation(UUID driverId, LocationSimulationService.LocationSnapshot snapshot) {
        if (snapshot == null) return new LastLocation(driverId, null, null, null);
        return new LastLocation(driverId, snapshot.latitude(), snapshot.longitude(), snapshot.recordedAt().toInstant());
    }

    public VehicleView vehicle(UUID driverId, UUID vehicleId) {
        requireDriver(driverId);
        Vehicle vehicle = vehicles.findByIdAndDriverId(vehicleId, driverId)
                .orElseThrow(() -> new VehicleNotFoundException(vehicleId));
        List<Document> current = List.of(DocumentType.INSURANCE, DocumentType.VEHICLE_REGISTRATION, DocumentType.VTV).stream()
                .map(type -> documents.findCurrentByVehicleIdAndType(vehicleId, type))
                .flatMap(Optional::stream)
                .toList();
        return new VehicleView(vehicle, current);
    }

    /** {@code vehicleOfDriver} da el vehículo del conductor con ese id (o null); se usa sólo si hace falta para DISPONIBLE. */
    private Status statusOf(Driver driver, AvailabilityIntent intent, Function<UUID, Vehicle> vehicleOfDriver) {
        if (intent == null) {
            Instant lastChange = driver.getUpdatedAt() != null ? driver.getUpdatedAt()
                    : driver.getCreatedAt() != null ? driver.getCreatedAt() : clock.instant();
            return new Status(driver.getId(), DriverOperationalState.OFFLINE, null, lastChange, driver.getVersion());
        }
        return new Status(driver.getId(), stateOf(driver, intent, vehicleOfDriver), intent.getVehicleId(), intent.getUpdatedAt(),
                driver.getVersion());
    }

    private DriverOperationalState stateOf(Driver driver, AvailabilityIntent intent, Function<UUID, Vehicle> vehicleOfDriver) {
        if (!intent.isConnected()) return DriverOperationalState.OFFLINE;
        // OCUPADO guardado en la intención; el Set del simulador sólo lo usa el flujo viejo (obsoleto).
        if (intent.isOccupied() || locations.isOccupied(driver.getId())) return DriverOperationalState.BUSY;
        if (intent.isAvailable() && qualifiedToDispatch(driver, intent.getVehicleId(), vehicleOfDriver)) return DriverOperationalState.AVAILABLE;
        return DriverOperationalState.CONNECTED;
    }

    /** Regla del contrato M3 2.0.0 para DISPONIBLE: conductor y vehículo activo aprobados (decisión de Juli, 29/11). */
    private static boolean qualifiedToDispatch(Driver driver, UUID vehicleId, Function<UUID, Vehicle> vehicleOfDriver) {
        Vehicle vehicle = vehicleId == null ? null : vehicleOfDriver.apply(vehicleId);
        return DispatchQualification.isDispatchable(driver, vehicle);
    }

    private Driver requireDriver(UUID driverId) {
        return drivers.findById(driverId).orElseThrow(() -> DriverNotFoundException.forId(driverId));
    }
}
