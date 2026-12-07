package ar.edu.utn.frre.m3.adapter.persistence;

import ar.edu.utn.frre.m3.application.solicitud.EstadoSolicitud;
import ar.edu.utn.frre.m3.application.solicitud.PuntoViaje;
import ar.edu.utn.frre.m3.application.solicitud.Solicitud;
import ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Ofertas de M5 en {@code driver_offers}. {@code updateIfVersion} aplica un cambio sólo si nadie la modificó antes. */
@Repository
public class SolicitudPersistenceAdapter implements SolicitudRepository {

    private static final String COLUMNS = "id,driver_id,id_solicitud_m5,id_viaje,solicitud_id_m5,tipo_servicio,tipo_vehiculo,origen_lat,origen_lon,origen_dir,"
            + "destino_lat,destino_lon,destino_dir,estado,vence_en,respuesta,hora_rta,created_at,version";
    private final JdbcTemplate jdbc;

    public SolicitudPersistenceAdapter(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private static Solicitud read(ResultSet r, int n) throws SQLException {
        Timestamp horaRta = r.getTimestamp("hora_rta");
        String tipoVehiculo = r.getString("tipo_vehiculo");
        return new Solicitud(r.getObject("id", UUID.class), r.getObject("driver_id", UUID.class), r.getObject("id_solicitud_m5", UUID.class),
                r.getObject("id_viaje", UUID.class), r.getObject("solicitud_id_m5", UUID.class), r.getString("tipo_servicio"),
                new PuntoViaje(r.getDouble("origen_lat"), r.getDouble("origen_lon"), r.getString("origen_dir")),
                new PuntoViaje(r.getDouble("destino_lat"), r.getDouble("destino_lon"), r.getString("destino_dir")),
                EstadoSolicitud.valueOf(r.getString("estado")), r.getTimestamp("vence_en").toInstant(), r.getString("respuesta"),
                horaRta == null ? null : horaRta.toInstant(), r.getTimestamp("created_at").toInstant(), r.getLong("version"),
                tipoVehiculo == null || tipoVehiculo.isBlank() ? "AUTO" : tipoVehiculo);
    }

    private Optional<Solicitud> one(String where, Object... args) {
        return jdbc.query("select " + COLUMNS + " from driver_offers where " + where, SolicitudPersistenceAdapter::read, args).stream().findFirst();
    }

    @Override public Optional<Solicitud> findById(UUID id) { return one("id=?", id); }
    @Override public Optional<Solicitud> findByIdSolicitudM5(UUID idSolicitudM5) { return one("id_solicitud_m5=?", idSolicitudM5); }
    @Override public Optional<Solicitud> findByDriverAndViaje(UUID driverId, UUID idViaje) { return one("driver_id=? and id_viaje=?", driverId, idViaje); }

    @Override
    public List<Solicitud> findByDriver(UUID driverId) {
        return jdbc.query("select " + COLUMNS + " from driver_offers where driver_id=? order by created_at, id", SolicitudPersistenceAdapter::read, driverId);
    }

    @Override
    public void insert(Solicitud s) {
        jdbc.update("insert into driver_offers(" + COLUMNS + ") values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                s.id(), s.driverId(), s.idSolicitudM5(), s.idViaje(), s.solicitudIdM5(), s.tipoServicio(),
                s.tipoVehiculo() == null ? "AUTO" : s.tipoVehiculo(),
                s.origen().latitud(), s.origen().longitud(), s.origen().direccion(),
                s.destino().latitud(), s.destino().longitud(), s.destino().direccion(),
                s.estado().name(), Timestamp.from(s.venceEn()), s.respuesta(), s.horaRta() == null ? null : Timestamp.from(s.horaRta()),
                Timestamp.from(s.createdAt()), s.version());
    }

    @Override
    public boolean updateIfVersion(Solicitud s, long expectedVersion) {
        return jdbc.update("update driver_offers set estado=?, respuesta=?, hora_rta=?, id_viaje=?, version=? where id=? and version=?",
                s.estado().name(), s.respuesta(), s.horaRta() == null ? null : Timestamp.from(s.horaRta()), s.idViaje(), s.version(),
                s.id(), expectedVersion) == 1;
    }

    @Override
    public boolean existsAccepted(UUID driverId, UUID idViajeOSolicitud) {
        // T8: también vale el tripId de M6 vinculado (TripCreated) a la solicitud de M5 de la oferta, aunque la oferta
        // todavía no tenga id_viaje (TripCreated pudo llegar antes de que quedara ACEPTADO).
        Integer count = jdbc.queryForObject("select count(*) from driver_offers where driver_id=? and estado='ACEPTADO' "
                + "and (id_viaje=? or solicitud_id_m5=? or exists (select 1 from trip_links l where l.trip_id=? "
                + "and l.driver_id=driver_offers.driver_id and l.request_id=driver_offers.solicitud_id_m5))",
                Integer.class, driverId, idViajeOSolicitud, idViajeOSolicitud, idViajeOSolicitud);
        return count != null && count > 0;
    }
}
