package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.CalificacionDuplicadaException;
import ar.edu.utn.frre.m3.application.port.CustomerRatingRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.TripContextPort;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.domain.CustomerRating;
import ar.edu.utn.frre.m3.domain.SavedCustomerRating;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.IdempotencyConflictException;
import java.time.Clock;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

public class CustomerRatingService {
    private final DriverAccessService access;
    private final DriverRepository drivers;
    private final CustomerRatingRepository ratings;
    private final TripContextPort trips;
    private final UnitOfWork transactions;
    private final Clock clock;

    public CustomerRatingService(DriverAccessService access, DriverRepository drivers, CustomerRatingRepository ratings,
            TripContextPort trips, UnitOfWork transactions, Clock clock) {
        this.access = access;
        this.drivers = drivers;
        this.ratings = ratings;
        this.trips = trips;
        this.transactions = transactions;
        this.clock = clock;
    }

    public CustomerRating rate(UUID driverId, String tripId, int score, String comment, String key) {
        access.own(driverId);
        if (tripId == null || tripId.isBlank() || tripId.length() > 128 || score < 1 || score > 5
                || (comment != null && comment.length() > 500)) {
            throw new IllegalArgumentException("Indicá un viaje, una puntuación de 1 a 5 y hasta 500 caracteres de comentario.");
        }
        if (key == null || key.length() < 16 || key.length() > 128) {
            throw new IllegalArgumentException("Idempotency-Key debe tener entre 16 y 128 caracteres.");
        }

        String fingerprint = tripId + ":" + score + ":" + (comment == null ? "" : comment);
        var prior = ratings.findByKey(driverId, key);
        if (prior.isPresent()) return replay(prior.get(), fingerprint);

        // Se consulta el contexto antes de abrir la transacción de base de datos.
        var context = trips.completedTrip(tripId, driverId);
        if (context == null || !tripId.equals(context.tripId()) || !driverId.equals(context.driverId())
                || !"COMPLETED".equals(context.status()) || context.clientId() == null
                || context.clientId().isBlank() || context.clientId().length() > 128) {
            throw new DomainValidationException("El viaje debe estar completado y asignado a este conductor.");
        }
        return transactions.executeInTransaction(() -> {
            drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            var existing = ratings.findByKey(driverId, key);
            if (existing.isPresent()) return replay(existing.get(), fingerprint);
            if (ratings.findByTrip(driverId, tripId).isPresent()) {
                throw new IdempotencyConflictException("Ya valoraste este viaje.");
            }
            CustomerRating rating = new CustomerRating(UUID.randomUUID(), driverId, tripId, context.clientId(), score, comment, clock.instant());
            ratings.save(rating, key, fingerprint);
            return rating;
        });
    }

    private CustomerRating replay(SavedCustomerRating saved, String fingerprint) {
        if (!saved.fingerprint().equals(fingerprint)) {
            throw new IdempotencyConflictException("La clave ya se utilizó para otra valoración.");
        }
        return saved.rating();
    }

    public List<CustomerRating> history(UUID driverId, int offset, int limit) {
        access.driver(driverId);
        if (offset < 0 || limit < 1 || limit > 100) throw new IllegalArgumentException("Paginación inválida.");
        return ratings.history(driverId, offset, limit);
    }

    /** Guarda el puntaje del contrato M3 sin consultar a otro módulo. */
    public CustomerRating rateFromContract(UUID driverId, UUID tripId, UUID clientId, int score, String comment) {
        access.driver(driverId);
        if (score < 1 || score > 5) {
            throw new DomainValidationException("puntaje_cli debe estar entre 1 y 5.");
        }
        if (comment != null && comment.length() > 500) {
            throw new DomainValidationException("comentario_cli no puede superar los 500 caracteres.");
        }
        String tripKey = tripId.toString();
        String clientKey = clientId.toString();
        String fingerprint = tripKey + ":" + clientKey + ":" + score + ":" + (comment == null ? "" : comment);
        return transactions.executeInTransaction(() -> {
            drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            var existing = ratings.findByTrip(driverId, tripKey);
            if (existing.isPresent()) {
                CustomerRating saved = existing.get();
                if (clientKey.equals(saved.clientId()) && saved.score() == score && Objects.equals(saved.comment(), comment)) {
                    return saved;
                }
                throw new CalificacionDuplicadaException("El viaje ya fue calificado con otros datos.");
            }
            CustomerRating rating = new CustomerRating(UUID.randomUUID(), driverId, tripKey, clientKey, score, comment, clock.instant());
            ratings.save(rating, "contract:" + tripKey, fingerprint);
            return rating;
        });
    }
}
