package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.DriverAccessDeniedException;
import ar.edu.utn.frre.m3.application.port.*;
import ar.edu.utn.frre.m3.application.port.out.CurrentPrincipalPort;
import ar.edu.utn.frre.m3.domain.*;
import ar.edu.utn.frre.m3.domain.exception.*;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * T9 · Reglas de la habilitación administrativa (sección 6.5): qué transiciones puede hacer un operador
 * sobre Ana o su auto, qué documentos exige aprobar y cómo se comporta un reintento con la misma clave.
 *
 * <p>Antes de T9 estas reglas sólo se ejercitaban por la web con el camino feliz (PENDIENTE → APROBADO);
 * JaCoCo marcaba sin cubrir las ramas que rechazan transiciones, documentos vencidos y claves repetidas.
 */
class QualificationServiceTest {

    static final Instant NOW = Instant.parse("2026-11-28T12:00:00Z");
    static final String KEY = "decision-key-0001";
    static final String OPERATOR = "operadora-laura";

    DriverRepository drivers; VehicleRepository vehicles; DocumentRepository documents;
    QualificationRepository history; AuditLogRepository audit; CurrentPrincipalPort principal;
    QualificationService service;
    UUID driverId = UUID.randomUUID(), vehicleId = UUID.randomUUID();
    Driver ana;

    @BeforeEach
    void setUp() {
        drivers = mock(DriverRepository.class); vehicles = mock(VehicleRepository.class);
        documents = mock(DocumentRepository.class); history = mock(QualificationRepository.class);
        audit = mock(AuditLogRepository.class); principal = mock(CurrentPrincipalPort.class);
        UnitOfWork inline = new UnitOfWork() {
            public <T> T executeInTransaction(Supplier<T> action) { return action.get(); }
            public void executeInTransaction(Runnable action) { action.run(); }
        };
        service = new QualificationService(drivers, vehicles, documents, history, audit, inline,
                new DriverAccessService(drivers, principal), Clock.fixed(NOW, ZoneOffset.UTC));
        actAs(OPERATOR, "OPERATOR");
        anaIs(QualificationStatus.PENDING);
        when(history.findByKey(any(), any(), any())).thenReturn(Optional.empty());
    }

    void actAs(String subject, String role) {
        when(principal.getSubject()).thenReturn(Optional.of(subject));
        when(principal.hasRole(anyString())).thenAnswer(call -> call.getArgument(0).equals(role));
    }
    void anaIs(QualificationStatus status) {
        ana = new Driver(driverId, "ana", "Ana", status, 3, NOW.minusSeconds(3600), NOW.minusSeconds(60));
        when(drivers.findById(driverId)).thenReturn(Optional.of(ana));
        when(drivers.findByIdWithPessimisticLock(driverId)).thenReturn(Optional.of(ana));
    }
    void carIs(QualificationStatus status) {
        when(vehicles.findByIdAndDriverId(vehicleId, driverId)).thenReturn(Optional.of(new Vehicle(vehicleId, driverId, "AUTO",
                Set.of("AUTO"), "AR", "AA123BB", "Fiat", "Cronos", 2023, status.name(), 1L, NOW, null, null, Set.of("STANDARD"))));
    }
    static Document approvedLicense(UUID driverId, Instant issued, Instant until) {
        var license = Document.createPendingLicense(driverId, "LIC-1", issued, until, Set.of(ServiceType.AUTO), null, 1, 1);
        license.review(ReviewDecision.APPROVED, "ok", OPERATOR, 1);
        return license;
    }
    void licenseIs(Document license) {
        when(documents.findCurrentLicenseByDriverId(driverId)).thenReturn(Optional.ofNullable(license));
    }
    void carDocument(DocumentType type, boolean valid) {
        var doc = Document.createPendingRevision(driverId, vehicleId, type, "DOC", "Emisor",
                NOW.minusSeconds(86_400), valid ? NOW.plusSeconds(86_400) : NOW, null, 1);
        doc.review(ReviewDecision.APPROVED, "ok", OPERATOR, 1);
        when(documents.findCurrentByVehicleIdAndType(vehicleId, type)).thenReturn(Optional.of(doc));
    }
    QualificationDecision decideDriver(QualificationStatus decision) {
        return service.decide(driverId, null, decision, "Motivo de prueba", 3, KEY);
    }

    // ---- Matriz de transiciones -------------------------------------------------------------------

    @ParameterizedTest(name = "Ana {0} → {1}: permitida")
    @CsvSource({
            "PENDING, OBSERVED", "PENDING, REJECTED", "PENDING, SUSPENDED",
            "APPROVED, OBSERVED", "APPROVED, SUSPENDED",
            "OBSERVED, SUSPENDED", "REJECTED, SUSPENDED",
            "SUSPENDED, OBSERVED", "SUSPENDED, REJECTED"
    })
    @DisplayName("Transiciones que el operador puede hacer sobre Ana sin pedir documentos")
    void allowedDriverTransitions(QualificationStatus from, QualificationStatus to) {
        anaIs(from);
        var result = decideDriver(to);
        assertEquals(from, result.previousStatus());
        assertEquals(to, result.newStatus());
        assertEquals(to, ana.getQualificationStatus());
        assertEquals(4, result.driverVersion(), "cada decisión incrementa la versión de Ana (RNF-08)");
        verify(drivers).save(ana);
        verify(history).save(result, KEY, to.name() + ":Motivo de prueba");
        verify(audit).save(any(AuditLog.class));
    }

    @ParameterizedTest(name = "Ana {0} → {1}: rechazada")
    @CsvSource({
            "APPROVED, REJECTED",
            "OBSERVED, APPROVED", "OBSERVED, REJECTED",
            "REJECTED, APPROVED", "REJECTED, OBSERVED"
    })
    @DisplayName("Observada o rechazada sólo vuelve a moverse si corrige y presenta documentación")
    void forbiddenDriverTransitions(QualificationStatus from, QualificationStatus to) {
        anaIs(from);
        licenseIs(approvedLicense(driverId, NOW.minusSeconds(86_400), NOW.plusSeconds(86_400)));
        var error = assertThrows(DomainValidationException.class, () -> decideDriver(to));
        assertTrue(error.getMessage().contains("corregir"));
        assertEquals(from, ana.getQualificationStatus());
        verify(drivers, never()).save(any());
        verifyNoInteractions(audit);
    }

    @Test @DisplayName("Decidir el estado que ya tiene: error, sin tocar la versión")
    void sameStatusIsRejected() {
        anaIs(QualificationStatus.APPROVED);
        assertThrows(DomainValidationException.class, () -> decideDriver(QualificationStatus.APPROVED));
        assertEquals(3, ana.getVersion());
    }

    @Test @DisplayName("Una suspendida puede volver a aprobarse si su licencia sigue vigente")
    void suspendedDriverCanBeApprovedAgain() {
        anaIs(QualificationStatus.SUSPENDED);
        licenseIs(approvedLicense(driverId, NOW.minusSeconds(86_400), NOW.plusSeconds(86_400)));
        assertEquals(QualificationStatus.APPROVED, decideDriver(QualificationStatus.APPROVED).newStatus());
    }

    // ---- Documentos exigidos para aprobar ---------------------------------------------------------

    @Test @DisplayName("Aprobar a Ana sin licencia cargada: error")
    void approvingWithoutLicenseIsRejected() {
        licenseIs(null);
        var error = assertThrows(DomainValidationException.class, () -> decideDriver(QualificationStatus.APPROVED));
        assertEquals("Se requiere licencia actual, aprobado y vigente.", error.getMessage());
    }

    @Test @DisplayName("Aprobar con la licencia todavía pendiente de revisión: error")
    void approvingWithPendingLicenseIsRejected() {
        licenseIs(Document.createPendingLicense(driverId, "LIC-1", NOW.minusSeconds(86_400), NOW.plusSeconds(86_400),
                Set.of(ServiceType.AUTO), null, 1, 1));
        assertThrows(DomainValidationException.class, () -> decideDriver(QualificationStatus.APPROVED));
    }

    @Test @DisplayName("Aprobar con una licencia reemplazada por otra revisión: error")
    void approvingWithSupersededLicenseIsRejected() {
        var old = approvedLicense(driverId, NOW.minusSeconds(86_400), NOW.plusSeconds(86_400));
        old.markAsNonCurrent();
        licenseIs(old);
        assertThrows(DomainValidationException.class, () -> decideDriver(QualificationStatus.APPROVED));
    }

    @Test @DisplayName("Aprobar con una licencia que recién entra en vigencia mañana: error")
    void approvingWithFutureLicenseIsRejected() {
        licenseIs(approvedLicense(driverId, NOW.plusSeconds(86_400), NOW.plusSeconds(10 * 86_400)));
        assertThrows(DomainValidationException.class, () -> decideDriver(QualificationStatus.APPROVED));
    }

    @Test @DisplayName("Aprobar con la licencia vencida justo ahora: error (el vencimiento es exclusivo)")
    void approvingWithLicenseExpiringNowIsRejected() {
        licenseIs(approvedLicense(driverId, NOW.minusSeconds(86_400), NOW));
        assertThrows(DomainValidationException.class, () -> decideDriver(QualificationStatus.APPROVED));
    }

    @Test @DisplayName("Aprobar el auto exige seguro y cédula vigentes; guarda el auto con la versión nueva de Ana")
    void approvingVehicleNeedsInsuranceAndRegistration() {
        carIs(QualificationStatus.PENDING);
        carDocument(DocumentType.INSURANCE, true);
        carDocument(DocumentType.VEHICLE_REGISTRATION, true);
        var result = service.decide(driverId, vehicleId, QualificationStatus.APPROVED, "Auto en regla", 3, KEY);
        assertEquals(vehicleId, result.vehicleId());
        assertEquals(4, result.driverVersion());
        assertEquals(QualificationStatus.PENDING, ana.getQualificationStatus(), "decidir sobre el auto no cambia a Ana");
        verify(vehicles).save(argThat(v -> "APPROVED".equals(v.getQualificationStatus())));
        verify(history).findByKey(vehicleId, OPERATOR, KEY);
    }

    @Test @DisplayName("Aprobar el auto con la cédula vencida: error, el auto no se guarda")
    void approvingVehicleWithExpiredRegistrationIsRejected() {
        carIs(QualificationStatus.PENDING);
        carDocument(DocumentType.INSURANCE, true);
        carDocument(DocumentType.VEHICLE_REGISTRATION, false);
        var error = assertThrows(DomainValidationException.class,
                () -> service.decide(driverId, vehicleId, QualificationStatus.APPROVED, "Auto en regla", 3, KEY));
        assertTrue(error.getMessage().contains("cédula"));
        verify(vehicles, never()).save(any());
    }

    @Test @DisplayName("Decidir sobre un auto que no es de Ana: 404 de vehículo")
    void foreignVehicleIsNotFound() {
        when(vehicles.findByIdAndDriverId(vehicleId, driverId)).thenReturn(Optional.empty());
        assertThrows(VehicleNotFoundException.class,
                () -> service.decide(driverId, vehicleId, QualificationStatus.SUSPENDED, "Motivo", 3, KEY));
    }

    // ---- Idempotencia y concurrencia --------------------------------------------------------------

    @Test @DisplayName("Reintento con la misma clave y la misma decisión: devuelve la primera, sin repetir efectos")
    void sameKeySameDecisionReplays() {
        var first = new QualificationDecision(UUID.randomUUID(), driverId, null, QualificationStatus.PENDING,
                QualificationStatus.OBSERVED, "Motivo de prueba", OPERATOR, 4, NOW.minusSeconds(5));
        when(history.findByKey(driverId, OPERATOR, KEY))
                .thenReturn(Optional.of(new SavedQualification(first, "OBSERVED:Motivo de prueba")));
        assertSame(first, service.decide(driverId, null, QualificationStatus.OBSERVED, "  Motivo de prueba ", 1, KEY));
        verify(drivers, never()).save(any());
        verify(history, never()).save(any(), any(), any());
    }

    @Test @DisplayName("Misma clave con otra decisión: conflicto de idempotencia")
    void sameKeyDifferentDecisionConflicts() {
        var first = new QualificationDecision(UUID.randomUUID(), driverId, null, QualificationStatus.PENDING,
                QualificationStatus.OBSERVED, "Motivo de prueba", OPERATOR, 4, NOW.minusSeconds(5));
        when(history.findByKey(driverId, OPERATOR, KEY))
                .thenReturn(Optional.of(new SavedQualification(first, "OBSERVED:Motivo de prueba")));
        assertThrows(IdempotencyConflictException.class, () -> decideDriver(QualificationStatus.REJECTED));
    }

    @Test @DisplayName("If-Match con una versión vieja: 412 (VersionMismatch), sin decidir")
    void staleVersionIsRejected() {
        assertThrows(VersionMismatchException.class,
                () -> service.decide(driverId, null, QualificationStatus.OBSERVED, "Motivo", 2, KEY));
        verify(drivers, never()).save(any());
    }

    // ---- Validación de entrada y permisos ---------------------------------------------------------

    @Test @DisplayName("Decisión vacía o PENDIENTE: no es una decisión administrativa")
    void decisionMustBeAdministrative() {
        assertThrows(DomainValidationException.class, () -> decideDriver(null));
        assertThrows(DomainValidationException.class, () -> decideDriver(QualificationStatus.PENDING));
    }

    @Test @DisplayName("Motivo vacío, en blanco o de más de 500 caracteres: error")
    void reasonIsRequiredAndBounded() {
        assertThrows(DomainValidationException.class,
                () -> service.decide(driverId, null, QualificationStatus.OBSERVED, null, 3, KEY));
        assertThrows(DomainValidationException.class,
                () -> service.decide(driverId, null, QualificationStatus.OBSERVED, "   ", 3, KEY));
        assertThrows(DomainValidationException.class,
                () -> service.decide(driverId, null, QualificationStatus.OBSERVED, "x".repeat(501), 3, KEY));
    }

    @Test @DisplayName("Idempotency-Key ausente, corta (<16) o larga (>128): error")
    void idempotencyKeyIsBounded() {
        for (String key : new String[]{null, "corta", "k".repeat(129)}) {
            assertThrows(IllegalArgumentException.class,
                    () -> service.decide(driverId, null, QualificationStatus.OBSERVED, "Motivo", 3, key));
        }
    }

    @Test @DisplayName("Ana no puede habilitarse a sí misma: hace falta rol de operador")
    void driverCannotQualifyHerself() {
        actAs("ana", "DRIVER");
        assertThrows(DriverAccessDeniedException.class, () -> decideDriver(QualificationStatus.OBSERVED));
        verifyNoInteractions(history);
    }

    @Test @DisplayName("Historial: paginación fuera de rango o auto ajeno se rechazan; válida se delega")
    void historyValidatesPaginationAndOwnership() {
        assertThrows(IllegalArgumentException.class, () -> service.history(driverId, null, -1, 10));
        assertThrows(IllegalArgumentException.class, () -> service.history(driverId, null, 0, 0));
        assertThrows(IllegalArgumentException.class, () -> service.history(driverId, null, 0, 101));
        when(vehicles.existsByIdAndDriverId(vehicleId, driverId)).thenReturn(false);
        assertThrows(VehicleNotFoundException.class, () -> service.history(driverId, vehicleId, 0, 10));
        when(history.history(driverId, null, 0, 100)).thenReturn(List.of());
        assertEquals(List.of(), service.history(driverId, null, 0, 100));
    }
}
