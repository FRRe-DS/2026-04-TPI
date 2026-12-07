package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.port.*;
import ar.edu.utn.frre.m3.domain.*;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Hallazgo A1: si suspenden a Ana o a su auto mientras está DISPONIBLE, M4 tiene que enterarse. Como pide el contrato
 * para un vehículo activo que deja de estar aprobado, Ana pasa a CONECTADO y se le avisa a M4 (available=false).
 */
class DispatchabilityMonitorServiceTest {

    static final Instant NOW = Instant.parse("2026-11-29T15:00:00Z");
    UUID anaId = UUID.randomUUID(), carId = UUID.randomUUID();
    DriverRepository drivers; VehicleRepository vehicles; AvailabilityIntentRepository intents; OutboxRepository outbox;
    DispatchabilityMonitorService monitor; Driver ana;

    @BeforeEach
    void setUp() {
        drivers = mock(DriverRepository.class); vehicles = mock(VehicleRepository.class);
        intents = mock(AvailabilityIntentRepository.class); outbox = mock(OutboxRepository.class);
        UnitOfWork inline = new UnitOfWork() {
            public <T> T executeInTransaction(Supplier<T> action) { return action.get(); }
            public void executeInTransaction(Runnable action) { action.run(); }
        };
        monitor = new DispatchabilityMonitorService(drivers, vehicles, intents, outbox, inline, Clock.fixed(NOW, ZoneOffset.UTC));
        ana = new Driver(anaId, "ana", "Ana", QualificationStatus.APPROVED, 4, NOW, NOW);
        when(drivers.findById(anaId)).thenReturn(Optional.of(ana));
        when(drivers.findByIdWithPessimisticLock(anaId)).thenReturn(Optional.of(ana));
        when(intents.save(any())).thenAnswer(c -> c.getArgument(0));
    }

    void car(String status) {
        when(vehicles.findById(carId)).thenReturn(Optional.of(new Vehicle(carId, anaId, "AUTO", Set.of("AUTO"), "AR", "AA123BB",
                "Fiat", "Cronos", 2023, status, 1L, NOW, null, null, Set.of("STANDARD"))));
    }
    AvailabilityIntent intent(boolean available) {
        var i = new AvailabilityIntent(UUID.randomUUID(), anaId, carId, true, available, IntentStatus.APPLIED, 2, 2L, NOW, NOW, NOW);
        when(intents.findConnected()).thenReturn(List.of(i));
        when(intents.findByDriverId(anaId)).thenReturn(Optional.of(i));
        return i;
    }

    @Test @DisplayName("Suspendieron el auto con Ana DISPONIBLE: pasa a CONECTADO y M4 recibe available=false")
    void suspendedVehicleWhileAvailableGoesToConnectedAndM4IsTold() {
        car("SUSPENDED"); intent(true);
        assertEquals(1, monitor.downgradeUndispatchable());
        verify(outbox).enqueue(argThat(i -> i.isConnected() && !i.isAvailable() && i.getDesiredVersion() == 3), anyString());
        assertEquals(5, ana.getVersion());
    }

    @Test @DisplayName("Ana apta, en pausa u ocupada: no se toca")
    void dispatchableBusyOrPausedDriversAreNotTouched() {
        car("APPROVED"); intent(true);
        assertEquals(0, monitor.downgradeUndispatchable());
        car("SUSPENDED"); intent(false);
        assertEquals(0, monitor.downgradeUndispatchable());
        var busy = intent(true); busy.occupy(NOW);
        assertEquals(0, monitor.downgradeUndispatchable());
        verifyNoInteractions(outbox);
    }
}
