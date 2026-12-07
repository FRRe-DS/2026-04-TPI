package ar.edu.utn.frre.m3.application.port;

import ar.edu.utn.frre.m3.application.location.DriverLocation;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Puerto de salida: última ubicación de cada conductor (una fila por conductor; guardar reemplaza la anterior). */
public interface DriverLocationRepository {

    Optional<DriverLocation> find(UUID driverId);

    /**
     * Ubicación guardada de varios conductores (los que no tienen no aparecen). {@code GET /conductores} la usa para no
     * consultar conductor por conductor; el adaptador de base la resuelve con una sola consulta.
     */
    default List<DriverLocation> findByDriverIds(Collection<UUID> driverIds) {
        return driverIds.stream().map(this::find).flatMap(Optional::stream).toList();
    }

    void save(DriverLocation location);

}
