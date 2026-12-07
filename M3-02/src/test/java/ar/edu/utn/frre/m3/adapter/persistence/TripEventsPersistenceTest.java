package ar.edu.utn.frre.m3.adapter.persistence;

import ar.edu.utn.frre.m3.application.viaje.ProcessedEventRepository;
import ar.edu.utn.frre.m3.application.viaje.TripLink;
import ar.edu.utn.frre.m3.application.viaje.TripLinkRepository;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import static org.junit.jupiter.api.Assertions.*;

/**
 * T8 · Tablas de los eventos de M6 (V10): {@code processed_events} (cada evento se procesa una sola vez) y
 * {@code trip_links} (qué solicitud de M5 corresponde a qué viaje de M6 y a qué conductor).
 */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
class TripEventsPersistenceTest {

    @Autowired ProcessedEventRepository processed;
    @Autowired TripLinkRepository links;
    @Autowired JdbcTemplate jdbc;

    final Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);

    @Test @DisplayName("Un eventId se marca como procesado una sola vez")
    void markProcessedOnlyOnce() {
        UUID eventId = UUID.randomUUID();
        assertTrue(processed.markProcessed(eventId, "TripCompleted", now));
        assertFalse(processed.markProcessed(eventId, "TripCompleted", now));
    }

    @Test @DisplayName("Una solicitud queda vinculada a su primer viaje: un segundo vínculo no lo pisa")
    void linkKeepsTheFirstTripOfARequest() {
        UUID request = UUID.randomUUID(), trip1 = UUID.randomUUID(), trip2 = UUID.randomUUID(), ana = UUID.randomUUID();
        assertTrue(links.link(new TripLink(request, trip1, ana, now)));
        assertFalse(links.link(new TripLink(request, trip2, ana, now)));
        assertEquals(trip1, links.findByRequestId(request).orElseThrow().tripId());
    }

    @Test @DisplayName("El vínculo se encuentra por el viaje de M6, con la solicitud y el conductor")
    void linkIsFoundByTrip() {
        UUID request = UUID.randomUUID(), trip = UUID.randomUUID(), ana = UUID.randomUUID();
        links.link(new TripLink(request, trip, ana, now));
        TripLink found = links.findByTripId(trip).orElseThrow();
        assertEquals(request, found.requestId());
        assertEquals(ana, found.driverId());
        assertTrue(links.findByTripId(UUID.randomUUID()).isEmpty());
    }

    @Test @DisplayName("Un evento repetido no rompe la transacción (en PostgreSQL un error de clave duplicada la abortaría)")
    void duplicateDoesNotBreakTheTransaction() {
        UUID eventId = UUID.randomUUID();
        processed.markProcessed(eventId, "TripCreated", now);
        processed.markProcessed(eventId, "TripCreated", now);
        UUID request = UUID.randomUUID();
        links.link(new TripLink(request, UUID.randomUUID(), UUID.randomUUID(), now));
        links.link(new TripLink(request, UUID.randomUUID(), UUID.randomUUID(), now));
        assertEquals(1, jdbc.queryForObject("select count(*) from processed_events where event_id=?", Integer.class, eventId));
    }
}
