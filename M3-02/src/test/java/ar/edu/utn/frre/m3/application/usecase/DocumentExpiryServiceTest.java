package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.port.AuditLogRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.QualificationRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.ReviewDecision;
import ar.edu.utn.frre.m3.domain.ServiceType;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Reglas finas del control de vencimientos. El recorrido completo (OBSERVADA, CONECTADO y aviso a M4) está en
 * {@code M4AvailabilitySyncFlowTest}.
 */
class DocumentExpiryServiceTest {

    static final Instant NOW = Instant.parse("2026-12-01T12:00:00Z");
    static final UUID DRIVER = UUID.randomUUID();

    static Document license(Instant validUntil, boolean approved) {
        var doc = Document.createPendingLicense(DRIVER, "LIC", validUntil.minus(365, ChronoUnit.DAYS), validUntil,
                Set.of(ServiceType.AUTO), null, 1, 1);
        if (approved) doc.review(ReviewDecision.APPROVED, "Verificado", "operator", 1);
        return doc;
    }

    @Test
    void expiredApprovedLicenseWithoutReplacementIsLapsed() {
        var expired = license(NOW.minusSeconds(60), true);

        assertThat(DocumentExpiryService.lapsed(List.of(expired), DocumentType.LICENSE, NOW)).contains(expired);
    }

    @Test
    void approvedRenewalStillValidPreventsTheObservation() {
        var expired = license(NOW.minusSeconds(60), true);
        var renewed = license(NOW.plus(300, ChronoUnit.DAYS), true);

        assertThat(DocumentExpiryService.lapsed(List.of(renewed, expired), DocumentType.LICENSE, NOW)).isEmpty();
    }

    @Test
    void pendingRenewalDoesNotPreventTheObservation() {
        var expired = license(NOW.minusSeconds(60), true);
        var pending = license(NOW.plus(300, ChronoUnit.DAYS), false);

        assertThat(DocumentExpiryService.lapsed(List.of(pending, expired), DocumentType.LICENSE, NOW)).contains(expired);
    }

    @Test
    void neverApprovedDocumentsHaveNothingToLapse() {
        assertThat(DocumentExpiryService.lapsed(List.of(license(NOW.minusSeconds(60), false)), DocumentType.LICENSE, NOW)).isEmpty();
        assertThat(DocumentExpiryService.lapsed(List.of(), DocumentType.LICENSE, NOW)).isEmpty();
    }

    @Test
    void theLatestExpiredRevisionIsTheCause() {
        var older = license(NOW.minus(400, ChronoUnit.DAYS), true);
        var newer = license(NOW.minusSeconds(60), true);

        assertThat(DocumentExpiryService.lapsed(List.of(older, newer), DocumentType.LICENSE, NOW)).contains(newer);
    }

    /** La web guarda "vence el 10/05" como el 11/05 a las 00:00 de Argentina (exclusivo): el motivo dice 10/05. */
    @Test
    void reasonShowsTheLastValidDayInArgentina() {
        var doc = license(Instant.parse("2026-05-11T03:00:00Z"), true);

        assertThat(DocumentExpiryService.reason(List.of(doc)))
                .isEqualTo("Control automático: licencia vencida el 10/05/2026. Cargá la nueva para que la vuelvan a revisar.");
    }

    @Test
    void reasonListsEveryLapsedVehicleDocument() {
        UUID vehicle = UUID.randomUUID();
        var insurance = Document.createPendingRevision(DRIVER, vehicle, DocumentType.INSURANCE, "SEG", "Aseguradora",
                Instant.parse("2025-05-01T03:00:00Z"), Instant.parse("2026-05-11T03:00:00Z"), null, 1);
        var registration = Document.createPendingRevision(DRIVER, vehicle, DocumentType.VEHICLE_REGISTRATION, "CED", "Registro",
                Instant.parse("2025-06-01T03:00:00Z"), Instant.parse("2026-06-02T03:00:00Z"), null, 1);

        assertThat(DocumentExpiryService.reason(List.of(insurance, registration)))
                .contains("seguro vencido el 10/05/2026 y cédula vencida el 01/06/2026");
    }

    /** Si falla una habilitación, las demás se procesan igual y la fallida se reintenta en la próxima pasada. */
    @Test
    @SuppressWarnings("unchecked")
    void oneFailureDoesNotStopTheOthers() {
        var documents = mock(DocumentRepository.class);
        var transactions = mock(UnitOfWork.class);
        when(documents.findApprovedDriversWithLapsedLicense(NOW)).thenReturn(List.of(UUID.randomUUID(), UUID.randomUUID()));
        when(documents.findApprovedVehiclesWithLapsedDocuments(NOW)).thenReturn(List.of());
        when(transactions.executeInTransaction(any(Supplier.class))).thenThrow(new IllegalStateException("base caída")).thenReturn(true);
        var service = new DocumentExpiryService(mock(DriverRepository.class), mock(VehicleRepository.class), documents,
                mock(QualificationRepository.class), mock(AuditLogRepository.class), transactions,
                mock(DispatchabilityMonitorService.class), Clock.fixed(NOW, ZoneOffset.UTC));

        assertThat(service.observeLapsed()).isEqualTo(new DocumentExpiryService.Result(1, 1));
    }
}
