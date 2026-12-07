package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.IdempotencyRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.IdempotencyRecord;
import ar.edu.utn.frre.m3.domain.IntentStatus;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotQualifiedException;
import ar.edu.utn.frre.m3.domain.exception.IdempotencyConflictException;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Pruebas de {@link RequestAvailabilityService} (HU-10, puerta original).
 *
 * <p>Esta puerta conserva su idempotencia y sus errores propios, y le pasa el cambio de estado a
 * {@link UpdateDriverStateService} (la misma lógica que "Quedar disponible", hallazgo E4). Que esa lógica libere
 * OCUPADO, acepte CONECTADO siempre y no mire documentos se prueba de punta a punta en
 * {@code M4AvailabilitySyncFlowTest}.
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("RequestAvailabilityService — puerta original de HU-10")
class RequestAvailabilityServiceTest {

    @Mock DriverRepository drivers;
    @Mock AvailabilityIntentRepository intents;
    @Mock VehicleRepository vehicles;
    @Mock IdempotencyRepository idempotency;
    @Mock UnitOfWork transactions;
    @Mock UpdateDriverStateService state;

    private static final Instant NOW = Instant.parse("2026-12-01T12:00:00Z");
    private static final UUID DRIVER_ID = UUID.randomUUID();
    private static final UUID VEHICLE_ID = UUID.randomUUID();
    private static final String PRINCIPAL = "driver:" + DRIVER_ID;
    private static final String IDEM_KEY = "test-idem-key-001";
    private static final String REQUEST_HASH = "aabbcc112233";
    private static final String CORRELATION_ID = "corr-001";
    private static final String PATH = "/api/v1/drivers/" + DRIVER_ID + "/availability-intent";

    private RequestAvailabilityService service;

    @BeforeEach
    void setUp() {
        service = new RequestAvailabilityService(drivers, intents, vehicles, idempotency, transactions, state);
    }

    private static RequestAvailabilityCommand command(boolean connected, boolean available) {
        return new RequestAvailabilityCommand(DRIVER_ID, VEHICLE_ID, connected, available, IDEM_KEY, REQUEST_HASH, PRINCIPAL, CORRELATION_ID);
    }

    @SuppressWarnings("unchecked")
    private void transactionRunsInline() {
        when(transactions.executeInTransaction(any(Supplier.class))).thenAnswer(inv -> ((Supplier<?>) inv.getArgument(0)).get());
    }

    private void driverExists() {
        when(drivers.findByIdWithPessimisticLock(DRIVER_ID)).thenReturn(Optional.of(mock(Driver.class)));
    }

    @Nested
    @DisplayName("Validaciones previas")
    class Validations {

        @Test
        @DisplayName("400 si la Idempotency-Key es demasiado corta")
        void shortIdempotencyKey() {
            var cmd = new RequestAvailabilityCommand(DRIVER_ID, VEHICLE_ID, true, true, "corta", REQUEST_HASH, PRINCIPAL, CORRELATION_ID);

            assertThatThrownBy(() -> service.execute(cmd)).isInstanceOf(IllegalArgumentException.class);
            verifyNoInteractions(transactions, state);
        }

        @Test
        @DisplayName("400 si pide disponible sin estar conectado")
        void availableWithoutConnected() {
            assertThatThrownBy(() -> service.execute(command(false, true)))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("conectado");
            verifyNoInteractions(transactions, state);
        }

        @Test
        @DisplayName("404 si el conductor no existe")
        void driverNotFound() {
            transactionRunsInline();
            when(drivers.findByIdWithPessimisticLock(DRIVER_ID)).thenReturn(Optional.empty());

            assertThatThrownBy(() -> service.execute(command(true, true))).isInstanceOf(DriverNotFoundException.class);
            verifyNoInteractions(state);
        }

        @Test
        @DisplayName("422 si el vehículo no es del conductor, sin cambiar el estado")
        void vehicleNotOwned() {
            transactionRunsInline();
            driverExists();
            when(idempotency.findByKey(PRINCIPAL, "PUT", PATH, IDEM_KEY)).thenReturn(Optional.empty());
            when(vehicles.existsByIdAndDriverId(VEHICLE_ID, DRIVER_ID)).thenReturn(false);

            assertThatThrownBy(() -> service.execute(command(true, true)))
                    .isInstanceOf(DriverNotQualifiedException.class).hasMessageContaining("no pertenece");
            verifyNoInteractions(state);
            verify(idempotency, never()).save(any());
        }
    }

    @Nested
    @DisplayName("Idempotencia")
    class Idempotency {

        @BeforeEach
        void driverLocked() {
            transactionRunsInline();
            driverExists();
        }

        @Test
        @DisplayName("misma clave y mismo pedido: devuelve la respuesta guardada sin cambiar el estado")
        void replaySameKeyAndHash() {
            UUID intentId = UUID.randomUUID();
            var record = new IdempotencyRecord(PRINCIPAL, "PUT", PATH, IDEM_KEY, REQUEST_HASH, 202,
                    intentId + "|" + VEHICLE_ID + "|true|true|PENDING|3|" + NOW);
            when(idempotency.findByKey(PRINCIPAL, "PUT", PATH, IDEM_KEY)).thenReturn(Optional.of(record));

            RequestAvailabilityResult result = service.execute(command(true, true));

            assertThat(result.fromCache()).isTrue();
            assertThat(result.intentId()).isEqualTo(intentId);
            assertThat(result.desiredVersion()).isEqualTo(3L);
            verifyNoInteractions(state);
            verify(idempotency, never()).save(any());
        }

        @Test
        @DisplayName("registro viejo sin respuesta guardada: devuelve la intención actual")
        void replayLegacyRecordWithoutBody() {
            var record = new IdempotencyRecord(PRINCIPAL, "PUT", PATH, IDEM_KEY, REQUEST_HASH, 202, null);
            when(idempotency.findByKey(PRINCIPAL, "PUT", PATH, IDEM_KEY)).thenReturn(Optional.of(record));
            when(intents.findByDriverId(DRIVER_ID)).thenReturn(Optional.of(AvailabilityIntent.create(DRIVER_ID, VEHICLE_ID, true, true, NOW)));

            RequestAvailabilityResult result = service.execute(command(true, true));

            assertThat(result.fromCache()).isTrue();
            assertThat(result.driverId()).isEqualTo(DRIVER_ID);
            verifyNoInteractions(state);
        }

        @Test
        @DisplayName("misma clave con otro pedido: 409")
        void conflictOnDifferentHash() {
            var record = new IdempotencyRecord(PRINCIPAL, "PUT", PATH, IDEM_KEY, "otro-hash", 202, null);
            when(idempotency.findByKey(PRINCIPAL, "PUT", PATH, IDEM_KEY)).thenReturn(Optional.of(record));

            assertThatThrownBy(() -> service.execute(command(true, true)))
                    .isInstanceOf(IdempotencyConflictException.class).hasMessageContaining(IDEM_KEY);
            verifyNoInteractions(state);
        }
    }

    @Nested
    @DisplayName("Cambio de estado con la lógica de \"Quedar disponible\"")
    class StateChange {

        @BeforeEach
        void newRequestForOwnVehicle() {
            transactionRunsInline();
            driverExists();
            when(idempotency.findByKey(PRINCIPAL, "PUT", PATH, IDEM_KEY)).thenReturn(Optional.empty());
            when(vehicles.existsByIdAndDriverId(VEHICLE_ID, DRIVER_ID)).thenReturn(true);
        }

        @ParameterizedTest(name = "connected={0}, available={1} → {2}")
        @CsvSource({"true,true,DISPONIBLE", "true,false,CONECTADO", "false,false,DESCONECTADO"})
        @DisplayName("traduce connected/available al estado del contrato y guarda la respuesta")
        void translatesFlagsToContractState(boolean connected, boolean available, String estado) {
            var intent = AvailabilityIntent.create(DRIVER_ID, VEHICLE_ID, connected, available, NOW);
            when(intents.findByDriverId(DRIVER_ID)).thenReturn(Optional.of(intent));

            RequestAvailabilityResult result = service.execute(command(connected, available));

            var sent = ArgumentCaptor.forClass(UpdateDriverStateCommand.class);
            verify(state).change(sent.capture());
            assertThat(sent.getValue()).isEqualTo(new UpdateDriverStateCommand(DRIVER_ID, estado, true, VEHICLE_ID,
                    null, null, PRINCIPAL, CORRELATION_ID));
            var saved = ArgumentCaptor.forClass(IdempotencyRecord.class);
            verify(idempotency).save(saved.capture());
            assertThat(saved.getValue().getResponseBody()).startsWith(intent.getId() + "|" + VEHICLE_ID + "|" + connected + "|" + available);
            assertThat(result.fromCache()).isFalse();
            assertThat(result.intentId()).isEqualTo(intent.getId());
            assertThat(result.status()).isEqualTo(IntentStatus.PENDING);
        }

        @Test
        @DisplayName("si la lógica común lo rechaza (422), no guarda la respuesta")
        void rejectionIsNotRemembered() {
            doThrow(new DriverNotQualifiedException(DRIVER_ID, "no habilitado")).when(state).change(any());

            assertThatThrownBy(() -> service.execute(command(true, true))).isInstanceOf(DriverNotQualifiedException.class);
            verify(idempotency, never()).save(any());
        }
    }
}
