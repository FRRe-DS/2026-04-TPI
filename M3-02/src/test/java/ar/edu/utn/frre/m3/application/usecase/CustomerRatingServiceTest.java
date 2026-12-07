package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.DriverAccessDeniedException;
import ar.edu.utn.frre.m3.application.port.*;
import ar.edu.utn.frre.m3.application.port.out.CurrentPrincipalPort;
import ar.edu.utn.frre.m3.domain.*;
import ar.edu.utn.frre.m3.domain.exception.*;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * T9 · RF-3.7: Ana califica al pasajero de un viaje que terminó. M3 sólo guarda la calificación si M6
 * confirma que el viaje está COMPLETED y es de Ana, y un reintento con la misma clave no duplica nada.
 *
 * <p>Antes de T9 sólo había pruebas web del camino feliz; JaCoCo dejaba sin cubrir cada condición con la
 * que M3 desconfía de la respuesta de M6 y las ramas de reintento.
 */
class CustomerRatingServiceTest {

    static final Instant NOW = Instant.parse("2026-11-28T12:00:00Z");
    static final String KEY = "rating-key-000001";
    static final String TRIP = "trip-42";

    DriverRepository drivers; CustomerRatingRepository ratings; TripContextPort trips; CurrentPrincipalPort principal;
    CustomerRatingService service;
    UUID anaId = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        drivers = mock(DriverRepository.class); ratings = mock(CustomerRatingRepository.class);
        trips = mock(TripContextPort.class); principal = mock(CurrentPrincipalPort.class);
        UnitOfWork inline = new UnitOfWork() {
            public <T> T executeInTransaction(Supplier<T> action) { return action.get(); }
            public void executeInTransaction(Runnable action) { action.run(); }
        };
        service = new CustomerRatingService(new DriverAccessService(drivers, principal), drivers, ratings, trips, inline,
                Clock.fixed(NOW, ZoneOffset.UTC));
        var ana = new Driver(anaId, "ana", "Ana", QualificationStatus.APPROVED, 3, NOW.minusSeconds(3600), NOW);
        when(drivers.findById(anaId)).thenReturn(Optional.of(ana));
        when(drivers.findByIdWithPessimisticLock(anaId)).thenReturn(Optional.of(ana));
        actAs("ana", "DRIVER");
        when(ratings.findByKey(any(), any())).thenReturn(Optional.empty());
        when(ratings.findByTrip(any(), any())).thenReturn(Optional.empty());
    }

    void actAs(String subject, String role) {
        when(principal.getSubject()).thenReturn(Optional.of(subject));
        when(principal.hasRole(anyString())).thenAnswer(call -> call.getArgument(0).equals(role));
    }
    void m6Says(TripContext context) {
        when(trips.completedTrip(TRIP, anaId)).thenReturn(context);
    }

    @Test @DisplayName("Viaje completado de Ana: se guarda con el pasajero que informó M6")
    void ratesCompletedTrip() {
        m6Says(new TripContext(TRIP, anaId, "pasajero-7", "COMPLETED"));
        var rating = service.rate(anaId, TRIP, 5, "Muy amable", KEY);
        assertEquals("pasajero-7", rating.clientId());
        assertEquals(5, rating.score());
        assertEquals(NOW, rating.createdAt());
        verify(ratings).save(rating, KEY, TRIP + ":5:Muy amable");
    }

    @Test @DisplayName("Sin comentario: la huella usa texto vacío y se guarda igual")
    void commentIsOptional() {
        m6Says(new TripContext(TRIP, anaId, "pasajero-7", "COMPLETED"));
        service.rate(anaId, TRIP, 4, null, KEY);
        verify(ratings).save(any(), eq(KEY), eq(TRIP + ":4:"));
    }

    @Test @DisplayName("M6 no devuelve contexto: no se califica")
    void missingContextIsRejected() {
        m6Says(null);
        assertThrows(DomainValidationException.class, () -> service.rate(anaId, TRIP, 5, null, KEY));
        verify(ratings, never()).save(any(), any(), any());
    }

    @Test @DisplayName("M6 contesta con otro viaje, otro conductor o un viaje no completado: no se califica")
    void untrustworthyContextIsRejected() {
        for (var context : List.of(
                new TripContext("trip-otro", anaId, "pasajero-7", "COMPLETED"),
                new TripContext(TRIP, UUID.randomUUID(), "pasajero-7", "COMPLETED"),
                new TripContext(TRIP, anaId, "pasajero-7", "IN_PROGRESS"))) {
            m6Says(context);
            assertThrows(DomainValidationException.class, () -> service.rate(anaId, TRIP, 5, null, KEY), context.toString());
        }
        verify(ratings, never()).save(any(), any(), any());
    }

    @Test @DisplayName("M6 no identifica al pasajero (nulo, en blanco o >128): no se califica")
    void contextWithoutValidClientIsRejected() {
        for (String client : new String[]{null, " ", "c".repeat(129)}) {
            m6Says(new TripContext(TRIP, anaId, client, "COMPLETED"));
            assertThrows(DomainValidationException.class, () -> service.rate(anaId, TRIP, 5, null, KEY));
        }
    }

    @ParameterizedTest(name = "puntuación {0}: fuera de 1..5")
    @ValueSource(ints = {0, 6})
    @DisplayName("Puntuación fuera de rango: error antes de consultar a M6")
    void scoreOutOfRangeIsRejected(int score) {
        assertThrows(IllegalArgumentException.class, () -> service.rate(anaId, TRIP, score, null, KEY));
        verifyNoInteractions(trips);
    }

    @Test @DisplayName("Viaje vacío, en blanco o >128, o comentario >500: error antes de consultar a M6")
    void tripAndCommentAreBounded() {
        assertThrows(IllegalArgumentException.class, () -> service.rate(anaId, null, 5, null, KEY));
        assertThrows(IllegalArgumentException.class, () -> service.rate(anaId, " ", 5, null, KEY));
        assertThrows(IllegalArgumentException.class, () -> service.rate(anaId, "t".repeat(129), 5, null, KEY));
        assertThrows(IllegalArgumentException.class, () -> service.rate(anaId, TRIP, 5, "x".repeat(501), KEY));
        verifyNoInteractions(trips);
    }

    @Test @DisplayName("Idempotency-Key ausente, corta o larga: error")
    void idempotencyKeyIsBounded() {
        for (String key : new String[]{null, "corta", "k".repeat(129)}) {
            assertThrows(IllegalArgumentException.class, () -> service.rate(anaId, TRIP, 5, null, key));
        }
    }

    @Test @DisplayName("Reintento con la misma clave y los mismos datos: devuelve la primera sin volver a llamar a M6")
    void sameKeySameDataReplaysWithoutCallingM6() {
        var first = new CustomerRating(UUID.randomUUID(), anaId, TRIP, "pasajero-7", 5, "Muy amable", NOW.minusSeconds(9));
        when(ratings.findByKey(anaId, KEY)).thenReturn(Optional.of(new SavedCustomerRating(first, TRIP + ":5:Muy amable")));
        assertSame(first, service.rate(anaId, TRIP, 5, "Muy amable", KEY));
        verifyNoInteractions(trips);
    }

    @Test @DisplayName("Misma clave con otra puntuación: conflicto")
    void sameKeyDifferentScoreConflicts() {
        var first = new CustomerRating(UUID.randomUUID(), anaId, TRIP, "pasajero-7", 5, null, NOW.minusSeconds(9));
        when(ratings.findByKey(anaId, KEY)).thenReturn(Optional.of(new SavedCustomerRating(first, TRIP + ":5:")));
        assertThrows(IdempotencyConflictException.class, () -> service.rate(anaId, TRIP, 1, null, KEY));
    }

    @Test @DisplayName("Dos pedidos simultáneos con la misma clave: el segundo, ya dentro del lock, repite el primero")
    void concurrentRetryInsideTheLockReplays() {
        m6Says(new TripContext(TRIP, anaId, "pasajero-7", "COMPLETED"));
        var winner = new CustomerRating(UUID.randomUUID(), anaId, TRIP, "pasajero-7", 5, null, NOW);
        when(ratings.findByKey(anaId, KEY)).thenReturn(Optional.empty(),
                Optional.of(new SavedCustomerRating(winner, TRIP + ":5:")));
        assertSame(winner, service.rate(anaId, TRIP, 5, null, KEY));
        verify(ratings, never()).save(any(), any(), any());
    }

    @Test @DisplayName("Ya calificó ese viaje con otra clave: conflicto, una sola calificación por viaje")
    void secondRatingOfTheSameTripConflicts() {
        m6Says(new TripContext(TRIP, anaId, "pasajero-7", "COMPLETED"));
        when(ratings.findByTrip(anaId, TRIP)).thenReturn(Optional.of(
                new CustomerRating(UUID.randomUUID(), anaId, TRIP, "pasajero-7", 3, null, NOW.minusSeconds(60))));
        assertThrows(IdempotencyConflictException.class, () -> service.rate(anaId, TRIP, 5, null, KEY));
    }

    @Test @DisplayName("Un operador no califica pasajeros en nombre de Ana")
    void operatorCannotRateOnBehalfOfTheDriver() {
        actAs("operadora-laura", "OPERATOR");
        assertThrows(DriverAccessDeniedException.class, () -> service.rate(anaId, TRIP, 5, null, KEY));
        verifyNoInteractions(trips);
    }

    @Test @DisplayName("Historial: paginación fuera de rango se rechaza; válida se delega")
    void historyValidatesPagination() {
        assertThrows(IllegalArgumentException.class, () -> service.history(anaId, -1, 10));
        assertThrows(IllegalArgumentException.class, () -> service.history(anaId, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> service.history(anaId, 0, 101));
        when(ratings.history(anaId, 0, 100)).thenReturn(List.of());
        assertEquals(List.of(), service.history(anaId, 0, 100));
    }
}
