package ar.edu.utn.frre.m3.adapter.persistence;

import ar.edu.utn.frre.m3.application.viaje.ProcessedEventRepository;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * {@code processed_events} (V10). Inserta sólo si no existe, sin provocar un error de clave duplicada: en PostgreSQL
 * ese error abortaría la transacción en la que M3 aplica el evento.
 */
@Repository
public class ProcessedEventPersistenceAdapter implements ProcessedEventRepository {

    private final JdbcTemplate jdbc;

    public ProcessedEventPersistenceAdapter(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public boolean markProcessed(UUID eventId, String eventType, Instant at) {
        return jdbc.update("insert into processed_events(event_id, event_type, processed_at) select ?, ?, ? "
                + "where not exists (select 1 from processed_events where event_id = ?)",
                eventId, eventType, Timestamp.from(at), eventId) == 1;
    }
}
