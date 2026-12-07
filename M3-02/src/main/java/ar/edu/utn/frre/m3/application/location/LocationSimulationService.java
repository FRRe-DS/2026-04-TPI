package ar.edu.utn.frre.m3.application.location;

import ar.edu.utn.frre.m3.application.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.M4LocationPort;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.Vehicle;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Generates small, bounded movements for connected drivers and publishes them to M4.
 * The in-memory position store is intentionally isolated from the driver domain.
 */
public class LocationSimulationService {
    private static final Logger log = LoggerFactory.getLogger(LocationSimulationService.class);
    private static final ZoneId ARGENTINA = ZoneId.of("America/Argentina/Buenos_Aires");
    private static final double METERS_PER_DEGREE = 111_000.0;
    // Circuito de demostración: 9 de Julio, Güemes, Almirante Brown y Pellegrini.
    // Geometría de calles: OpenStreetMap, © sus colaboradores (ODbL).
    static final List<GeoPosition> DEMO_ROUTE = List.of(
            new GeoPosition(-27.4526561, -58.9847016),
            new GeoPosition(-27.4525918, -58.9847762),
            new GeoPosition(-27.4522995, -58.9851202),
            new GeoPosition(-27.4519648, -58.9855158),
            new GeoPosition(-27.4518927, -58.9855896),
            new GeoPosition(-27.4518545, -58.9855457),
            new GeoPosition(-27.4512328, -58.9848490),
            new GeoPosition(-27.4511392, -58.9847454),
            new GeoPosition(-27.4510647, -58.9846572),
            new GeoPosition(-27.4504301, -58.9839469),
            new GeoPosition(-27.4503619, -58.9838663),
            new GeoPosition(-27.4504410, -58.9837742),
            new GeoPosition(-27.4510482, -58.9830801),
            new GeoPosition(-27.4511282, -58.9829905),
            new GeoPosition(-27.4512045, -58.9830708),
            new GeoPosition(-27.4518438, -58.9837795),
            new GeoPosition(-27.4519040, -58.9838577),
            new GeoPosition(-27.4519609, -58.9839215),
            new GeoPosition(-27.4525958, -58.9846336));

    private final AvailabilityIntentRepository intents;
    private final DriverRepository drivers;
    private final VehicleRepository vehicles;
    private final M4LocationPort m4;
    private final Clock clock;
    private final double maxStepMeters;
    private final ar.edu.utn.frre.m3.application.port.DriverLocationRepository locationStore;
    private final Map<UUID, LocationSnapshot> positions = new ConcurrentHashMap<>();
    private final Map<UUID, Integer> nextRoutePoint = new ConcurrentHashMap<>();
    private final Set<UUID> occupiedDrivers = ConcurrentHashMap.newKeySet();

    public LocationSimulationService(AvailabilityIntentRepository intents, DriverRepository drivers,
            VehicleRepository vehicles, M4LocationPort m4, Clock clock, double maxStepMeters) {
        this(intents, drivers, vehicles, m4, clock, maxStepMeters, NO_STORE);
    }

    /** Con {@code locationStore}, cada punto se guarda en la base y se relee al arrancar (contrato M3 2.0.0). */
    public LocationSimulationService(AvailabilityIntentRepository intents, DriverRepository drivers,
            VehicleRepository vehicles, M4LocationPort m4, Clock clock, double maxStepMeters,
            ar.edu.utn.frre.m3.application.port.DriverLocationRepository locationStore) {
        if (!Double.isFinite(maxStepMeters) || maxStepMeters <= 0 || maxStepMeters > 500) {
            throw new IllegalArgumentException("maxStepMeters must be between 0 and 500");
        }
        this.intents = intents;
        this.drivers = drivers;
        this.vehicles = vehicles;
        this.m4 = m4;
        this.clock = clock;
        this.maxStepMeters = maxStepMeters;
        this.locationStore = java.util.Objects.requireNonNull(locationStore);
    }

    /** Advances and sends exactly one point for each currently connected driver. */
    public void publishConnectedLocations() {
        for (AvailabilityIntent intent : intents.findConnected()) {
            if (!intent.isConnected()) continue;
            try {
                LocationSnapshot next = positions.compute(intent.getDriverId(), (driverId, current) -> {
                    GeoPosition currentPosition = current == null ? null
                            : new GeoPosition(current.latitude(), current.longitude());
                    GeoPosition position = currentPosition == null || !nextRoutePoint.containsKey(driverId)
                            ? initialPosition(driverId) : nextPosition(driverId, currentPosition);
                    return new LocationSnapshot(driverId, position.latitude(), position.longitude(), now(), false);
                });
                store(next);
                publish(intent, next);
                markM4Synced(intent.getDriverId());
            } catch (RuntimeException ex) {
                log.warn("[LOCATION-SIM] unable to publish driver={} reason={}", intent.getDriverId(), ex.getMessage());
            }
        }
    }

    /** Repositions a driver after M6 reports a completed trip and immediately publishes it. */
    public void setCompletedTripDestination(UUID driverId, String status, GeoPosition destination) {
        if (!"FINALIZADO".equals(status)) {
            throw new IllegalArgumentException("Only FINALIZADO trips can update simulated location");
        }
        Driver driver = drivers.findById(driverId).orElseThrow(() -> DriverNotFoundException.forId(driverId));
        occupiedDrivers.remove(driverId);
        LocationSnapshot snapshot = new LocationSnapshot(driverId, destination.latitude(), destination.longitude(), now(), false);
        positions.put(driverId, snapshot);
        nextRoutePoint.put(driverId, nearestRoutePoint(destination));
        store(snapshot);
        AvailabilityIntent intent = intents.findByDriverId(driverId).orElse(null);
        log.info("[LOCATION-SIM] M6 completed trip reposition driver={} lat={} lng={}",
                driverId, destination.latitude(), destination.longitude());
        publish(driver, intent, snapshot);
        markM4Synced(driverId);
    }

    /** Avanza en línea recta hasta el próximo punto; dobla recién al llegar a él. */
    private GeoPosition nextPosition(UUID driverId, GeoPosition current) {
        int index = nextRoutePoint.get(driverId);
        GeoPosition target = DEMO_ROUTE.get(index);
        double deltaLat = target.latitude() - current.latitude();
        double deltaLon = target.longitude() - current.longitude();
        double meters = Math.hypot(deltaLat * METERS_PER_DEGREE,
                deltaLon * METERS_PER_DEGREE * Math.cos(Math.toRadians(current.latitude())));
        double step = Math.min(maxStepMeters, 8.0);
        if (meters <= step) {
            nextRoutePoint.put(driverId, (index + 1) % DEMO_ROUTE.size());
            return target;
        }
        double fraction = step / meters;
        return new GeoPosition(current.latitude() + deltaLat * fraction, current.longitude() + deltaLon * fraction);
    }

    public GeoPosition currentPosition(UUID driverId) {
        LocationSnapshot snapshot = currentLocation(driverId);
        return snapshot == null ? null : new GeoPosition(snapshot.latitude(), snapshot.longitude());
    }

    /** Última ubicación: la del simulador en memoria o, si M3 se reinició, la guardada en la base. */
    public LocationSnapshot currentLocation(UUID driverId) {
        LocationSnapshot cached = positions.get(driverId);
        if (cached != null) return cached;
        return locationStore.find(driverId).map(this::remember).orElse(null);
    }

    /**
     * Igual que {@link #currentLocation} para varios conductores ({@code GET /conductores}): lo que no está en memoria se
     * lee de la base en una sola consulta. Los conductores sin ubicación no aparecen en el resultado.
     */
    public Map<UUID, LocationSnapshot> currentLocations(Collection<UUID> driverIds) {
        Map<UUID, LocationSnapshot> found = new HashMap<>();
        List<UUID> missing = new ArrayList<>();
        for (UUID driverId : driverIds) {
            LocationSnapshot cached = positions.get(driverId);
            if (cached != null) found.put(driverId, cached);
            else missing.add(driverId);
        }
        if (!missing.isEmpty()) {
            locationStore.findByDriverIds(missing).forEach(stored -> found.put(stored.driverId(), remember(stored)));
        }
        return found;
    }

    /** Guarda en memoria la ubicación leída de la base (si mientras tanto llegó una más nueva, gana esa). */
    private LocationSnapshot remember(DriverLocation stored) {
        return positions.computeIfAbsent(stored.driverId(), id -> new LocationSnapshot(id,
                stored.latitude(), stored.longitude(), OffsetDateTime.ofInstant(stored.recordedAt(), ARGENTINA), false));
    }

    /**
     * Ubicación informada por el conductor ({@code PATCH /conductores/{id}/estado} con latitud y longitud).
     * Se guarda con la hora del servidor y se le manda a M4; si M4 falla, la ubicación queda guardada igual.
     */
    public LocationSnapshot recordReportedLocation(UUID driverId, double latitude, double longitude) {
        Driver driver = drivers.findById(driverId).orElseThrow(() -> DriverNotFoundException.forId(driverId));
        LocationSnapshot snapshot = new LocationSnapshot(driverId, latitude, longitude, now(), false);
        positions.put(driverId, snapshot);
        nextRoutePoint.put(driverId, nearestRoutePoint(new GeoPosition(latitude, longitude)));
        store(snapshot);
        try {
            publish(driver, intents.findByDriverId(driverId).orElse(null), snapshot);
            markM4Synced(driverId);
        } catch (RuntimeException ex) {
            log.warn("[LOCATION] driver={} ubicación guardada, pero no se pudo enviar a M4", driverId);
        }
        return positions.get(driverId);
    }

    private void store(LocationSnapshot snapshot) {
        locationStore.save(new DriverLocation(snapshot.driverId(), snapshot.latitude(), snapshot.longitude(),
                snapshot.recordedAt().toInstant()));
    }

    /** True mientras el conductor tiene un viaje asignado o en curso (estado en memoria, se pierde al reiniciar). */
    public boolean isOccupied(UUID driverId) {
        return occupiedDrivers.contains(driverId);
    }

    /** Publishes busy state with location without changing the driver's persisted availability intent. */
    public void setOccupied(UUID driverId, boolean occupied) {
        if (occupied) occupiedDrivers.add(driverId);
        else occupiedDrivers.remove(driverId);
        if (!occupied) return;
        AvailabilityIntent intent = intents.findByDriverId(driverId).orElse(null);
        if (intent == null || !intent.isConnected()) return;
        try {
            LocationSnapshot snapshot = positions.computeIfAbsent(driverId, id -> {
                GeoPosition initial = initialPosition(id);
                return new LocationSnapshot(id, initial.latitude(), initial.longitude(), now(), false);
            });
            store(snapshot);
            publish(intent, snapshot);
            markM4Synced(driverId);
        } catch (RuntimeException ex) {
            log.warn("[LOCATION-SIM] unable to publish occupied state driver={} reason={}", driverId, ex.getMessage());
        }
    }

    private GeoPosition initialPosition(UUID driverId) {
        int index = Math.floorMod(driverId.hashCode(), DEMO_ROUTE.size());
        nextRoutePoint.put(driverId, (index + 1) % DEMO_ROUTE.size());
        return DEMO_ROUTE.get(index);
    }

    private int nearestRoutePoint(GeoPosition position) {
        int nearest = 0;
        double best = Double.POSITIVE_INFINITY;
        for (int i = 0; i < DEMO_ROUTE.size(); i++) {
            GeoPosition point = DEMO_ROUTE.get(i);
            double distance = Math.hypot(point.latitude() - position.latitude(), point.longitude() - position.longitude());
            if (distance < best) { best = distance; nearest = i; }
        }
        return nearest;
    }

    private void publish(AvailabilityIntent intent, LocationSnapshot snapshot) {
        Driver driver = drivers.findById(intent.getDriverId())
                .orElseThrow(() -> DriverNotFoundException.forId(intent.getDriverId()));
        publish(driver, intent, snapshot);
    }

    private void publish(Driver driver, AvailabilityIntent intent, LocationSnapshot snapshot) {
        Vehicle vehicle = intent == null || intent.getVehicleId() == null ? null : vehicles.findById(intent.getVehicleId()).orElse(null);
        boolean enabled = driver.getQualificationStatus() != null
                && driver.getQualificationStatus().isApproved()
                && vehicle != null && "APPROVED".equals(vehicle.getQualificationStatus());
        boolean connected = intent != null && intent.isConnected();
        boolean available = connected && intent.effectiveAvailable() && enabled && !occupiedDrivers.contains(driver.getId());
        LocationUpdate update = new LocationUpdate(driver.getId(), vehicle == null ? null : vehicle.getId(), enabled,
                vehicle == null ? null : vehicle.getVehicleType(), connected, available,
                snapshot.latitude(), snapshot.longitude(), snapshot.recordedAt());
        log.info("[LOCATION-SIM] driver={} lat={} lng={}", driver.getId(), snapshot.latitude(), snapshot.longitude());
        log.info("[M4] sending location driver={}", driver.getId());
        m4.sendLocation(update);
        log.info("[M4] location synchronized driver={}", driver.getId());
    }

    private void markM4Synced(UUID driverId) {
        positions.computeIfPresent(driverId, (id, current) -> new LocationSnapshot(id,
                current.latitude(), current.longitude(), current.recordedAt(), true));
    }

    private OffsetDateTime now() {
        return OffsetDateTime.ofInstant(clock.instant(), ARGENTINA);
    }

    /** Sin base (pruebas y configuraciones viejas): la ubicación vive sólo en memoria, como antes. */
    private static final ar.edu.utn.frre.m3.application.port.DriverLocationRepository NO_STORE =
            new ar.edu.utn.frre.m3.application.port.DriverLocationRepository() {
                public java.util.Optional<DriverLocation> find(UUID driverId) { return java.util.Optional.empty(); }
                public void save(DriverLocation location) { }
            };

    public record LocationSnapshot(UUID driverId, double latitude, double longitude,
            OffsetDateTime recordedAt, boolean m4Synced) {}
}
