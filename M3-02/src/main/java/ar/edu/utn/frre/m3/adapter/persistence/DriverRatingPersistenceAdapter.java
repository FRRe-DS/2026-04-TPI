package ar.edu.utn.frre.m3.adapter.persistence;

import ar.edu.utn.frre.m3.application.calificacion.CalificacionConductor;
import ar.edu.utn.frre.m3.application.calificacion.DriverRatingRepository;
import ar.edu.utn.frre.m3.application.calificacion.RatingSummary;
import java.sql.Timestamp;
import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** Calificaciones al conductor en {@code driver_ratings}. El UNIQUE (driver_id, id_viaje) evita calificar dos veces el mismo viaje. */
@Repository
public class DriverRatingPersistenceAdapter implements DriverRatingRepository {

    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate named;

    public DriverRatingPersistenceAdapter(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        this.named = new NamedParameterJdbcTemplate(jdbc);
    }

    @Override
    public Optional<CalificacionConductor> findByDriverAndViaje(UUID driverId, UUID idViaje) {
        return jdbc.query("select id, id_viaje, driver_id, puntaje, fecha from driver_ratings where driver_id=? and id_viaje=?",
                (r, n) -> new CalificacionConductor(r.getObject(1, UUID.class), r.getObject(2, UUID.class), r.getObject(3, UUID.class),
                        r.getInt(4), r.getTimestamp(5).toInstant()), driverId, idViaje).stream().findFirst();
    }

    @Override
    public boolean insert(CalificacionConductor c) {
        try {
            jdbc.update("insert into driver_ratings(id, driver_id, id_viaje, puntaje, fecha) values (?,?,?,?,?)",
                    c.id(), c.idConductor(), c.idViaje(), c.puntaje(), Timestamp.from(c.fecha()));
            return true;
        } catch (DuplicateKeyException alreadyRated) {
            return false;
        }
    }

    @Override
    public RatingSummary summary(UUID driverId) {
        return jdbc.queryForObject("select avg(puntaje * 1.0), count(*) from driver_ratings where driver_id=?",
                (r, n) -> {
                    int count = r.getInt(2);
                    return new RatingSummary(count == 0 ? null : r.getDouble(1), count);
                }, driverId);
    }

    @Override
    public Map<UUID, RatingSummary> summaries(Collection<UUID> driverIds) {
        Map<UUID, RatingSummary> byDriver = new HashMap<>();
        for (var batch : IdBatches.of(driverIds)) {
            named.query("select driver_id, avg(puntaje * 1.0), count(*) from driver_ratings where driver_id in (:ids) group by driver_id",
                    Map.of("ids", batch), r -> {
                        byDriver.put(r.getObject(1, UUID.class), new RatingSummary(r.getDouble(2), r.getInt(3)));
                    });
        }
        driverIds.forEach(id -> byDriver.putIfAbsent(id, new RatingSummary(null, 0)));
        return byDriver;
    }
}
