package ar.edu.utn.frre.m3.adapter.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** Esquema de {@code trip_links} (V10): solicitud de M5 → viaje de M6 → conductor. El acceso es por JDBC. */
@Entity
@Table(name = "trip_links")
public class TripLinkJpaEntity {
    @Id @Column(name = "request_id") private UUID requestId;
    @Column(name = "trip_id", nullable = false, unique = true) private UUID tripId;
    @Column(name = "driver_id", nullable = false) private UUID driverId;
    @Column(name = "created_at", nullable = false) private Instant createdAt;

    protected TripLinkJpaEntity() {}
}
