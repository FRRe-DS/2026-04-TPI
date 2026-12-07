package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.OutboxRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.Vehicle;
import java.time.Clock;
import java.util.Objects;
import java.util.UUID;

/**
 * Control periódico de aptitud (hallazgo A1). Si un conductor DISPONIBLE deja de ser apto (por ejemplo un operador
 * suspendió a Ana o a su auto), pasa a CONECTADO y M4 recibe {@code available=false}. Es lo mismo que pide el contrato
 * M3 2.0.0 cuando el vehículo activo deja de estar aprobado. No toca {@code QualificationService}.
 */
public class DispatchabilityMonitorService {

    private final DriverRepository drivers;
    private final VehicleRepository vehicles;
    private final AvailabilityIntentRepository intents;
    private final OutboxRepository outbox;
    private final UnitOfWork transactions;
    private final Clock clock;

    public DispatchabilityMonitorService(DriverRepository drivers, VehicleRepository vehicles, AvailabilityIntentRepository intents,
            OutboxRepository outbox, UnitOfWork transactions, Clock clock) {
        this.drivers = Objects.requireNonNull(drivers);
        this.vehicles = Objects.requireNonNull(vehicles);
        this.intents = Objects.requireNonNull(intents);
        this.outbox = Objects.requireNonNull(outbox);
        this.transactions = Objects.requireNonNull(transactions);
        this.clock = Objects.requireNonNull(clock);
    }

    /** @return cuántos conductores pasaron de DISPONIBLE a CONECTADO en esta pasada */
    public int downgradeUndispatchable() {
        int changed = 0;
        for (AvailabilityIntent candidate : intents.findConnected()) {
            if (!candidate.isConnected() || !candidate.isAvailable() || candidate.isOccupied()) continue;
            if (dispatchable(candidate)) continue;
            if (downgradeIfUndispatchable(candidate.getDriverId())) changed++;
        }
        return changed;
    }

    private boolean dispatchable(AvailabilityIntent intent) {
        Driver driver = drivers.findById(intent.getDriverId()).orElse(null);
        Vehicle vehicle = intent.getVehicleId() == null ? null : vehicles.findById(intent.getVehicleId()).orElse(null);
        return DispatchQualification.isDispatchable(driver, vehicle);
    }

    /**
     * Si el conductor está DISPONIBLE (y no OCUPADO) pero ya no es apto, lo pasa a CONECTADO y encola el aviso a M4.
     * Lo usa también el control de vencimientos, en su misma transacción. Devuelve si hubo cambio.
     */
    public boolean downgradeIfUndispatchable(UUID driverId) {
        return transactions.executeInTransaction(() -> {
            Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElse(null);
            AvailabilityIntent intent = intents.findByDriverId(driverId).orElse(null);
            // Se relee con el conductor bloqueado: puede haber cambiado desde la primera lectura.
            if (driver == null || intent == null || !intent.isAvailable() || intent.isOccupied() || dispatchable(intent)) return false;
            intent.update(intent.getVehicleId(), true, false, clock.instant());
            AvailabilityIntent saved = intents.save(intent);
            driver.incrementVersion();
            drivers.save(driver);
            outbox.enqueue(saved, "dispatchability-" + UUID.randomUUID());
            return true;
        });
    }
}
