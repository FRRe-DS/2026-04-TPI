package ar.edu.utn.frre.m3.adapter.persistence.repository;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DocumentJpaEntity;
import ar.edu.utn.frre.m3.domain.DocumentType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Spring Data JPA repository for DocumentJpaEntity.
 */
public interface SpringDataDocumentRepository extends JpaRepository<DocumentJpaEntity, UUID> {

    Optional<DocumentJpaEntity> findByVehicleIdAndDocumentTypeAndCurrentTrue(UUID vehicleId, DocumentType documentType);

    List<DocumentJpaEntity> findByVehicleIdOrderByRevisionDesc(UUID vehicleId);

    Optional<DocumentJpaEntity> findByDriverIdAndDocumentTypeAndVehicleIdIsNullAndCurrentTrue(UUID driverId, DocumentType type);

    /** Documento vigente del conductor (sin vehículo) de varios conductores; trae los tipos de servicio en la misma consulta. */
    @Query("select distinct d from DocumentJpaEntity d left join fetch d.serviceTypes "
            + "where d.driverId in :driverIds and d.documentType = :type and d.vehicleId is null and d.current = true")
    List<DocumentJpaEntity> findCurrentDriverDocuments(@Param("driverIds") Collection<UUID> driverIds, @Param("type") DocumentType type);

    List<DocumentJpaEntity> findByDriverIdAndDocumentTypeAndVehicleIdIsNullOrderByRevisionDesc(UUID driverId, DocumentType type);

    /** Ver {@code DocumentRepository#findApprovedDriversWithLapsedLicense}. */
    @Query("select distinct d.driverId from DocumentJpaEntity d, DriverJpaEntity owner where owner.id = d.driverId"
            + " and owner.qualificationStatus = 'APPROVED' and d.vehicleId is null and d.documentType = :type"
            + " and d.status = :approved and d.validUntil <= :now and not exists (select v.id from DocumentJpaEntity v"
            + " where v.driverId = d.driverId and v.vehicleId is null and v.documentType = d.documentType"
            + " and v.status = :approved and v.issuedAt <= :now and v.validUntil > :now)")
    List<UUID> findApprovedDriversWithLapsed(@Param("type") DocumentType type,
            @Param("approved") ar.edu.utn.frre.m3.domain.DocumentStatus approved, @Param("now") java.time.Instant now);

    /** Ver {@code DocumentRepository#findApprovedVehiclesWithLapsedDocuments}. */
    @Query("select distinct d.vehicleId from DocumentJpaEntity d, VehicleJpaEntity owner where owner.id = d.vehicleId"
            + " and owner.qualificationStatus = 'APPROVED' and d.documentType in :types"
            + " and d.status = :approved and d.validUntil <= :now and not exists (select v.id from DocumentJpaEntity v"
            + " where v.vehicleId = d.vehicleId and v.documentType = d.documentType"
            + " and v.status = :approved and v.issuedAt <= :now and v.validUntil > :now)")
    List<UUID> findApprovedVehiclesWithLapsed(@Param("types") Collection<DocumentType> types,
            @Param("approved") ar.edu.utn.frre.m3.domain.DocumentStatus approved, @Param("now") java.time.Instant now);
}
