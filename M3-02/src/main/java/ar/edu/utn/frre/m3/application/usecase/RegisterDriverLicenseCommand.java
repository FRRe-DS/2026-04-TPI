package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.domain.ServiceType;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;

/** Datos necesarios para registrar la licencia; la clave y el resumen los envía la API REST. */
public record RegisterDriverLicenseCommand(UUID driverId, String documentNumber,
                                           Instant issuedAt, Instant validUntil,
                                           Set<ServiceType> serviceTypes,
                                           String storageReference, long expectedVersion,
                                           String idempotencyKey, String requestHash) {
    // El formulario web usa esta variante sin clave de idempotencia.
    public RegisterDriverLicenseCommand(UUID driverId, String documentNumber,
                                        Instant issuedAt, Instant validUntil,
                                        Set<ServiceType> serviceTypes,
                                        String storageReference, long expectedVersion) {
        this(driverId, documentNumber, issuedAt, validUntil, serviceTypes,
                storageReference, expectedVersion, null, null);
    }
}
