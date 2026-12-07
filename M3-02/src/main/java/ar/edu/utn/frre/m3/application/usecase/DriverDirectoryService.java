package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.calificacion.DriverRatingService;
import ar.edu.utn.frre.m3.application.calificacion.RatingSummary;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.Vehicle;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Contrato M3 2.0.0 · {@code GET /conductores} y {@code GET /conductores/{id}}: arma la vista {@code ConductorConUbicacion}
 * (datos personales, licencia vigente, vehículos, estado operativo, ubicación guardada y calificaciones).
 *
 * <p>El listado junta los datos de todos los conductores con un número fijo de consultas (una por tabla), no una tanda
 * por conductor: con k6 y 50 usuarios, armar cada conductor por separado llevaba la respuesta a 10,9 s. Los filtros se
 * aplican en memoria y en orden, para no leer lo que después se descarta: habilitación (está en el conductor), después
 * estado y vehículos, y recién al final licencia, calificaciones y ubicación de los que quedaron.
 */
public class DriverDirectoryService {

    /** Vista de un conductor; {@code license} puede ser null. */
    public record DriverView(Driver driver, DriverOperationalStatusService.Status status, DriverOperationalStatusService.LastLocation location,
            List<Vehicle> vehicles, Document license, RatingSummary rating) {}

    private final DriverRepository drivers;
    private final VehicleRepository vehicles;
    private final DocumentRepository documents;
    private final DriverOperationalStatusService status;
    private final DriverRatingService ratings;

    public DriverDirectoryService(DriverRepository drivers, VehicleRepository vehicles, DocumentRepository documents,
            DriverOperationalStatusService status, DriverRatingService ratings) {
        this.drivers = Objects.requireNonNull(drivers);
        this.vehicles = Objects.requireNonNull(vehicles);
        this.documents = Objects.requireNonNull(documents);
        this.status = Objects.requireNonNull(status);
        this.ratings = Objects.requireNonNull(ratings);
    }

    private static final DriverFilter NO_FILTER = new DriverFilter(null, null, null, null);

    public DriverView get(UUID driverId) {
        return views(List.of(drivers.findById(driverId).orElseThrow(() -> new DriverNotFoundException(driverId))), NO_FILTER).get(0);
    }

    public List<DriverView> list(DriverFilter filter) {
        return views(drivers.findAll(), filter);
    }

    private List<DriverView> views(List<Driver> all, DriverFilter f) {
        List<Driver> candidates = all.stream().filter(d -> habilitadoMatches(d, f)).toList();
        if (candidates.isEmpty()) return List.of();

        Map<UUID, List<Vehicle>> vehiclesByDriver = vehicles.findByDriverIds(ids(candidates)).stream()
                .collect(Collectors.groupingBy(Vehicle::getDriverId, LinkedHashMap::new, Collectors.toList()));
        Map<UUID, DriverOperationalStatusService.Status> statuses = status.statuses(candidates, vehiclesByDriver);
        List<Driver> matching = candidates.stream()
                .filter(d -> matches(statuses.get(d.getId()), vehiclesOf(vehiclesByDriver, d), f)).toList();
        if (matching.isEmpty()) return List.of();

        List<UUID> ids = ids(matching);
        Map<UUID, Document> licenses = new HashMap<>();
        documents.findCurrentLicensesByDriverIds(ids).forEach(license -> licenses.put(license.getDriverId(), license));
        Map<UUID, RatingSummary> summaries = ratings.summaries(ids);
        Map<UUID, DriverOperationalStatusService.LastLocation> locations = status.locations(ids);
        return matching.stream().map(d -> new DriverView(d, statuses.get(d.getId()), locations.get(d.getId()),
                vehiclesOf(vehiclesByDriver, d), licenses.get(d.getId()), summaries.get(d.getId()))).toList();
    }

    private static List<UUID> ids(List<Driver> drivers) {
        return drivers.stream().map(Driver::getId).toList();
    }

    private static List<Vehicle> vehiclesOf(Map<UUID, List<Vehicle>> vehiclesByDriver, Driver d) {
        return vehiclesByDriver.getOrDefault(d.getId(), List.of());
    }

    private static boolean habilitadoMatches(Driver d, DriverFilter f) {
        return f.habilitado() == null || (d.getQualificationStatus() == QualificationStatus.APPROVED) == f.habilitado();
    }

    private static boolean matches(DriverOperationalStatusService.Status status, List<Vehicle> cars, DriverFilter f) {
        if (f.estado() != null && status.state() != f.estado()) return false;
        if (f.tipoVehiculo() != null && cars.stream().noneMatch(car -> f.tipoVehiculo().equalsIgnoreCase(car.getVehicleType()))) return false;
        if (f.tipoServicio() != null && cars.stream().noneMatch(car -> "APPROVED".equals(car.getQualificationStatus())
                && offers(car.getServiceCategories(), f.tipoServicio()))) return false;
        return true;
    }

    /** STANDARD, PREMIUM y PETS son viajes de PASAJEROS; DELIVERY es ENVIOS. Sin categorías no ofrece ningún servicio. */
    private static boolean offers(Set<String> categories, String tipoServicio) {
        if (categories == null) return false;
        return categories.stream().anyMatch(c -> ("DELIVERY".equals(c) ? "ENVIOS" : "PASAJEROS").equals(tipoServicio));
    }
}
