package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.IdempotencyRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.IdempotencyRecord;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.DocumentNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.IdempotencyConflictException;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/** Registra una licencia nueva sin borrar las revisiones anteriores. */
public class RegisterDriverLicenseService implements RegisterDriverLicenseUseCase {
    private final DriverRepository drivers;
    /*“Necesito alguna forma de guardar un documento.” */
    private final DocumentRepository documents;
    private final UnitOfWork unitOfWork;
    private final IdempotencyRepository idempotency;

    public RegisterDriverLicenseService(DriverRepository drivers, DocumentRepository documents,
                                        UnitOfWork unitOfWork) {
        this(drivers, documents, unitOfWork, null);
    }

    public RegisterDriverLicenseService(DriverRepository drivers, DocumentRepository documents,
                                        UnitOfWork unitOfWork, IdempotencyRepository idempotency) {
        this.drivers = Objects.requireNonNull(drivers);
        this.documents = Objects.requireNonNull(documents);
        this.unitOfWork = Objects.requireNonNull(unitOfWork);
        this.idempotency = idempotency;
    }

    @Override
    public Document register(RegisterDriverLicenseCommand command) {
        /* recibe el comando que acabamos de crear
        RegisterDriverLicenseCommand
        ├── driverId
        ├── documentNumber
        ├── issuedAt
        ├── validUntil
        ├── serviceTypes
        └── expectedVersion */
        Objects.requireNonNull(command);
        /*“Todo lo que haga dentro tiene que ocurrir como una sola operación.” */
        return unitOfWork.executeInTransaction(() -> {
            // La transacción bloquea al conductor para que dos renovaciones no usen la misma revisión.
            Driver driver = drivers.findByIdWithPessimisticLock(command.driverId())
                    .orElseThrow(() -> new DriverNotFoundException(command.driverId()));
            String path = "/api/v1/drivers/" + driver.getId() + "/documents";

            // En REST, un reintento idéntico devuelve la licencia ya guardada, incluso con la versión anterior.
            if (command.idempotencyKey() != null) {
                IdempotencyRecord existing = idempotency.findByKeyAndMethodAndPath(
                        command.idempotencyKey(), "POST", path).orElse(null);
                if (existing != null) {
                    if (!existing.getRequestHash().equals(command.requestHash())) {
                        throw new IdempotencyConflictException(
                                "Idempotency-Key was reused with different license data");
                    }
                    UUID documentId = UUID.fromString(existing.getResponseBody());
                    return documents.findById(documentId)
                            .orElseThrow(() -> new DocumentNotFoundException(documentId));
                }
            }
            // Una solicitud nueva solo continúa si el conductor conserva la versión esperada.
            driver.validateVersion(command.expectedVersion());

            // Si no hay licencia actual, buscamos el máximo del historial para no repetir una revisión.
            Document previous = documents.findCurrentLicenseByDriverId(driver.getId()).orElse(null);
            /* si nunca tuvo licencia. */
            int revision = previous == null
                    ? documents.findLicensesByDriverId(driver.getId()).stream()
                            .mapToInt(Document::getRevision).max().orElse(0) + 1
                    : previous.getRevision() + 1;
                    /* next aca es Document recién creado en memoria, antes de persistirlo. */
                    /*Aca creo el objeto del dominio licencia  y abajo lo persisto  */

            Document next = Document.createPendingLicense(driver.getId(), command.documentNumber(),
                    command.issuedAt(), command.validUntil(), command.serviceTypes(),
                    command.storageReference(), revision, driver.getVersion() + 1);
            /* “Cuando se renueva la licencia no eliminamos la anterior; 
            la marcamos como no actual y conservamos la trazabilidad histórica.”*/
            if (previous != null) {
                // La revisión anterior sigue en el historial, pero deja de ser la actual.
                previous.markAsNonCurrent();
                documents.save(previous);
            }
            // La nueva licencia requiere revisión; una suspensión no se levanta por presentar documentos.
            driver.returnToPendingReview("Nueva licencia presentada, pendiente de revisión administrativa");
            driver.incrementVersion();
            drivers.save(driver);
            /*Guardar licencia nueva */
            /*1. ¿Cómo llegamos a DocumentRepository? */
            /*“Necesito alguna forma de guardar un documento.” */
            /*documents.save(next) guarda la licencia, y created simplemente 
            recibe el Document que ese método devuelve después de guardarlo */
            /* create es el mismo objeto Document una vez persistido en memoria */
            Document created = documents.save(next);
            // Guardamos la referencia para reconocer futuros reintentos de la API.
            if (command.idempotencyKey() != null) {
                idempotency.save(new IdempotencyRecord(UUID.randomUUID(), command.idempotencyKey(),
                        driver.getId().toString(), "POST", path, command.requestHash(),
                        201, created.getId().toString(), Instant.now()));
            }
            /*Retorna el documento creado que representa la licencia recién creada. */
            return created;
        });
    }

    @Override
    public List<Document> history(UUID driverId) {
        driver(driverId);
        return documents.findLicensesByDriverId(driverId);
    }

    @Override
    public Driver driver(UUID driverId) {
        return drivers.findById(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
    }
}
