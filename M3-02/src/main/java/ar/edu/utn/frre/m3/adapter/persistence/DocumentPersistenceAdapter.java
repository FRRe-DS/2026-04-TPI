package ar.edu.utn.frre.m3.adapter.persistence;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DocumentJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.mapper.DocumentMapper;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDocumentRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentStatus;
import ar.edu.utn.frre.m3.domain.DocumentType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Repository;

/** Conecta el puerto de documentos con el repositorio de base de datos. */
@Repository
public class DocumentPersistenceAdapter implements DocumentRepository {

    private final SpringDataDocumentRepository repository;
    private final DocumentMapper mapper;

    public DocumentPersistenceAdapter(SpringDataDocumentRepository repository, DocumentMapper mapper) {
        this.repository = repository;
        this.mapper = mapper;
    }

    /*es un objeto DocumentJpaEntity preparado para que JPA/Hibernate lo persista.” */
    @Override
    public Document save(Document document) {
        /* DocumentJpaEntity es una entidad JPA que mapea el objeto Java 
        con la tabla documents de PostgreSQL; Hibernate realiza la traducción entre Java y SQL.”
             */
        DocumentJpaEntity entity = mapper.toJpaEntity(document);
        // Envía el cambio a la base antes del siguiente guardado, sin cerrar la transacción.
        // Así la licencia anterior deja de ser actual antes de insertar la nueva.
        return mapper.toDomain(repository.saveAndFlush(entity));
    }

    @Override
    public Optional<Document> findById(UUID id) {
        return repository.findById(id).map(mapper::toDomain);
    }

    @Override
    public Optional<Document> findCurrentByVehicleIdAndType(UUID vehicleId, DocumentType documentType) {
        return repository.findByVehicleIdAndDocumentTypeAndCurrentTrue(vehicleId, documentType)
                .map(mapper::toDomain);
    }

    @Override
    public List<Document> findByVehicleIdOrderByRevisionDesc(UUID vehicleId) {
        return repository.findByVehicleIdOrderByRevisionDesc(vehicleId).stream()
                .map(mapper::toDomain)
                .toList();
    }

    @Override
    public Optional<Document> findCurrentLicenseByDriverId(UUID driverId) {
        return repository.findByDriverIdAndDocumentTypeAndVehicleIdIsNullAndCurrentTrue(driverId, DocumentType.LICENSE)
                .map(mapper::toDomain);
    }

    @Override
    public List<Document> findCurrentLicensesByDriverIds(Collection<UUID> driverIds) {
        return IdBatches.of(driverIds).stream()
                .flatMap(batch -> repository.findCurrentDriverDocuments(batch, DocumentType.LICENSE).stream())
                .map(mapper::toDomain)
                .toList();
    }

    @Override
    public List<Document> findLicensesByDriverId(UUID driverId) {
        return repository.findByDriverIdAndDocumentTypeAndVehicleIdIsNullOrderByRevisionDesc(driverId, DocumentType.LICENSE)
                .stream().map(mapper::toDomain).toList();
    }

    @Override
    public List<UUID> findApprovedDriversWithLapsedLicense(Instant now) {
        return repository.findApprovedDriversWithLapsed(DocumentType.LICENSE, DocumentStatus.APPROVED, now);
    }

    @Override
    public List<UUID> findApprovedVehiclesWithLapsedDocuments(Instant now) {
        return repository.findApprovedVehiclesWithLapsed(List.of(DocumentType.INSURANCE, DocumentType.VEHICLE_REGISTRATION),
                DocumentStatus.APPROVED, now);
    }
}
