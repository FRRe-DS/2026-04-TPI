package ar.edu.utn.frre.m3.adapter.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.time.Instant;
import java.util.UUID;

/** Esquema de {@code driver_ratings} (V9): calificaciones al conductor que registra M6. El acceso es por JDBC. */
@Entity
@Table(name = "driver_ratings", uniqueConstraints = @UniqueConstraint(columnNames = {"driver_id", "id_viaje"}))
public class DriverRatingJpaEntity {
    @Id @Column(name = "id") private UUID id;
    @Column(name = "driver_id", nullable = false) private UUID driverId;
    @Column(name = "id_viaje", nullable = false) private UUID idViaje;
    @Column(name = "puntaje", nullable = false) private int puntaje;
    @Column(name = "fecha", nullable = false) private Instant fecha;

    protected DriverRatingJpaEntity() {}
}
