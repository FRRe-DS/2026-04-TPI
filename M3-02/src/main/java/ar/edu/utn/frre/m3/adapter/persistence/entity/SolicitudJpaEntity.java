package ar.edu.utn.frre.m3.adapter.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.Instant;
import java.util.UUID;

/** Esquema de {@code driver_offers} (V8): ofertas de M5 a los conductores. El acceso es por JDBC. */
@Entity
@Table(name = "driver_offers", uniqueConstraints = {
        @UniqueConstraint(columnNames = "id_solicitud_m5"),
        @UniqueConstraint(columnNames = {"driver_id", "id_viaje"})})
public class SolicitudJpaEntity {
    @Id @Column(name = "id") private UUID id;
    @Column(name = "driver_id", nullable = false) private UUID driverId;
    @Column(name = "id_solicitud_m5", nullable = false) private UUID idSolicitudM5;
    @Column(name = "id_viaje") private UUID idViaje;
    @Column(name = "solicitud_id_m5") private UUID solicitudIdM5;
    @Column(name = "tipo_servicio", nullable = false, length = 20) private String tipoServicio;
    @Column(name = "tipo_vehiculo", length = 20) private String tipoVehiculo;
    @Column(name = "origen_lat", nullable = false) private double origenLat;
    @Column(name = "origen_lon", nullable = false) private double origenLon;
    @Column(name = "origen_dir", length = 300) private String origenDir;
    @Column(name = "destino_lat", nullable = false) private double destinoLat;
    @Column(name = "destino_lon", nullable = false) private double destinoLon;
    @Column(name = "destino_dir", length = 300) private String destinoDir;
    @Column(name = "estado", nullable = false, length = 20) private String estado;
    @Column(name = "vence_en", nullable = false) private Instant venceEn;
    @Column(name = "respuesta", length = 20) private String respuesta;
    @Column(name = "hora_rta") private Instant horaRta;
    @Column(name = "created_at", nullable = false) private Instant createdAt;
    @Column(name = "version", nullable = false) private long version;

    protected SolicitudJpaEntity() {}
}
