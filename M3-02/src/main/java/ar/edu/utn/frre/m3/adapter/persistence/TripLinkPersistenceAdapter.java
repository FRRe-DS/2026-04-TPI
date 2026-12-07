package ar.edu.utn.frre.m3.adapter.persistence;

import ar.edu.utn.frre.m3.application.viaje.TripLink;
import ar.edu.utn.frre.m3.application.viaje.TripLinkRepository;
import java.sql.Timestamp;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

/** {@code trip_links} (V10). Inserta sólo si la solicitud no tenía vínculo, sin provocar un error de clave duplicada. */
@Repository
public class TripLinkPersistenceAdapter implements TripLinkRepository {

    private static final String SELECT = "select request_id, trip_id, driver_id, created_at from trip_links ";
    private static final RowMapper<TripLink> ROW = (r, n) -> new TripLink(r.getObject(1, UUID.class), r.getObject(2, UUID.class),
            r.getObject(3, UUID.class), r.getTimestamp(4).toInstant());

    private final JdbcTemplate jdbc;

    public TripLinkPersistenceAdapter(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public boolean link(TripLink l) {
        return jdbc.update("insert into trip_links(request_id, trip_id, driver_id, created_at) select ?, ?, ?, ? "
                + "where not exists (select 1 from trip_links where request_id = ? or trip_id = ?)",
                l.requestId(), l.tripId(), l.driverId(), Timestamp.from(l.createdAt()), l.requestId(), l.tripId()) == 1;
    }

    @Override
    public Optional<TripLink> findByTripId(UUID tripId) {
        return jdbc.query(SELECT + "where trip_id = ?", ROW, tripId).stream().findFirst();
    }

    @Override
    public Optional<TripLink> findByRequestId(UUID requestId) {
        return jdbc.query(SELECT + "where request_id = ?", ROW, requestId).stream().findFirst();
    }
}
