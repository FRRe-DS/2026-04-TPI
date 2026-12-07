package ar.edu.utn.frre.m3.support;

import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.domain.*;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Datos completos para las pruebas que necesitan un conductor DISPONIBLE. */
public final class ApprovedDocuments {
    private ApprovedDocuments() {}

    public static void save(DocumentRepository documents, UUID driver, UUID vehicle) {
        Instant now = Instant.now();
        if (documents.findCurrentLicenseByDriverId(driver).isEmpty()) {
            var license = Document.createPendingLicense(driver, "LIC-TEST", now.minusSeconds(60),
                    now.plusSeconds(86400), Set.of(ServiceType.AUTO), null, 1, 1);
            license.review(ReviewDecision.APPROVED, "Verificado", "operator", 1);
            documents.save(license);
        }
        for (var type : List.of(DocumentType.INSURANCE, DocumentType.VEHICLE_REGISTRATION)) {
            if (documents.findCurrentByVehicleIdAndType(vehicle, type).isPresent()) continue;
            var doc = Document.createPendingRevision(driver, vehicle, type, "DOC-TEST", "Test",
                    now.minusSeconds(60), now.plusSeconds(86400), null, 1);
            doc.review(ReviewDecision.APPROVED, "Verificado", "operator", 1);
            documents.save(doc);
        }
    }
}
