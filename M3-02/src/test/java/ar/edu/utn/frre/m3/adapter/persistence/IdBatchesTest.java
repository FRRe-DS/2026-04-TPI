package ar.edu.utn.frre.m3.adapter.persistence;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * Las consultas por lote de {@code GET /conductores} usan {@code driver_id IN (...)}. PostgreSQL no acepta más de 32767
 * parámetros por sentencia, así que los ids van en tandas de 1000.
 */
class IdBatchesTest {

    @Test @DisplayName("2500 ids: tres tandas de 1000, 1000 y 500, en el mismo orden")
    void splitsInBatchesOfAThousand() {
        List<UUID> ids = Stream.generate(UUID::randomUUID).limit(2500).toList();
        List<List<UUID>> batches = IdBatches.of(ids);
        assertEquals(List.of(1000, 1000, 500), batches.stream().map(List::size).toList());
        List<UUID> joined = new ArrayList<>();
        batches.forEach(joined::addAll);
        assertEquals(ids, joined);
    }

    @Test @DisplayName("Sin ids no hay tandas (un IN vacío sería SQL inválido); los repetidos van una sola vez")
    void emptyAndRepeatedIds() {
        assertEquals(List.of(), IdBatches.of(List.of()));
        UUID ana = UUID.randomUUID();
        assertEquals(List.of(List.of(ana)), IdBatches.of(List.of(ana, ana)));
    }
}
