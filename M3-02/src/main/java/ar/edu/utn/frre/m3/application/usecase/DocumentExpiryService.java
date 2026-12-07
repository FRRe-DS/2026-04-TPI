package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.port.AuditLogRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.QualificationRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.AuditLog;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentStatus;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.DriverStatus;
import ar.edu.utn.frre.m3.domain.QualificationDecision;
import ar.edu.utn.frre.m3.domain.QualificationInfo;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.Vehicle;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Control de vencimientos (RF-3.3, "propagación automática de vencimientos"; RF-3.5).
 *
 * <p>Aprobar exige documentos vigentes, pero la aprobación es una foto de ese momento. Si después vence un documento
 * aprobado y no queda otro aprobado vigente del mismo tipo, la habilitación pasa a {@code OBSERVADA} con la acción
 * {@code OBSERVAR} del contrato M3 2.0.0, registrada por {@value #ACTOR} con el motivo en el historial:
 * <ul>
 *   <li>licencia → habilitación del conductor;</li>
 *   <li>seguro o cédula → habilitación del vehículo.</li>
 * </ul>
 * En la misma transacción, si el conductor estaba DISPONIBLE, pasa a CONECTADO y se encola el aviso a M4
 * ({@code available=false}). Un viaje en curso (OCUPADO) no se corta. Para volver, el conductor carga el documento
 * nuevo (la habilitación vuelve a PENDIENTE) y un operador la aprueba.
 *
 * <p>Una renovación aprobada antes del vencimiento evita la observación. Sin documentos aprobados no hay nada que
 * venza, así que esos conductores no se tocan.
 */
public class DocumentExpiryService {

    static final String ACTOR = "sistema";
    private static final ZoneId ARGENTINA = ZoneId.of("America/Argentina/Buenos_Aires");
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("dd/MM/yyyy");
    private static final List<DocumentType> VEHICLE_TYPES = List.of(DocumentType.INSURANCE, DocumentType.VEHICLE_REGISTRATION);

    private final DriverRepository drivers;
    private final VehicleRepository vehicles;
    private final DocumentRepository documents;
    private final QualificationRepository history;
    private final AuditLogRepository audit;
    private final UnitOfWork transactions;
    private final DispatchabilityMonitorService dispatchability;
    private final Clock clock;

    public DocumentExpiryService(DriverRepository drivers, VehicleRepository vehicles, DocumentRepository documents,
            QualificationRepository history, AuditLogRepository audit, UnitOfWork transactions,
            DispatchabilityMonitorService dispatchability, Clock clock) {
        this.drivers = Objects.requireNonNull(drivers);
        this.vehicles = Objects.requireNonNull(vehicles);
        this.documents = Objects.requireNonNull(documents);
        this.history = Objects.requireNonNull(history);
        this.audit = Objects.requireNonNull(audit);
        this.transactions = Objects.requireNonNull(transactions);
        this.dispatchability = Objects.requireNonNull(dispatchability);
        this.clock = Objects.requireNonNull(clock);
    }

    /** Resultado de una pasada: cuántas habilitaciones pasaron a OBSERVADA y cuántas fallaron (se reintentan en la próxima). */
    public record Result(int observed, int failed) {}

    public Result observeLapsed() {
        Instant now = clock.instant();
        int observed = 0, failed = 0;
        for (UUID driverId : documents.findApprovedDriversWithLapsedLicense(now)) {
            try { if (observeDriver(driverId)) observed++; } catch (RuntimeException ex) { failed++; }
        }
        for (UUID vehicleId : documents.findApprovedVehiclesWithLapsedDocuments(now)) {
            try { if (observeVehicle(vehicleId)) observed++; } catch (RuntimeException ex) { failed++; }
        }
        return new Result(observed, failed);
    }

    private boolean observeDriver(UUID driverId) {
        return transactions.executeInTransaction(() -> {
            Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElse(null);
            // Se revisa de nuevo con el conductor bloqueado: un operador pudo aprobar una renovación mientras tanto.
            if (driver == null || driver.getQualificationStatus() != QualificationStatus.APPROVED) return false;
            Instant now = clock.instant();
            Optional<Document> lapsed = lapsed(documents.findLicensesByDriverId(driverId), DocumentType.LICENSE, now);
            if (lapsed.isEmpty()) return false;
            String reason = reason(List.of(lapsed.get()));
            driver.updateQualification(new QualificationInfo(DriverStatus.OBSERVED, reason), now);
            drivers.save(driver);
            record(driver, null, lapsed.get(), reason, now);
            dispatchability.downgradeIfUndispatchable(driverId);
            return true;
        });
    }

    private boolean observeVehicle(UUID vehicleId) {
        UUID driverId = vehicles.findById(vehicleId).map(Vehicle::getDriverId).orElse(null);
        if (driverId == null) return false;
        return transactions.executeInTransaction(() -> {
            Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElse(null);
            Vehicle vehicle = vehicles.findByIdAndDriverId(vehicleId, driverId).orElse(null);
            if (driver == null || vehicle == null || !QualificationStatus.APPROVED.name().equals(vehicle.getQualificationStatus())) return false;
            Instant now = clock.instant();
            List<Document> revisions = documents.findByVehicleIdOrderByRevisionDesc(vehicleId);
            List<Document> lapsed = new ArrayList<>();
            for (DocumentType type : VEHICLE_TYPES) lapsed(revisions, type, now).ifPresent(lapsed::add);
            if (lapsed.isEmpty()) return false;
            String reason = reason(lapsed);
            driver.incrementVersion();
            vehicles.save(vehicle.withQualification(QualificationStatus.OBSERVED, driver.getVersion()));
            drivers.save(driver);
            record(driver, vehicleId, lapsed.get(0), reason, now);
            dispatchability.downgradeIfUndispatchable(driverId);
            return true;
        });
    }

    /** Historial y auditoría, igual que una decisión del operador pero con actor {@value #ACTOR}. */
    private void record(Driver driver, UUID vehicleId, Document cause, String reason, Instant now) {
        String key = "vencimiento-" + cause.getId() + "-" + now.getEpochSecond();
        history.save(new QualificationDecision(UUID.randomUUID(), driver.getId(), vehicleId, QualificationStatus.APPROVED,
                QualificationStatus.OBSERVED, reason, ACTOR, driver.getVersion(), now), key, QualificationStatus.OBSERVED.name() + ":" + reason);
        audit.save(new AuditLog(UUID.randomUUID(), vehicleId == null ? "DRIVER" : "VEHICLE", vehicleId == null ? driver.getId() : vehicleId,
                driver.getId(), "QUALIFICATION", ACTOR, QualificationStatus.APPROVED.name(), QualificationStatus.OBSERVED.name(), reason, key, now));
    }

    /**
     * El último documento aprobado y vencido de ese tipo, si no queda ninguno aprobado vigente. Vacío si hay uno vigente
     * (por ejemplo, una renovación aprobada a tiempo) o si nunca hubo uno aprobado.
     */
    static Optional<Document> lapsed(List<Document> revisions, DocumentType type, Instant now) {
        List<Document> approved = revisions.stream()
                .filter(d -> d.getDocumentType() == type && d.getStatus() == DocumentStatus.APPROVED).toList();
        boolean stillValid = approved.stream().anyMatch(d -> !d.getIssuedAt().isAfter(now) && d.getValidUntil().isAfter(now));
        if (stillValid) return Optional.empty();
        return approved.stream().filter(d -> !d.getValidUntil().isAfter(now)).max(Comparator.comparing(Document::getValidUntil));
    }

    /** Ej.: "Control automático: licencia vencida el 10/05/2026. Cargá la nueva para que la vuelvan a revisar." */
    static String reason(List<Document> lapsed) {
        List<String> parts = lapsed.stream().map(d -> label(d.getDocumentType()) + " el " + lastValidDay(d)).toList();
        return "Control automático: " + String.join(" y ", parts) + ". Cargá la nueva para que la vuelvan a revisar.";
    }

    private static String label(DocumentType type) {
        return switch (type) {
            case LICENSE -> "licencia vencida";
            case INSURANCE -> "seguro vencido";
            case VEHICLE_REGISTRATION -> "cédula vencida";
            case VTV -> "VTV vencida";
        };
    }

    /** {@code validUntil} es exclusivo (el instante en que deja de valer): el último día válido es el anterior. */
    private static String lastValidDay(Document d) {
        return DAY.format(d.getValidUntil().minusNanos(1).atZone(ARGENTINA));
    }
}
