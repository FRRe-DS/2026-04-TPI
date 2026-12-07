package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.IdempotencyRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.IdempotencyRecord;
import ar.edu.utn.frre.m3.domain.IntentStatus;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotQualifiedException;
import ar.edu.utn.frre.m3.domain.exception.IdempotencyConflictException;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * HU-10 · Puerta original para pedir disponibilidad: la pantalla "Disponibilidad" ({@code /ui/availability}) y
 * {@code PUT /api/v1/drivers/{driverId}/availability-intent} (202).
 *
 * <p>Conserva lo propio de esta puerta: la {@code Idempotency-Key}, la respuesta guardada para repetirla, el 422 si el
 * vehículo no es del conductor y el 400 si pide disponible sin estar conectado. El cambio de estado lo decide
 * {@link UpdateDriverStateService}, el mismo que usa el botón "Quedar disponible" y el {@code PATCH /estado}
 * (contrato M3 2.0.0, hallazgo E4):
 * <ul>
 *   <li>{@code connected=false} → DESCONECTADO; {@code connected=true, available=false} → CONECTADO (se aceptan siempre).</li>
 *   <li>{@code connected=true, available=true} → DISPONIBLE: exige habilitación y vehículo aprobados
 *       y documentación vigente; si estaba OCUPADO, lo libera.</li>
 * </ul>
 * Ese servicio sube la versión del conductor, audita y encola el aviso a M4 sólo si algo cambió.
 *
 * <p>Sin dependencias de Spring, JPA ni HTTP; se arma en {@code ApplicationUseCaseConfig}.
 */
public class RequestAvailabilityService implements RequestAvailabilityUseCase {

    private final DriverRepository drivers;
    private final AvailabilityIntentRepository intents;
    private final VehicleRepository vehicles;
    private final IdempotencyRepository idempotency;
    private final UnitOfWork transactions;
    private final UpdateDriverStateService state;

    public RequestAvailabilityService(DriverRepository drivers, AvailabilityIntentRepository intents, VehicleRepository vehicles,
            IdempotencyRepository idempotency, UnitOfWork transactions, UpdateDriverStateService state) {
        this.drivers = Objects.requireNonNull(drivers);
        this.intents = Objects.requireNonNull(intents);
        this.vehicles = Objects.requireNonNull(vehicles);
        this.idempotency = Objects.requireNonNull(idempotency);
        this.transactions = Objects.requireNonNull(transactions);
        this.state = Objects.requireNonNull(state);
    }

    @Override
    public RequestAvailabilityResult execute(RequestAvailabilityCommand cmd) {
        Objects.requireNonNull(cmd, "command cannot be null");
        if (cmd.idempotencyKey() == null || cmd.idempotencyKey().length() < 16 || cmd.idempotencyKey().length() > 128)
            throw new IllegalArgumentException("Idempotency-Key debe tener entre 16 y 128 caracteres.");
        if (!cmd.connected() && cmd.available())
            throw new IllegalArgumentException("No se puede estar disponible sin estar conectado.");
        // Todo en una transacción con el conductor bloqueado: el cambio y la respuesta guardada van juntos.
        return transactions.executeInTransaction(() -> {
            drivers.findByIdWithPessimisticLock(cmd.driverId()).orElseThrow(() -> new DriverNotFoundException(cmd.driverId()));
            Optional<RequestAvailabilityResult> replay = replay(cmd);
            if (replay.isPresent()) return replay.get();
            if (!vehicles.existsByIdAndDriverId(cmd.vehicleId(), cmd.driverId()))
                throw new DriverNotQualifiedException(cmd.driverId(), "El vehículo no pertenece al conductor.");

            state.change(new UpdateDriverStateCommand(cmd.driverId(), estado(cmd), true, cmd.vehicleId(),
                    null, null, cmd.principal(), cmd.correlationId()));

            AvailabilityIntent intent = intents.findByDriverId(cmd.driverId()).orElseThrow(() -> new DriverNotFoundException(cmd.driverId()));
            idempotency.save(new IdempotencyRecord(cmd.principal(), "PUT", path(cmd), cmd.idempotencyKey(), cmd.requestHash(), 202,
                    intent.getId() + "|" + intent.getVehicleId() + "|" + intent.isConnected() + "|" + intent.isAvailable() + "|"
                            + intent.getStatus() + "|" + intent.getDesiredVersion() + "|" + intent.getUpdatedAt()));
            return toResult(intent, false);
        });
    }

    static String estado(RequestAvailabilityCommand cmd) {
        if (!cmd.connected()) return "DESCONECTADO";
        return cmd.available() ? "DISPONIBLE" : "CONECTADO";
    }

    /** Misma clave y mismo pedido: devuelve la respuesta original. Misma clave con otro pedido: 409. */
    private Optional<RequestAvailabilityResult> replay(RequestAvailabilityCommand cmd) {
        Optional<IdempotencyRecord> existing = idempotency.findByKey(cmd.principal(), "PUT", path(cmd), cmd.idempotencyKey());
        if (existing.isEmpty()) return Optional.empty();
        IdempotencyRecord record = existing.get();
        if (!record.requestHash().equals(cmd.requestHash()) || !record.getPrincipal().equals(cmd.principal()))
            throw new IdempotencyConflictException(cmd.idempotencyKey());
        if (!record.getResponseBody().isBlank()) {
            String[] data = record.getResponseBody().split("\\|", -1);
            return Optional.of(new RequestAvailabilityResult(UUID.fromString(data[0]), cmd.driverId(), UUID.fromString(data[1]),
                    Boolean.parseBoolean(data[2]), Boolean.parseBoolean(data[3]), IntentStatus.valueOf(data[4]),
                    Long.parseLong(data[5]), Instant.parse(data[6]), true));
        }
        // Registros anteriores a que se guardara la respuesta.
        return Optional.of(intents.findByDriverId(cmd.driverId()).map(intent -> toResult(intent, true))
                .orElseThrow(() -> new DriverNotFoundException(cmd.driverId())));
    }

    private static String path(RequestAvailabilityCommand cmd) {
        return "/api/v1/drivers/" + cmd.driverId() + "/availability-intent";
    }

    private static RequestAvailabilityResult toResult(AvailabilityIntent intent, boolean fromCache) {
        return new RequestAvailabilityResult(intent.getId(), intent.getDriverId(), intent.getVehicleId(), intent.isConnected(),
                intent.isAvailable(), intent.getStatus(), intent.getDesiredVersion(), intent.getUpdatedAt(), fromCache);
    }
}
