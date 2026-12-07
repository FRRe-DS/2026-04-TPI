package ar.edu.utn.frre.m3.adapter.integration;

import ar.edu.utn.frre.m3.application.port.TripContextPort;
import ar.edu.utn.frre.m3.domain.TripContext;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import java.util.UUID;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** Contexto local para RF-3.7. No representa una integración con M6. */
@Component
@Primary
@Profile("defensa")
public class DemoTripContextAdapter implements TripContextPort {
    public static final UUID DRIVER_ID = UUID.fromString("f0000000-0000-0000-0000-000000000002");

    @Override
    public TripContext completedTrip(String tripId, UUID driverId) {
        if (driverId == null || tripId == null) throw new DomainValidationException("Seleccioná un viaje de demostración.");
        // Los viajes ficticios nuevos incluyen el ID del conductor para evitar que otro los use.
        for (int number = 1; number <= 3; number++) {
            if (tripId.equals("demo-completado-" + number + "-" + driverId))
                return new TripContext(tripId, driverId, "cliente-demo-" + number, "COMPLETED");
        }
        if (tripId.equals("demo-pendiente-1-" + driverId))
            return new TripContext(tripId, driverId, "cliente-demo-1", "IN_PROGRESS");
        // Mantiene compatibles los ejemplos anteriores para la conductora original.
        if (DRIVER_ID.equals(driverId) && tripId.equals("demo-completado-1"))
            return new TripContext(tripId, driverId, "cliente-demo-1", "COMPLETED");
        if (DRIVER_ID.equals(driverId) && tripId.equals("demo-pendiente-1"))
            return new TripContext(tripId, driverId, "cliente-demo-1", "IN_PROGRESS");
        throw new DomainValidationException("Ese viaje de demostración no corresponde a este conductor.");
    }
}
