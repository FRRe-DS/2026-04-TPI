package ar.edu.utn.frre.m3.application.solicitud;

import ar.edu.utn.frre.m3.application.exception.SolicitudDuplicadaException;
import ar.edu.utn.frre.m3.application.exception.SolicitudVencidaException;
import ar.edu.utn.frre.m3.application.exception.TransicionInvalidaException;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.usecase.DriverAccessService;
import ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService;
import ar.edu.utn.frre.m3.application.usecase.DriverOperationalStatusService;
import ar.edu.utn.frre.m3.domain.DriverOperationalState;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotQualifiedException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Ofertas de viaje de M5 a los conductores de M3 (contrato M3 2.0.0 y ruta de lotes acordada con M5 1.5.3).
 * <ul>
 *   <li>Se reciben de a una ({@code POST /conductores/{id}/solicitudes}) o por lote ({@code POST /solicitudes/ofertas/lotes}).</li>
 *   <li>El conductor responde ({@code POST /solicitudes/{id}}): el rechazo se guarda sin consultar a M5 (M3 2.0.0); la
 *       aceptación se confirma con M5 y recién con su OK el conductor pasa a OCUPADO (y M4 recibe {@code available=false}).</li>
 *   <li>Una oferta PENDIENTE cuyo plazo pasó se informa y se guarda como VENCIDA.</li>
 * </ul>
 * La llamada a M5 se hace fuera de cualquier bloqueo; los cambios se aplican sólo si la oferta no cambió mientras tanto.
 */
public class DriverOfferService {

    private static final Logger log = LoggerFactory.getLogger(DriverOfferService.class);
    /** M5 1.5.3 sólo despacha viajes de pasajeros y el lote no trae el tipo de servicio (consultado a M5 el 29/11). */
    static final String TIPO_SERVICIO_POR_DEFECTO = "PASAJEROS";

    private final SolicitudRepository repo;
    private final DriverRepository drivers;
    private final DriverOperationalStatusService status;
    private final DriverAccessService access;
    private final M5OfferResponsePort m5;
    private final DriverOccupancyService occupancy;
    private final UnitOfWork transactions;
    private final Clock clock;

    public DriverOfferService(SolicitudRepository repo, DriverRepository drivers, DriverOperationalStatusService status,
            DriverAccessService access, M5OfferResponsePort m5, DriverOccupancyService occupancy, UnitOfWork transactions, Clock clock) {
        this.repo = Objects.requireNonNull(repo);
        this.drivers = Objects.requireNonNull(drivers);
        this.status = Objects.requireNonNull(status);
        this.access = Objects.requireNonNull(access);
        this.m5 = Objects.requireNonNull(m5);
        this.occupancy = Objects.requireNonNull(occupancy);
        this.transactions = Objects.requireNonNull(transactions);
        this.clock = Objects.requireNonNull(clock);
    }

    /** {@code POST /conductores/{id}/solicitudes}: guarda la oferta PENDIENTE o devuelve la existente si es un reenvío idéntico. */
    public Solicitud receive(UUID driverId, NuevaSolicitud nueva) {
        Instant now = clock.instant();
        requireDriver(driverId);
        Solicitud candidate = new Solicitud(UUID.randomUUID(), driverId, nueva.idSolicitudM5(), nueva.idViaje(), nueva.solicitudIdM5(),
                nueva.tipoServicio(), nueva.origen(), nueva.destino(), EstadoSolicitud.PENDIENTE, nueva.venceEn(), null, null, now, 0);
        var existing = duplicateOf(candidate);
        if (existing != null) return existing;
        if (candidate.expiredAt(now)) throw new DomainValidationException("La oferta ya venció.");
        if (status.status(driverId).state() != DriverOperationalState.AVAILABLE)
            throw new DriverNotQualifiedException(driverId, "El conductor no está DISPONIBLE.");
        repo.insert(candidate);
        return candidate;
    }

    /**
     * {@code POST /solicitudes/ofertas/lotes} (contrato M3 3.0.1): guarda una solicitud por cada oferta del lote.
     * <ul>
     *   <li>Todos los conductores deben existir ({@code 404 NO_ENCONTRADO} si alguno falta, sin guardar nada).</li>
     *   <li>No exige que el conductor esté {@code DISPONIBLE} ni habilitado (M5 ya lo reservó con M4).</li>
     *   <li>Máximo 50 ofertas y sin {@code oferta_id} ni {@code conductor_id} repetidos ({@code 422 DATOS_INVALIDOS}).</li>
     *   <li>La idempotencia por {@code oferta_id} se evalúa antes que {@code vence_en}: un reenvío idéntico
     *       devuelve las existentes aunque haya vencido; si difiere, {@code 409 SOLICITUD_DUPLICADA}.</li>
     * </ul>
     */
    public List<Solicitud> receiveBatch(LoteOfertas lote) {
        if (lote.ofertas() == null || lote.ofertas().isEmpty()) throw new IllegalArgumentException("El lote no trae ofertas.");
        if (!"AUTO".equals(lote.tipoVehiculo()) && !"MOTO".equals(lote.tipoVehiculo()))
            throw new IllegalArgumentException("tipo_vehiculo debe ser AUTO o MOTO.");
        if (lote.ofertas().size() > 50)
            throw new DomainValidationException("El lote no puede superar las 50 ofertas.");
        java.util.Set<UUID> seenOffers = new java.util.HashSet<>(), seenDrivers = new java.util.HashSet<>();
        for (LoteOfertas.Oferta o : lote.ofertas()) {
            if (!seenOffers.add(o.ofertaId()) || !seenDrivers.add(o.conductorId()))
                throw new DomainValidationException("El lote contiene oferta_id o conductor_id duplicados.");
        }
        Instant now = clock.instant();
        PuntoViaje origen = new PuntoViaje(lote.origenLatitud(), lote.origenLongitud(), null);
        PuntoViaje destino = new PuntoViaje(lote.destinoLatitud(), lote.destinoLongitud(), null);
        return transactions.executeInTransaction(() -> {
            for (UUID driverId : new java.util.TreeSet<>(seenDrivers)) {
                if (drivers.findByIdWithPessimisticLock(driverId).isEmpty())
                    throw new DriverNotFoundException(driverId);
            }
            List<Solicitud> accepted = new ArrayList<>(), toInsert = new ArrayList<>();
            for (LoteOfertas.Oferta oferta : lote.ofertas()) {
                Solicitud candidate = new Solicitud(UUID.randomUUID(), oferta.conductorId(), oferta.ofertaId(), null, lote.solicitudId(),
                        TIPO_SERVICIO_POR_DEFECTO, origen, destino, EstadoSolicitud.PENDIENTE,
                        lote.venceEn().truncatedTo(java.time.temporal.ChronoUnit.MICROS), null, null, now, 0,
                        lote.tipoVehiculo());
                Solicitud existing = duplicateOf(candidate);
                if (existing != null) { accepted.add(existing); continue; }
                toInsert.add(candidate);
            }
            if (!toInsert.isEmpty() && !lote.venceEn().isAfter(now))
                throw new DomainValidationException("El lote ya venció.");
            toInsert.forEach(repo::insert);
            accepted.addAll(toInsert);
            return accepted;
        });
    }

    /** {@code GET /conductores/{id}/solicitudes}: las PENDIENTE vencidas pasan a VENCIDA; filtro opcional por estado. */
    public List<Solicitud> list(UUID driverId, EstadoSolicitud filtro) {
        requireDriver(driverId);
        Instant now = clock.instant();
        return repo.findByDriver(driverId).stream()
                .map(s -> expireIfDue(s, now))
                .filter(s -> filtro == null || s.estado() == filtro)
                .sorted(Comparator.comparing(Solicitud::createdAt).thenComparing(Solicitud::venceEn))
                .toList();
    }

    /** Listado del contrato 3.0.1: sólo distingue {@code PENDIENTE} (vigente) y {@code VENCIDA} (vencida). */
    public List<Solicitud> listContract(UUID driverId, EstadoSolicitud filtro) {
        if (filtro != null && filtro != EstadoSolicitud.PENDIENTE && filtro != EstadoSolicitud.VENCIDA)
            throw new IllegalArgumentException("estado debe ser PENDIENTE o VENCIDA.");
        requireDriver(driverId);
        Instant now = clock.instant();
        return repo.findByDriver(driverId).stream()
                .map(s -> expireIfDue(s, now))
                .map(s -> s.expiredAt(now)
                        ? new Solicitud(s.id(), s.driverId(), s.idSolicitudM5(), s.idViaje(), s.solicitudIdM5(), s.tipoServicio(),
                                s.origen(), s.destino(), EstadoSolicitud.VENCIDA, s.venceEn(), s.respuesta(), s.horaRta(), s.createdAt(), s.version(), s.tipoVehiculo())
                        : new Solicitud(s.id(), s.driverId(), s.idSolicitudM5(), s.idViaje(), s.solicitudIdM5(), s.tipoServicio(),
                                s.origen(), s.destino(), EstadoSolicitud.PENDIENTE, s.venceEn(), s.respuesta(), s.horaRta(), s.createdAt(), s.version(), s.tipoVehiculo()))
                .filter(s -> filtro == null || s.estado() == filtro)
                .sorted(Comparator.comparing(Solicitud::createdAt).thenComparing(Solicitud::venceEn))
                .toList();
    }

    /** La última oferta ACEPTADO del conductor, mientras siga OCUPADO (para la web del conductor). */
    public java.util.Optional<Solicitud> currentAccepted(UUID driverId) {
        if (status.status(driverId).state() != DriverOperationalState.BUSY) return java.util.Optional.empty();
        return Solicitud.latestAccepted(repo.findByDriver(driverId));
    }

    /** {@code POST /solicitudes/{id}}: el conductor dueño acepta o rechaza una oferta PENDIENTE y vigente. */
    public Solicitud respond(UUID solicitudId, String respuesta, Instant horaRta) {
        if (!"ACEPTADO".equals(respuesta) && !"RECHAZADO".equals(respuesta))
            throw new IllegalArgumentException("respuesta debe ser ACEPTADO o RECHAZADO.");
        if (horaRta == null) throw new IllegalArgumentException("hora_rta es obligatoria.");
        Solicitud s = repo.findById(solicitudId).orElseThrow(() -> new NoSuchElementException("La solicitud indicada no existe."));
        access.own(s.driverId());
        Instant now = clock.instant();
        if (s.estado() == EstadoSolicitud.VENCIDA || (s.estado() == EstadoSolicitud.PENDIENTE && s.expiredAt(now))) {
            expireIfDue(s, now);
            throw new SolicitudVencidaException("La solicitud ya venció.");
        }
        if (s.estado() != EstadoSolicitud.PENDIENTE) throw new TransicionInvalidaException("La solicitud ya fue respondida.");

        if ("RECHAZADO".equals(respuesta)) {
            Solicitud rejected = s.withAnswer(EstadoSolicitud.RECHAZADO, respuesta, horaRta);
            if (!repo.updateIfVersion(rejected, s.version())) throw new TransicionInvalidaException("La solicitud ya fue respondida.");
            return rejected;
        }
        if (status.status(s.driverId()).state() != DriverOperationalState.AVAILABLE)
            throw new TransicionInvalidaException("Para aceptar, el conductor tiene que estar DISPONIBLE.");
        try {
            m5.confirmAcceptance(s.idSolicitudM5(), s.solicitudIdM5(), s.driverId());
        } catch (OfferNotValidatedException refused) {
            throw new TransicionInvalidaException("M5 no validó la aceptación: " + refused.getMessage());
        }
        if (!occupancy.occupyIfFree(s.driverId(), "solicitud-" + s.id()))
            throw new TransicionInvalidaException("El conductor ya quedó OCUPADO con otra solicitud.");
        Solicitud accepted = s.withAnswer(EstadoSolicitud.ACEPTADO, respuesta, horaRta);
        if (!repo.updateIfVersion(accepted, s.version())) throw new TransicionInvalidaException("La solicitud cambió mientras se respondía.");
        log.info("[OFERTAS] driver={} aceptó oferta={} (confirmada por M5)", s.driverId(), s.idSolicitudM5());
        return accepted;
    }

    private Solicitud duplicateOf(Solicitud candidate) {
        var byM5 = repo.findByIdSolicitudM5(candidate.idSolicitudM5());
        if (byM5.isPresent()) {
            if (byM5.get().sameOfferAs(candidate)) return byM5.get();
            throw new SolicitudDuplicadaException("La oferta ya existe para ese conductor con otros datos.");
        }
        if (candidate.idViaje() != null) {
            var byTrip = repo.findByDriverAndViaje(candidate.driverId(), candidate.idViaje());
            if (byTrip.isPresent()) throw new SolicitudDuplicadaException("Ya existe una oferta de ese viaje para el conductor.");
        }
        return null;
    }

    private Solicitud expireIfDue(Solicitud s, Instant now) {
        if (s.estado() != EstadoSolicitud.PENDIENTE || !s.expiredAt(now)) return s;
        Solicitud expired = s.withAnswer(EstadoSolicitud.VENCIDA, null, null);
        return repo.updateIfVersion(expired, s.version()) ? expired : repo.findById(s.id()).orElse(expired);
    }

    private void requireDriver(UUID driverId) {
        if (drivers.findById(driverId).isEmpty()) throw new DriverNotFoundException(driverId);
    }
}
