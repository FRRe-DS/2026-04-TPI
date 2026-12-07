package ar.edu.utn.frre.m3.adapter.persistence;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import ar.edu.utn.frre.m3.application.location.DriverLocation;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import static org.junit.jupiter.api.Assertions.*;

/** Contrato M3 2.0.0: GET /conductores devuelve "la ubicación persistida". Una fila por conductor, la última gana. */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
class DriverLocationPersistenceAdapterTest {

    @Autowired DriverLocationPersistenceAdapter locations;
    @Autowired JdbcTemplate jdbc;
    @Autowired SpringDataDriverRepository drivers;

    @Test
    void saveTwiceKeepsOneRowWithTheLatestPoint() {
        // El conductor tiene que existir: en PostgreSQL driver_locations tiene clave foránea a drivers (V8).
        UUID ana = UUID.randomUUID();
        drivers.saveAndFlush(new DriverJpaEntity(ana, "ana-" + ana, "Ana", "APPROVED", 1L, Instant.now(), Instant.now()));
        Instant first = Instant.parse("2026-11-29T15:00:00Z"), second = first.plus(5, ChronoUnit.SECONDS);
        locations.save(new DriverLocation(ana, -27.45, -58.98, first));
        locations.save(new DriverLocation(ana, -27.46, -58.97, second));

        assertEquals(1, jdbc.queryForObject("select count(*) from driver_locations where driver_id=?", Integer.class, ana));
        assertEquals(new DriverLocation(ana, -27.46, -58.97, second), locations.find(ana).orElseThrow());
    }

    @Test
    void unknownDriverHasNoLocation() {
        assertTrue(locations.find(UUID.randomUUID()).isEmpty());
    }
}
