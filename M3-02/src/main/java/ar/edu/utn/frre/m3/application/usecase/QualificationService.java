package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.LicenciaVigenteRequeridaException;
import ar.edu.utn.frre.m3.application.exception.TransicionInvalidaException;
import ar.edu.utn.frre.m3.application.port.*;
import ar.edu.utn.frre.m3.domain.*;
import ar.edu.utn.frre.m3.domain.exception.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;

public class QualificationService {
    private final DriverRepository drivers;
    private final VehicleRepository vehicles;
    private final DocumentRepository documents;
    private final QualificationRepository history;
    private final AuditLogRepository audit;
    private final UnitOfWork transactions;
    private final DriverAccessService access;
    private final Clock clock;

    public QualificationService(DriverRepository drivers, VehicleRepository vehicles, DocumentRepository documents,
            QualificationRepository history, AuditLogRepository audit, UnitOfWork transactions, DriverAccessService access, Clock clock) {
        this.drivers = drivers;
        this.vehicles = vehicles;
        this.documents = documents;
        this.history = history;
        this.audit = audit;
        this.transactions = transactions;
        this.access = access;
        this.clock = clock;
    }

    public QualificationDecision decide(UUID driverId, UUID vehicleId, QualificationStatus decision,
            String reason, long expectedVersion, String key) {
        access.requireOperator();
        access.driver(driverId);
        validateDecisionAndReason(decision, reason);
        if (key == null || key.length() < 16 || key.length() > 128) {
            throw new IllegalArgumentException("Idempotency-Key debe tener entre 16 y 128 caracteres.");
        }
        String actor = access.actor();
        UUID operatorId = access.operatorId();
        String fingerprint = decision.name() + ":" + reason.trim();
        return transactions.executeInTransaction(() -> {
            Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            Vehicle vehicle = vehicleId == null ? null
                    : vehicles.findByIdAndDriverId(vehicleId, driverId).orElseThrow(() -> new VehicleNotFoundException(vehicleId));
            var previous = history.findByKey(vehicleId == null ? driverId : vehicleId, actor, key);
            if (previous.isPresent()) {
                if (!previous.get().fingerprint().equals(fingerprint)) {
                    throw new IdempotencyConflictException("La clave ya se usó con otra decisión.");
                }
                return previous.get().decision();
            }
            driver.validateVersion(expectedVersion);
            QualificationStatus from = vehicle == null ? driver.getQualificationStatus() : QualificationStatus.valueOf(vehicle.getQualificationStatus());
            if (from == decision) {
                throw new DomainValidationException("El objeto ya tiene ese estado.");
            }
            if (!isTransitionAllowed(from, decision)) {
                throw new DomainValidationException("La transición requiere corregir y volver a presentar la documentación.");
            }
            Instant now = clock.instant();
            if (decision == QualificationStatus.APPROVED) {
                if (vehicle == null) {
                    requireValid(documents.findCurrentLicenseByDriverId(driverId).orElse(null), now, "licencia");
                } else {
                    requireValid(documents.findCurrentByVehicleIdAndType(vehicleId, DocumentType.INSURANCE).orElse(null), now, "seguro");
                    requireValid(documents.findCurrentByVehicleIdAndType(vehicleId, DocumentType.VEHICLE_REGISTRATION).orElse(null), now, "cédula");
                }
            }
            return applyAndRecord(driver, vehicle, from, decision, reason.trim(), actor, operatorId, key, fingerprint, now);
        });
    }

    /** Contrato M3 3.0.1 · {@code POST /conductores/{id}/habilitacion} y {@code /vehiculos/{vid}/habilitacion}. */
    public List<QualificationDecision> decideContract(UUID driverId, UUID vehicleId, QualificationStatus decision, String reason) {
        access.requireOperator();
        access.driver(driverId);
        validateDecisionAndReason(decision, reason);
        String actor = access.actor();
        UUID operatorId = access.operatorId();
        String trimmedReason = reason.trim();
        String key = "contract-" + UUID.randomUUID();
        String fingerprint = decision.name() + ":" + trimmedReason;
        transactions.executeInTransaction(() -> {
            Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            Vehicle vehicle = vehicleId == null ? null
                    : vehicles.findByIdAndDriverId(vehicleId, driverId).orElseThrow(() -> new VehicleNotFoundException(vehicleId));
            QualificationStatus from = vehicle == null ? driver.getQualificationStatus() : QualificationStatus.valueOf(vehicle.getQualificationStatus());
            if (from == decision) {
                throw new TransicionInvalidaException("El objeto ya tiene ese estado.");
            }
            if (!isTransitionAllowed(from, decision)) {
                throw new TransicionInvalidaException("La transición solicitada no está permitida en el estado actual.");
            }
            Instant now = clock.instant();
            if (decision == QualificationStatus.APPROVED) {
                if (vehicle == null) {
                    Document license = documents.findCurrentLicenseByDriverId(driverId).orElse(null);
                    if (!isValidDocument(license, now)) {
                        throw new LicenciaVigenteRequeridaException("El conductor no tiene una licencia vigente cargada.");
                    }
                } else {
                    requireValid(documents.findCurrentByVehicleIdAndType(vehicleId, DocumentType.INSURANCE).orElse(null), now, "seguro");
                    requireValid(documents.findCurrentByVehicleIdAndType(vehicleId, DocumentType.VEHICLE_REGISTRATION).orElse(null), now, "cédula");
                }
            }
            applyAndRecord(driver, vehicle, from, decision, trimmedReason, actor, operatorId, key, fingerprint, now);
            return null;
        });
        return historyContract(driverId, vehicleId);
    }

    /** Contrato M3 3.0.1 · historial cronológico (con el evento inicial {@code ALTA}). */
    public List<QualificationDecision> historyContract(UUID driverId, UUID vehicleId) {
        Driver driver = access.driver(driverId);
        Vehicle vehicle = vehicleId == null ? null
                : vehicles.findByIdAndDriverId(vehicleId, driverId).orElseThrow(() -> new VehicleNotFoundException(vehicleId));
        List<QualificationDecision> desc = history.history(driverId, vehicleId, 0, 500);
        List<QualificationDecision> chronological = new ArrayList<>(desc);
        Collections.reverse(chronological);
        boolean hasAlta = chronological.stream().anyMatch(e -> e.previousStatus() == null);
        if (!hasAlta) {
            UUID targetId = vehicle == null ? driverId : vehicleId;
            Instant createdAt = vehicle == null
                    ? (driver.getCreatedAt() != null ? driver.getCreatedAt() : clock.instant())
                    : (vehicle.getCreatedAt() != null ? vehicle.getCreatedAt() : clock.instant());
            String altaReason = vehicle == null ? "Alta del conductor" : "Alta del vehículo";
            UUID altaId = UUID.nameUUIDFromBytes(("ALTA:" + targetId).getBytes(StandardCharsets.UTF_8));
            chronological.add(0, new QualificationDecision(altaId, driverId, vehicleId, null,
                    QualificationStatus.PENDING, altaReason, "sistema", 1L, createdAt, null));
        }
        return List.copyOf(chronological);
    }

    public List<QualificationDecision> history(UUID driverId, UUID vehicleId, int offset, int limit) {
        access.driver(driverId);
        if (vehicleId != null && !vehicles.existsByIdAndDriverId(vehicleId, driverId)) {
            throw new VehicleNotFoundException(vehicleId);
        }
        if (offset < 0 || limit < 1 || limit > 100) {
            throw new IllegalArgumentException("Paginación inválida.");
        }
        return history.history(driverId, vehicleId, offset, limit);
    }

    public static void requireValid(Document doc, Instant now, String name) {
        if (!isValidDocument(doc, now)) {
            throw new DomainValidationException("Se requiere " + name + " actual, aprobado y vigente.");
        }
    }

    private static boolean isValidDocument(Document doc, Instant now) {
        return doc != null && doc.isCurrent() && doc.getStatus() == DocumentStatus.APPROVED
                && !doc.getIssuedAt().isAfter(now) && doc.getValidUntil().isAfter(now);
    }

    private static void validateDecisionAndReason(QualificationStatus decision, String reason) {
        if (decision == null || decision == QualificationStatus.PENDING) {
            throw new DomainValidationException("Seleccioná una decisión administrativa válida.");
        }
        if (reason == null || reason.isBlank() || reason.length() > 500) {
            throw new DomainValidationException("Ingresá un motivo de 1 a 500 caracteres.");
        }
    }

    private static boolean isTransitionAllowed(QualificationStatus from, QualificationStatus decision) {
        if (decision == QualificationStatus.SUSPENDED) {
            return true;
        }
        return switch (from) {
            case PENDING -> decision == QualificationStatus.APPROVED
                    || decision == QualificationStatus.OBSERVED
                    || decision == QualificationStatus.REJECTED;
            case APPROVED -> decision == QualificationStatus.OBSERVED;
            case OBSERVED, REJECTED -> false;
            case SUSPENDED -> true;
        };
    }

    private QualificationDecision applyAndRecord(Driver driver, Vehicle vehicle, QualificationStatus from,
            QualificationStatus decision, String reason, String actor, UUID operatorId, String key, String fingerprint, Instant now) {
        if (vehicle == null) {
            driver.updateQualification(new QualificationInfo(DriverStatus.valueOf(decision.name()), reason), now);
        } else {
            driver.incrementVersion();
            vehicles.save(vehicle.withQualification(decision, driver.getVersion()));
        }
        drivers.save(driver);
        QualificationDecision result = new QualificationDecision(UUID.randomUUID(), driver.getId(),
                vehicle == null ? null : vehicle.getId(), from, decision, reason, actor, driver.getVersion(), now, operatorId);
        history.save(result, key, fingerprint);
        audit.save(new AuditLog(UUID.randomUUID(), vehicle == null ? "DRIVER" : "VEHICLE",
                vehicle == null ? driver.getId() : vehicle.getId(), driver.getId(), "QUALIFICATION", actor,
                from.name(), decision.name(), reason, null, now));
        return result;
    }
}
