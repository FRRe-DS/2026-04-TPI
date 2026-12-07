package ar.edu.utn.frre.m3.application.viaje;

import java.time.Instant;
import java.util.UUID;

/** Eventos de M6 ya procesados: M6 pide deduplicar por {@code eventId} (RNF-09). */
public interface ProcessedEventRepository {
    /** Marca el evento como procesado. Devuelve {@code false} si ya lo estaba (no hay que procesarlo otra vez). */
    boolean markProcessed(UUID eventId, String eventType, Instant at);
}
