package ar.edu.utn.frre.m3.adapter.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** Esquema de {@code processed_events} (V10): eventos de M6 ya procesados. El acceso es por JDBC. */
@Entity
@Table(name = "processed_events")
public class ProcessedEventJpaEntity {
    @Id @Column(name = "event_id") private UUID eventId;
    @Column(name = "event_type", nullable = false, length = 40) private String eventType;
    @Column(name = "processed_at", nullable = false) private Instant processedAt;

    protected ProcessedEventJpaEntity() {}
}
