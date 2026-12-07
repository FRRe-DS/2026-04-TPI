package ar.edu.utn.frre.m3.application.port;

import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Operaciones sobre documentos que la aplicación necesita, sin depender de la base de datos. */
public interface DocumentRepository {
    /** Guarda una revisión nueva o actualiza una existente. */
    Document save(Document document);
    Optional<Document> findById(UUID id);
    Optional<Document> findCurrentByVehicleIdAndType(UUID vehicleId, DocumentType documentType);
    List<Document> findByVehicleIdOrderByRevisionDesc(UUID vehicleId);
    /** Busca la revisión actual de la licencia del conductor, si existe. */
    Optional<Document> findCurrentLicenseByDriverId(UUID driverId);

    /**
     * Licencia vigente de varios conductores (los que no tienen no aparecen). {@code GET /conductores} la usa para no
     * consultar conductor por conductor; el adaptador de base la resuelve con una sola consulta.
     */
    default List<Document> findCurrentLicensesByDriverIds(Collection<UUID> driverIds) {
        return driverIds.stream().map(this::findCurrentLicenseByDriverId).flatMap(Optional::stream).toList();
    }
    /** Devuelve el historial de licencias, de la revisión más reciente a la más antigua. */
    List<Document> findLicensesByDriverId(UUID driverId);

    /**
     * Conductores APROBADOS que tienen una licencia aprobada vencida y ninguna otra licencia aprobada vigente.
     * Los usa el control de vencimientos; sin documentos aprobados no hay nada que venza.
     */
    List<UUID> findApprovedDriversWithLapsedLicense(Instant now);

    /** Vehículos APROBADOS con seguro o cédula aprobados vencidos y sin otro aprobado vigente del mismo tipo. */
    List<UUID> findApprovedVehiclesWithLapsedDocuments(Instant now);
}
