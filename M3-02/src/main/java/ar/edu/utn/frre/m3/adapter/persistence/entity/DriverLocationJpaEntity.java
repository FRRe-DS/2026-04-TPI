package ar.edu.utn.frre.m3.adapter.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** Esquema de {@code driver_locations} (V8). El acceso es por {@code DriverLocationPersistenceAdapter} con JDBC. */
@Entity
@Table(name = "driver_locations")
public class DriverLocationJpaEntity {
    @Id
    @Column(name = "driver_id")
    private UUID driverId;
    @Column(name = "latitude", nullable = false)
    private double latitude;
    @Column(name = "longitude", nullable = false)
    private double longitude;
    @Column(name = "recorded_at", nullable = false)
    private Instant recordedAt;

    protected DriverLocationJpaEntity() {}
}
