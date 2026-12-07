package ar.edu.utn.frre.m3.domain.eligibility;

import ar.edu.utn.frre.m3.domain.QualificationStatus;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Reúne los motivos por los que un conductor no puede trabajar. */
public class EligibilityChecker {
    public EligibilityResult check(DriverSnapshot driver, Instant now) {
        List<String> reasons = new ArrayList<>();
        if (driver.qualificationStatus() == QualificationStatus.SUSPENDED) {
            reasons.add(EligibilityReason.DRIVER_SUSPENDED);
        } else if (driver.qualificationStatus() != QualificationStatus.APPROVED) {
            reasons.add(EligibilityReason.DRIVER_NOT_APPROVED);
        }

        Instant until = checkDocument(driver.license(), "LICENSE", now, reasons);
        var vehicle = driver.selectedVehicle();
        if (vehicle == null) {
            reasons.add(EligibilityReason.NO_VEHICLE_SELECTED);
        } else {
            if (vehicle.qualificationStatus() == QualificationStatus.SUSPENDED) {
                reasons.add(EligibilityReason.VEHICLE_SUSPENDED);
            } else if (vehicle.qualificationStatus() != QualificationStatus.APPROVED) {
                reasons.add(EligibilityReason.VEHICLE_NOT_APPROVED);
            }
            until = min(until, checkDocument(vehicle.insurance(), "INSURANCE", now, reasons));
            until = min(until, checkDocument(vehicle.registration(), "REGISTRATION", now, reasons));
            if (driver.license() != null && (driver.license().serviceTypes() == null
                    || vehicle.serviceTypes() == null
                    || Collections.disjoint(driver.license().serviceTypes(), vehicle.serviceTypes()))) {
                reasons.add(EligibilityReason.SERVICE_TYPE_NOT_PERMITTED);
            }
        }
        boolean eligible = reasons.isEmpty();
        return new EligibilityResult(eligible, List.copyOf(reasons), now, driver.version(), eligible ? until : now);
    }

    private Instant checkDocument(DocumentSnapshot doc, String prefix, Instant now, List<String> reasons) {
        if (doc == null) {
            reasons.add(prefix + "_MISSING");
            return null;
        }
        if (doc.qualificationStatus() != QualificationStatus.APPROVED) {
            reasons.add(prefix + "_NOT_APPROVED");
        } else if (doc.validUntil() == null || doc.isExpiredAt(now)) {
            reasons.add(prefix + "_EXPIRED");
        } else if (doc.issuedAt() == null || doc.issuedAt().isAfter(now)) {
            reasons.add(prefix + "_NOT_YET_VALID");
        }
        return doc.validUntil();
    }

    private Instant min(Instant first, Instant second) {
        if (first == null) return second;
        if (second == null) return first;
        return first.isBefore(second) ? first : second;
    }
}
