package ar.edu.utn.frre.m3.application.location;

import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DriverLocationRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.M4LocationPort;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.Vehicle;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class LocationSimulationServiceTest {
    private static final Instant NOW = Instant.parse("2026-11-01T22:30:00Z");
    private final UUID driverId = UUID.fromString("f1f8e742-443d-4fd2-97f3-fadf74db7c8c");
    private final UUID vehicleId = UUID.fromString("7c29dfcf-36d8-46f5-9a88-e41d9ca1092b");
    private AvailabilityIntentRepository intents;
    private DriverRepository drivers;
    private VehicleRepository vehicles;
    private M4LocationPort m4;
    private LocationSimulationService simulation;
    private AvailabilityIntent connectedIntent;

    @BeforeEach
    void setUp() {
        intents = mock(AvailabilityIntentRepository.class);
        drivers = mock(DriverRepository.class);
        vehicles = mock(VehicleRepository.class);
        m4 = mock(M4LocationPort.class);
        simulation = new LocationSimulationService(intents, drivers, vehicles, m4,
                Clock.fixed(NOW, ZoneOffset.UTC), 35);
        connectedIntent = AvailabilityIntent.create(driverId, vehicleId, true, true, NOW);
        Driver driver = approvedDriver();
        Vehicle vehicle = approvedVehicle();
        when(drivers.findById(driverId)).thenReturn(Optional.of(driver));
        when(vehicles.findById(vehicleId)).thenReturn(Optional.of(vehicle));
    }

    @Test
    void connectedDriverMovesInSmallStepsAndEachPointIsSentToM4() {
        when(intents.findConnected()).thenReturn(List.of(connectedIntent));

        simulation.publishConnectedLocations();
        GeoPosition first = simulation.currentPosition(driverId);
        simulation.publishConnectedLocations();
        GeoPosition second = simulation.currentPosition(driverId);

        assertWithinResistencia(first);
        assertWithinResistencia(second);
        assertTrue(distanceMeters(first, second) <= 50, "each update should be a short walk, not a teleport");
        assertTrue(distanceMeters(first, second) > 0, "a connected driver should move");
        var sent = org.mockito.ArgumentCaptor.forClass(LocationUpdate.class);
        verify(m4, times(2)).sendLocation(sent.capture());
        assertEquals(driverId, sent.getAllValues().get(0).driverId());
        assertTrue(sent.getAllValues().get(0).connected());
        assertTrue(sent.getAllValues().get(0).available());
        assertEquals("2026-11-01T19:30-03:00", sent.getAllValues().get(0).recordedAt().toString());
    }

    @Test
    void simulationFollowsStreetSegmentsAndTurnsOnlyAtTheirEndpoints() {
        when(intents.findConnected()).thenReturn(List.of(connectedIntent));
        simulation.publishConnectedLocations();
        GeoPosition previous = simulation.currentPosition(driverId);
        int corners = 0;
        for (int i = 0; i < 250; i++) {
            simulation.publishConnectedLocations();
            GeoPosition next = simulation.currentPosition(driverId);
            assertTrue(distanceMeters(previous, next) <= 8.01, "no debe saltar de una cuadra a otra");
            assertTrue(sameStreetSegment(previous, next), "debe avanzar por un tramo del recorrido");
            if (LocationSimulationService.DEMO_ROUTE.contains(next)) corners++;
            previous = next;
        }
        assertTrue(corners >= 10, "el recorrido debe avanzar por varias esquinas");
    }

    private static boolean sameStreetSegment(GeoPosition first, GeoPosition second) {
        var route = LocationSimulationService.DEMO_ROUTE;
        for (int i = 0; i < route.size(); i++) {
            GeoPosition start = route.get(i), end = route.get((i + 1) % route.size());
            if (onSegment(first, start, end) && onSegment(second, start, end)) return true;
        }
        return false;
    }

    private static boolean onSegment(GeoPosition point, GeoPosition start, GeoPosition end) {
        return Math.abs(distanceMeters(start, point) + distanceMeters(point, end) - distanceMeters(start, end)) < 0.01;
    }

    @Test
    void disconnectedDriverDoesNotMoveOrSendLocation() {
        AvailabilityIntent disconnected = AvailabilityIntent.create(driverId, vehicleId, false, false, NOW);
        when(intents.findConnected()).thenReturn(List.of(disconnected));

        simulation.publishConnectedLocations();

        assertNull(simulation.currentPosition(driverId));
        verifyNoInteractions(m4);
    }

    @Test
    void completedTripRepositionsImmediatelyAndNextStepStartsAtDestination() {
        GeoPosition destination = new GeoPosition(-27.4698, -58.8306);
        when(intents.findByDriverId(driverId)).thenReturn(Optional.of(connectedIntent));
        when(intents.findConnected()).thenReturn(List.of(connectedIntent));

        simulation.setCompletedTripDestination(driverId, "FINALIZADO", destination);
        assertEquals(destination, simulation.currentPosition(driverId));
        var destinationUpdate = org.mockito.ArgumentCaptor.forClass(LocationUpdate.class);
        verify(m4).sendLocation(destinationUpdate.capture());
        assertEquals(destination.latitude(), destinationUpdate.getValue().latitude());
        assertEquals(destination.longitude(), destinationUpdate.getValue().longitude());

        simulation.publishConnectedLocations();
        assertTrue(distanceMeters(destination, simulation.currentPosition(driverId)) <= 50);
    }

    @Test
    void onlyCompletedTripsCanMoveTheSimulation() {
        assertThrows(IllegalArgumentException.class, () -> simulation.setCompletedTripDestination(
                driverId, "EN_CURSO", new GeoPosition(-27.4511, -58.9867)));
        verifyNoInteractions(m4);
    }

    @Test
    void assignedTripSuppressesAvailabilityAndCompletionRestoresIntentInTheM4LocationUpdate() {
        when(intents.findByDriverId(driverId)).thenReturn(Optional.of(connectedIntent));
        when(intents.findConnected()).thenReturn(List.of(connectedIntent));

        simulation.setOccupied(driverId, true);
        simulation.publishConnectedLocations();
        simulation.setCompletedTripDestination(driverId, "FINALIZADO", new GeoPosition(-27.4698, -58.8306));

        var sent = org.mockito.ArgumentCaptor.forClass(LocationUpdate.class);
        verify(m4, atLeast(2)).sendLocation(sent.capture());
        assertFalse(sent.getAllValues().get(0).available());
        assertFalse(sent.getAllValues().get(1).available());
        assertTrue(sent.getAllValues().get(sent.getAllValues().size() - 1).available());
    }

    // ── T9 · Ocupación y fallas de M4 (ramas que JaCoCo marcaba sin cubrir) ───────────────────

    @Test
    void cancelledTripFreesAnaWithoutRepositioningAndTheNextPointIsAvailableAgain() {
        when(intents.findByDriverId(driverId)).thenReturn(Optional.of(connectedIntent));
        when(intents.findConnected()).thenReturn(List.of(connectedIntent));
        simulation.setOccupied(driverId, true);
        assertTrue(simulation.isOccupied(driverId));
        clearInvocations(m4);

        simulation.setOccupied(driverId, false);
        assertFalse(simulation.isOccupied(driverId));
        verifyNoInteractions(m4); // liberar no publica: el próximo tick informa la posición
        simulation.publishConnectedLocations();

        var sent = org.mockito.ArgumentCaptor.forClass(LocationUpdate.class);
        verify(m4).sendLocation(sent.capture());
        assertTrue(sent.getValue().available());
    }

    @Test
    void busyButDisconnectedDriverIsMarkedOccupiedWithoutSendingAPoint() {
        when(intents.findByDriverId(driverId)).thenReturn(Optional.of(
                AvailabilityIntent.create(driverId, vehicleId, false, false, NOW)));
        simulation.setOccupied(driverId, true);
        assertTrue(simulation.isOccupied(driverId));

        UUID unknown = UUID.randomUUID();
        when(intents.findByDriverId(unknown)).thenReturn(Optional.empty());
        simulation.setOccupied(unknown, true);
        verifyNoInteractions(m4);
    }

    @Test
    void m4OutageNeverBreaksTheTripFlowOrTheSimulationTick() {
        when(intents.findByDriverId(driverId)).thenReturn(Optional.of(connectedIntent));
        when(intents.findConnected()).thenReturn(List.of(connectedIntent));
        doThrow(new IllegalStateException("M4 caído")).when(m4).sendLocation(any());

        assertDoesNotThrow(() -> simulation.setOccupied(driverId, true));
        assertTrue(simulation.isOccupied(driverId), "aunque M4 no se entere, M3 la sigue informando OCUPADO");
        assertDoesNotThrow(() -> simulation.publishConnectedLocations());
    }

    @Test
    void suspendedVehicleIsReportedNotEnabledAndNotAvailable() {
        Vehicle suspended = approvedVehicle();
        when(suspended.getQualificationStatus()).thenReturn("SUSPENDED");
        when(vehicles.findById(vehicleId)).thenReturn(Optional.of(suspended));
        when(intents.findConnected()).thenReturn(List.of(connectedIntent));

        simulation.publishConnectedLocations();

        var sent = org.mockito.ArgumentCaptor.forClass(LocationUpdate.class);
        verify(m4).sendLocation(sent.capture());
        assertFalse(sent.getValue().enabled());
        assertTrue(sent.getValue().connected());
        assertFalse(sent.getValue().available());
    }

    @Test
    void stepSizeMustBePositiveFiniteAndAtMost500Meters() {
        for (double step : new double[]{0, -1, 501, Double.NaN, Double.POSITIVE_INFINITY}) {
            assertThrows(IllegalArgumentException.class, () -> new LocationSimulationService(intents, drivers, vehicles, m4,
                    Clock.fixed(NOW, ZoneOffset.UTC), step), "step=" + step);
        }
        assertDoesNotThrow(() -> new LocationSimulationService(intents, drivers, vehicles, m4, Clock.fixed(NOW, ZoneOffset.UTC), 500));
    }

    // ── Contrato M3 2.0.0 · ubicación guardada en la base (sobrevive a un reinicio de M3) ─────

    /** Repositorio en memoria que imita la tabla driver_locations para las pruebas unitarias. */
    static final class InMemoryLocations implements DriverLocationRepository {
        final java.util.Map<UUID, DriverLocation> rows = new java.util.concurrent.ConcurrentHashMap<>();
        public Optional<DriverLocation> find(UUID driverId) { return Optional.ofNullable(rows.get(driverId)); }
        public void save(DriverLocation location) { rows.put(location.driverId(), location); }
    }

    @Test
    void storedLocationSurvivesANewServiceInstance() {
        var repo = new InMemoryLocations();
        var first = new LocationSimulationService(intents, drivers, vehicles, m4, Clock.fixed(NOW, ZoneOffset.UTC), 35, repo);
        first.recordReportedLocation(driverId, -27.45, -58.98);

        var restarted = new LocationSimulationService(intents, drivers, vehicles, m4, Clock.fixed(NOW, ZoneOffset.UTC), 35, repo);
        var location = restarted.currentLocation(driverId);
        assertEquals(-27.45, location.latitude());
        assertEquals(-58.98, location.longitude());
        assertEquals(NOW, location.recordedAt().toInstant());
    }

    @Test
    void reportedLocationIsStoredWithServerTimeAndSentToM4() {
        var repo = new InMemoryLocations();
        var service = new LocationSimulationService(intents, drivers, vehicles, m4, Clock.fixed(NOW, ZoneOffset.UTC), 35, repo);
        when(intents.findByDriverId(driverId)).thenReturn(Optional.of(connectedIntent));

        service.recordReportedLocation(driverId, -27.40, -58.90);

        assertEquals(new DriverLocation(driverId, -27.40, -58.90, NOW), repo.rows.get(driverId));
        var sent = org.mockito.ArgumentCaptor.forClass(LocationUpdate.class);
        verify(m4).sendLocation(sent.capture());
        assertEquals(-27.40, sent.getValue().latitude());
    }

    @Test
    void m4FailureWhenReportingLocationDoesNotThrowAndTheLocationIsKept() {
        var repo = new InMemoryLocations();
        var service = new LocationSimulationService(intents, drivers, vehicles, m4, Clock.fixed(NOW, ZoneOffset.UTC), 35, repo);
        doThrow(new IllegalStateException("M4 caído")).when(m4).sendLocation(any());
        assertDoesNotThrow(() -> service.recordReportedLocation(driverId, -27.40, -58.90));
        assertTrue(repo.find(driverId).isPresent());
    }

    @Test
    void unknownLocationStaysNull() {
        var service = new LocationSimulationService(intents, drivers, vehicles, m4, Clock.fixed(NOW, ZoneOffset.UTC), 35, new InMemoryLocations());
        assertNull(service.currentLocation(driverId), "sin datos: null, nunca (0, 0)");
    }

    @Test
    void simulatedStepsAreStoredToo() {
        var repo = new InMemoryLocations();
        var service = new LocationSimulationService(intents, drivers, vehicles, m4, Clock.fixed(NOW, ZoneOffset.UTC), 35, repo);
        when(intents.findConnected()).thenReturn(List.of(connectedIntent));
        service.publishConnectedLocations();
        assertTrue(repo.find(driverId).isPresent());
    }

    @Test
    void connectedWithoutVehiclePublishesWithoutFailing() {
        var withoutCar = AvailabilityIntent.create(driverId, null, true, false, NOW);
        when(intents.findConnected()).thenReturn(List.of(withoutCar));
        simulation.publishConnectedLocations();
        var sent = org.mockito.ArgumentCaptor.forClass(LocationUpdate.class);
        verify(m4).sendLocation(sent.capture());
        assertNull(sent.getValue().vehicleId());
        assertFalse(sent.getValue().enabled());
    }

    private Driver approvedDriver() {
        Driver driver = mock(Driver.class);
        when(driver.getId()).thenReturn(driverId);
        when(driver.getQualificationStatus()).thenReturn(QualificationStatus.APPROVED);
        return driver;
    }

    private Vehicle approvedVehicle() {
        Vehicle vehicle = mock(Vehicle.class);
        when(vehicle.getId()).thenReturn(vehicleId);
        when(vehicle.getVehicleType()).thenReturn("AUTO");
        when(vehicle.getQualificationStatus()).thenReturn("APPROVED");
        return vehicle;
    }

    private static void assertWithinResistencia(GeoPosition position) {
        assertTrue(position.latitude() >= -27.60 && position.latitude() <= -27.32);
        assertTrue(position.longitude() >= -59.12 && position.longitude() <= -58.78);
    }

    private static double distanceMeters(GeoPosition first, GeoPosition second) {
        double north = (first.latitude() - second.latitude()) * 111_000;
        double east = (first.longitude() - second.longitude()) * 111_000
                * Math.cos(Math.toRadians(first.latitude()));
        return Math.hypot(north, east);
    }
}
