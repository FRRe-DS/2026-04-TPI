package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.Vehicle;

/**
 * Regla del contrato M3 2.0.0 para quedar {@code DISPONIBLE}: el conductor tiene habilitación {@code APROBADA} y un
 * vehículo activo también {@code APROBADA}. Es la comprobación de aprobaciones;
 * {@link UpdateDriverStateService} valida además documentos y servicio al solicitar DISPONIBLE.
 * La usan el {@code PATCH /estado}, {@code GET /estado}, la recepción de ofertas y el control de aptitud.
 */
public final class DispatchQualification {

    private DispatchQualification() {}

    public static boolean isDispatchable(Driver driver, Vehicle vehicleOrNull) {
        return driver != null
                && driver.getQualificationStatus() == QualificationStatus.APPROVED
                && vehicleOrNull != null
                && "APPROVED".equals(vehicleOrNull.getQualificationStatus());
    }
}
