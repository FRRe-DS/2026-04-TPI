package ar.edu.utn.frre.m3.adapter.persistence;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;

/**
 * Tandas de ids para las consultas {@code driver_id IN (...)} de {@code GET /conductores}: PostgreSQL acepta como mucho
 * 32767 parámetros por sentencia. Hasta 1000 conductores es una sola consulta por tabla.
 */
final class IdBatches {

    static final int SIZE = 1000;

    private IdBatches() {}

    /** Sin ids devuelve una lista vacía (un {@code IN ()} vacío es SQL inválido); los repetidos van una sola vez. */
    static List<List<UUID>> of(Collection<UUID> ids) {
        List<UUID> unique = List.copyOf(new LinkedHashSet<>(ids));
        List<List<UUID>> batches = new ArrayList<>();
        for (int from = 0; from < unique.size(); from += SIZE) {
            batches.add(unique.subList(from, Math.min(from + SIZE, unique.size())));
        }
        return batches;
    }
}
