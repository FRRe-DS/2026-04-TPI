package ar.edu.utn.frre.m3.application.calificacion;

import ar.edu.utn.frre.m3.application.exception.CalificacionDuplicadaException;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * Contrato M3 2.0.0 · {@code POST /conductores/{id}/calificaciones}: M6 registra la calificación que el pasajero le
 * dio a Ana. M3 sólo verifica lo que tiene: una oferta ACEPTADO de Ana para ese viaje, que no esté calificado con otro
 * puntaje y que el puntaje esté entre 1 y 5. Un reenvío idéntico devuelve la calificación existente.
 */
class DriverRatingServiceTest {

    static final Instant NOW = Instant.parse("2026-11-29T18:00:00Z");
    UUID ana = UUID.randomUUID(), viaje = UUID.randomUUID();
    InMemoryRatings ratings; SolicitudRepository offers; DriverRepository drivers; DriverRatingService service;

    static final class InMemoryRatings implements DriverRatingRepository {
        final Map<String, CalificacionConductor> rows = new ConcurrentHashMap<>();
        public Optional<CalificacionConductor> findByDriverAndViaje(UUID d, UUID v) { return Optional.ofNullable(rows.get(d + ":" + v)); }
        public boolean insert(CalificacionConductor c) { return rows.putIfAbsent(c.idConductor() + ":" + c.idViaje(), c) == null; }
        public RatingSummary summary(UUID d) {
            var mine = rows.values().stream().filter(c -> c.idConductor().equals(d)).mapToInt(CalificacionConductor::puntaje).toArray();
            return mine.length == 0 ? new RatingSummary(null, 0) : new RatingSummary(Arrays.stream(mine).average().orElseThrow(), mine.length);
        }
    }

    @BeforeEach
    void setUp() {
        ratings = new InMemoryRatings(); offers = mock(SolicitudRepository.class); drivers = mock(DriverRepository.class);
        service = new DriverRatingService(ratings, offers, drivers, Clock.fixed(NOW, ZoneOffset.UTC));
        when(drivers.findById(ana)).thenReturn(Optional.of(new Driver(ana, "ana", "Ana", QualificationStatus.APPROVED, 1, NOW, NOW)));
        when(offers.existsAccepted(ana, viaje)).thenReturn(true);
    }

    @Test @DisplayName("M6 califica un viaje aceptado por Ana: se guarda con fecha del servidor")
    void m6RatesAnAcceptedTrip() {
        CalificacionConductor c = service.rate(ana, viaje, 5);
        assertEquals(ana, c.idConductor()); assertEquals(viaje, c.idViaje());
        assertEquals(5, c.puntaje()); assertEquals(NOW, c.fecha());
    }

    @Test @DisplayName("Reenvío idéntico: la misma calificación")
    void identicalResendReturnsTheSameRating() {
        assertEquals(service.rate(ana, viaje, 4).id(), service.rate(ana, viaje, 4).id());
        assertEquals(1, ratings.rows.size());
    }

    @Test @DisplayName("Mismo viaje con otro puntaje: CALIFICACION_DUPLICADA")
    void otherScoreForSameTripConflicts() {
        service.rate(ana, viaje, 5);
        assertThrows(CalificacionDuplicadaException.class, () -> service.rate(ana, viaje, 2));
    }

    @Test @DisplayName("Puntaje 0 o 6: 422 DATOS_INVALIDOS")
    void scoreOutOfRangeIsInvalid() {
        assertThrows(DomainValidationException.class, () -> service.rate(ana, viaje, 0));
        assertThrows(DomainValidationException.class, () -> service.rate(ana, viaje, 6));
        assertTrue(ratings.rows.isEmpty());
    }

    @Test @DisplayName("Contrato 3.0.1 · Viaje sin oferta previa igual se califica si el conductor existe")
    void anyTripForExistingDriverIsRatedWithoutCheckingOffer() {
        CalificacionConductor rated = service.rate(ana, UUID.randomUUID(), 5);
        assertEquals(ana, rated.idConductor());
        assertEquals(5, rated.puntaje());
    }

    @Test @DisplayName("Conductor inexistente: 404 de conductor")
    void unknownDriverIsNotFound() {
        assertThrows(DriverNotFoundException.class, () -> service.rate(UUID.randomUUID(), viaje, 5));
    }

    @Test @DisplayName("Dos reenvíos simultáneos: si el insert pierde la carrera, se relee y se aplica la misma regla")
    void lostInsertRaceRereadsTheWinner() {
        var winner = new CalificacionConductor(UUID.randomUUID(), viaje, ana, 3, NOW.minusSeconds(1));
        DriverRatingRepository racing = mock(DriverRatingRepository.class);
        when(racing.findByDriverAndViaje(ana, viaje)).thenReturn(Optional.empty(), Optional.of(winner));
        when(racing.insert(any())).thenReturn(false);
        var svc = new DriverRatingService(racing, offers, drivers, Clock.fixed(NOW, ZoneOffset.UTC));
        assertEquals(winner.id(), svc.rate(ana, viaje, 3).id());
        assertThrows(CalificacionDuplicadaException.class, () -> {
            when(racing.findByDriverAndViaje(ana, viaje)).thenReturn(Optional.empty(), Optional.of(winner));
            svc.rate(ana, viaje, 5);
        });
    }

    @Test @DisplayName("Promedio: 5 y 4 dan 4.5 con 2 calificaciones; sin calificaciones, null y 0")
    void summaryAveragesScores() {
        assertEquals(new RatingSummary(null, 0), service.summary(ana));
        UUID otro = UUID.randomUUID(); when(offers.existsAccepted(ana, otro)).thenReturn(true);
        service.rate(ana, viaje, 5); service.rate(ana, otro, 4);
        assertEquals(new RatingSummary(4.5, 2), service.summary(ana));
    }
}
