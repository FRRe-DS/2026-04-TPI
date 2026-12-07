package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.TransicionInvalidaException;
import ar.edu.utn.frre.m3.application.port.AuditLogRepository;
import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.OutboxRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import java.util.function.BooleanSupplier;

/**
 * Estado {@code OCUPADO} del contrato M3 2.0.0, guardado en la intención de disponibilidad.
 *
 * <p>Cuando M5 confirma la aceptación de una solicitud, Ana queda ocupada y M4 recibe {@code available=false} por la
 * cola de salida (M5 1.5.3: "el paso del conductor de libre a ocupado lo gestionan M3 y M4 entre ellos").
 * La ocupación se quita cuando Ana pide un estado con {@code PATCH /conductores/{id}/estado}.
 */
public class DriverOccupancyService {

    /** Resultado de {@link #finishTrip}. */
    public enum FinishTripResult { RELEASED, NOT_OCCUPIED, NOT_CURRENT_TRIP }

    private final DriverRepository drivers;
    private final AvailabilityIntentRepository intents;
    private final OutboxRepository outbox;
    private final AuditLogRepository audit;
    private final UnitOfWork transactions;
    private final Clock clock;

    public DriverOccupancyService(DriverRepository drivers, AvailabilityIntentRepository intents, OutboxRepository outbox,
            AuditLogRepository audit, UnitOfWork transactions, Clock clock) {
        this.drivers = Objects.requireNonNull(drivers);
        this.intents = Objects.requireNonNull(intents);
        this.outbox = Objects.requireNonNull(outbox);
        this.audit = Objects.requireNonNull(audit);
        this.transactions = Objects.requireNonNull(transactions);
        this.clock = Objects.requireNonNull(clock);
    }

    /** Pasa a OCUPADO y encola el aviso a M4. Si ya estaba ocupado, no hace nada. */
    public void occupy(UUID driverId, String correlationId) {
        occupyIfFree(driverId, correlationId);
    }

    /**
     * Igual que {@link #occupy}, pero informa si esta llamada fue la que lo ocupó ({@code false} si ya estaba OCUPADO).
     * Se decide con el conductor bloqueado, así dos aceptaciones simultáneas no lo ocupan dos veces.
     */
    public boolean occupyIfFree(UUID driverId, String correlationId) {
        return transactions.executeInTransaction(() -> {
            var driver = drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            AvailabilityIntent intent = intents.findByDriverId(driverId)
                    .orElseThrow(() -> new TransicionInvalidaException("El conductor no está conectado."));
            if (!intent.occupy(clock.instant())) return false;
            AvailabilityIntent saved = intents.save(intent);
            driver.incrementVersion();
            drivers.save(driver);
            audit.append("AvailabilityIntent", saved.getId(), "OCCUPY", "m3", correlationId,
                    "occupied=true, desiredVersion=" + saved.getDesiredVersion());
            outbox.enqueue(saved, correlationId);
            return true;
        });
    }

    /**
     * T8 · M6 avisó por RabbitMQ que el viaje terminó o se canceló. Si el conductor está OCUPADO y el evento es de su
     * viaje actual ({@code isCurrentTrip}, que se evalúa con el conductor bloqueado), le quita la ocupación y lo deja
     * CONECTADO sin pedido de DISPONIBLE: vuelve a DISPONIBLE con "Quedar disponible" (decisión de Juli, 1/12).
     * M4 recibe {@code connected=true, available=false} por la bandeja de salida.
     */
    public FinishTripResult finishTrip(UUID driverId, BooleanSupplier isCurrentTrip, String correlationId) {
        return transactions.executeInTransaction(() -> {
            var driver = drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            AvailabilityIntent intent = intents.findByDriverId(driverId).orElse(null);
            if (intent == null || !intent.isOccupied()) return FinishTripResult.NOT_OCCUPIED;
            if (!isCurrentTrip.getAsBoolean()) return FinishTripResult.NOT_CURRENT_TRIP;
            Instant now = clock.instant();
            intent.release(now);
            intent.update(intent.getVehicleId(), true, false, now);
            AvailabilityIntent saved = intents.save(intent);
            driver.incrementVersion();
            drivers.save(driver);
            audit.append("AvailabilityIntent", saved.getId(), "TRIP_FINISHED", "m6-events", correlationId,
                    "occupied=false, connected=true, available=false, desiredVersion=" + saved.getDesiredVersion());
            outbox.enqueue(saved, correlationId);
            return FinishTripResult.RELEASED;
        });
    }

    /**
     * Quita la ocupación sin encolar: lo usa quien ya está dentro de una transacción y encola él mismo
     * (por ejemplo, el {@code PATCH /estado}). Devuelve si hubo cambio.
     */
    public boolean releaseOnRequest(AvailabilityIntent intent) {
        return intent.release(clock.instant());
    }
}
