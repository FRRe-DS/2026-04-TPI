package ar.edu.utn.frre.m3.application.port;

import ar.edu.utn.frre.m3.domain.Vehicle;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Puerto de salida para consultas y validaciones de vehículos.
 */
public interface VehicleRepository {

    Vehicle save(Vehicle vehicle);

    Optional<Vehicle> findById(UUID vehicleId);

    List<Vehicle> findByDriverId(UUID driverId);

    /**
     * Vehículos de varios conductores, los más nuevos primero (como {@link #findByDriverId}). {@code GET /conductores}
     * la usa para no consultar conductor por conductor; el adaptador de base la resuelve con una sola consulta.
     */
    default List<Vehicle> findByDriverIds(Collection<UUID> driverIds) {
        return driverIds.stream().flatMap(id -> findByDriverId(id).stream()).toList();
    }

    Optional<Vehicle> findByIdAndDriverId(UUID vehicleId, UUID driverId);

    boolean existsByIdAndDriverId(UUID vehicleId, UUID driverId);

    default boolean existsByPlateIgnoreCase(String plate) {
        return false;
    }
}