package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.adapter.security.DemoAccessAuthenticationFilter;
import ar.edu.utn.frre.m3.adapter.security.DevelopmentMode;
import ar.edu.utn.frre.m3.application.calificacion.DriverRatingService;
import ar.edu.utn.frre.m3.application.exception.DriverAccessDeniedException;
import ar.edu.utn.frre.m3.application.exception.DriverAlreadyExistsException;
import ar.edu.utn.frre.m3.application.exception.SolicitudVencidaException;
import ar.edu.utn.frre.m3.application.exception.TransicionInvalidaException;
import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.port.AvailabilityDeliveryPort;
import ar.edu.utn.frre.m3.application.solicitud.DriverOfferService;
import ar.edu.utn.frre.m3.application.solicitud.EstadoSolicitud;
import ar.edu.utn.frre.m3.application.solicitud.Solicitud;
import ar.edu.utn.frre.m3.application.usecase.CreateDriverProfileUseCase;
import ar.edu.utn.frre.m3.application.usecase.CustomerRatingService;
import ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService;
import ar.edu.utn.frre.m3.application.usecase.QualificationService;
import ar.edu.utn.frre.m3.application.usecase.RegisterVehicleDocumentCommand;
import ar.edu.utn.frre.m3.application.usecase.RegisterVehicleDocumentUseCase;
import ar.edu.utn.frre.m3.application.usecase.RequestAvailabilityCommand;
import ar.edu.utn.frre.m3.application.usecase.RequestAvailabilityUseCase;
import ar.edu.utn.frre.m3.application.usecase.ReviewDocumentCommand;
import ar.edu.utn.frre.m3.application.usecase.ReviewDocumentUseCase;
import ar.edu.utn.frre.m3.application.usecase.UpdateDriverStateCommand;
import ar.edu.utn.frre.m3.application.usecase.UpdateDriverStateService;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationDecision;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.ReviewDecision;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotQualifiedException;
import ar.edu.utn.frre.m3.domain.exception.IdempotencyConflictException;
import ar.edu.utn.frre.m3.domain.exception.IntegrationUnavailableException;
import ar.edu.utn.frre.m3.domain.exception.VehicleForbiddenException;
import ar.edu.utn.frre.m3.domain.exception.VehicleNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.VersionMismatchException;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;

/** Recibe las acciones de las pantallas y las delega a los servicios de M3. */
@Controller
public class WorkspaceWebController {
    private final QualificationService qualification;
    private final CustomerRatingService ratings;
    private final AvailabilityDeliveryPort delivery;
    private final DriverWorkspaceService workspace;
    private final RequestAvailabilityUseCase availability;
    private final RegisterVehicleDocumentUseCase vehicleDocuments;
    private final ReviewDocumentUseCase reviews;
    private final CreateDriverProfileUseCase createDriver;
    private final DevelopmentMode developmentMode;
    private final DriverOfferService offers;
    private final UpdateDriverStateService stateUpdates;
    private final DriverRatingService driverRatings;
    private final LocationSimulationService locationSimulation;
    private final ModulePortal modulePortal;
    @Value("${app.demo-access.enabled:false}")
    private boolean demoAccessEnabled;
    @Value("${app.demo-access.subject:}")
    private String demoAccessSubject;
    @Value("${m3.legacy-offers-enabled:false}")
    private boolean legacyOffersEnabled;
    @Value("${m3.defensa:false}")
    private boolean defense;

    public WorkspaceWebController(DriverWorkspaceService workspace, RequestAvailabilityUseCase availability,
            RegisterVehicleDocumentUseCase vehicleDocuments, ReviewDocumentUseCase reviews,
            CreateDriverProfileUseCase createDriver, QualificationService qualification,
            CustomerRatingService ratings, AvailabilityDeliveryPort delivery, DevelopmentMode developmentMode,
            DriverOfferService offers, UpdateDriverStateService stateUpdates,
            DriverRatingService driverRatings, LocationSimulationService locationSimulation,
            ModulePortal modulePortal) {
        this.qualification = qualification;
        this.ratings = ratings;
        this.delivery = delivery;
        this.workspace = workspace;
        this.availability = availability;
        this.vehicleDocuments = vehicleDocuments;
        this.reviews = reviews;
        this.createDriver = createDriver;
        this.developmentMode = developmentMode;
        this.offers = offers;
        this.stateUpdates = stateUpdates;
        this.driverRatings = driverRatings;
        this.locationSimulation = locationSimulation;
        this.modulePortal = modulePortal;
    }

    // Entrada a la aplicación y acceso de demostración.
    @GetMapping("/")
    public String root(Model model) {
        return access(model, false);
    }

    // Conserva la dirección anterior para enlaces guardados.
    @GetMapping("/ingresar")
    public String chooseModule() {
        return "redirect:/";
    }

    @GetMapping("/login/m1")
    public String m1Unavailable(Model model) {
        return access(model, true);
    }

    @GetMapping("/demo/access")
    public String demoAccess(HttpServletRequest request) {
        startDemoSession(request);
        return "redirect:/ui/profile";
    }

    @GetMapping("/demo/operator")
    public String demoOperator(HttpServletRequest request) {
        startDemoSession(request);
        return "redirect:/ui/operator/drivers";
    }

    // Perfil, vehículos y documentación del conductor.
    @GetMapping("/ui/register")
    public String registration(Model model) {
        return page(model, "register", "Crear mi perfil");
    }

    @PostMapping("/ui/register")
    public String register(@RequestParam String name, RedirectAttributes flash) {
        if (name.isBlank() || name.length() > 100) {
            throw new IllegalArgumentException("Ingresá un nombre de hasta 100 caracteres.");
        }
        createDriver.execute(workspace.actor(), name);
        flash.addFlashAttribute("success", "Perfil registrado. Quedó pendiente de revisión.");
        return "redirect:/ui/profile";
    }

    @GetMapping("/ui/vehicles")
    public String vehicles(Model model) {
        Driver driver = workspace.current();
        model.addAttribute("driver", driver);
        model.addAttribute("vehicles", workspace.vehicles(driver.getId()));
        return page(model, "vehicles", "Mis vehículos");
    }

    @PostMapping("/ui/vehicles")
    public String registerVehicle(@RequestParam String type, @RequestParam String plate,
            @RequestParam String make, @RequestParam String model, @RequestParam Integer year,
            @RequestParam long version, RedirectAttributes flash) {
        try {
            workspace.registerVehicle(type, plate, make, model, year, version);
            flash.addFlashAttribute("success", "Vehículo registrado. Quedó pendiente de revisión.");
        } catch (IllegalArgumentException | VersionMismatchException ex) {
            flash.addFlashAttribute("error", ex.getMessage());
        }
        return "redirect:/ui/vehicles";
    }

    @GetMapping("/ui/documents")
    public String documents(Model model) {
        Driver driver = workspace.current();
        model.addAttribute("driver", driver);
        model.addAttribute("today", LocalDate.now(ZoneId.of("America/Argentina/Buenos_Aires")));
        model.addAttribute("vehicles", workspace.vehicles(driver.getId()));
        model.addAttribute("documents", workspace.documents(driver.getId()));
        return page(model, "documents", "Mi documentación");
    }

    @PostMapping("/ui/documents/vehicle")
    public String document(@RequestParam UUID vehicleId, @RequestParam DocumentType documentType,
            @RequestParam String documentNumber, @RequestParam String issuingEntity,
            @RequestParam LocalDate issuedAt, @RequestParam LocalDate validUntil, RedirectAttributes flash) {
        try {
            if (documentType != DocumentType.INSURANCE && documentType != DocumentType.VEHICLE_REGISTRATION) {
                throw new IllegalArgumentException("Seleccioná seguro o cédula del vehículo.");
            }
            if (!DocumentInputValidator.validNumber(documentNumber)) {
                throw new IllegalArgumentException(
                        "Ingresá un número de 3 a 80 caracteres que incluya al menos un dígito.");
            }
            if (!DocumentInputValidator.validIssuer(issuingEntity)) {
                throw new IllegalArgumentException(
                        "Revisá la entidad emisora: debe contener letras y tener hasta 100 caracteres.");
            }
            ZoneId zone = ZoneId.of("America/Argentina/Buenos_Aires");
            if (!DocumentInputValidator.validIssueDate(issuedAt, LocalDate.now(zone))) {
                throw new IllegalArgumentException("La fecha de emisión no puede ser futura.");
            }
            if (!DocumentInputValidator.validPeriod(issuedAt, validUntil)) {
                throw new IllegalArgumentException("El vencimiento debe ser posterior a la emisión.");
            }
            // Se suma un día para incluir toda la fecha de vencimiento elegida.
            vehicleDocuments.registerVehicleDocument(new RegisterVehicleDocumentCommand(
                    workspace.current().getId(), vehicleId, documentType, documentNumber.trim(),
                    issuingEntity.trim(), issuedAt.atStartOfDay(zone).toInstant(),
                    validUntil.plusDays(1).atStartOfDay(zone).toInstant(), null));
            flash.addFlashAttribute("success", "Documento registrado y pendiente de revisión.");
        } catch (IllegalArgumentException | DomainValidationException | VehicleForbiddenException
                | VehicleNotFoundException ex) {
            flash.addFlashAttribute("error", ex.getMessage());
        }
        return "redirect:/ui/documents";
    }

    // Disponibilidad y entrega de la solicitud a M4.
    @GetMapping("/ui/availability")
    public String availability(Model model) {
        Driver driver = workspace.current();
        model.addAttribute("driver", driver);
        model.addAttribute("vehicles", workspace.vehicles(driver.getId()));
        model.addAttribute("intent", workspace.availability(driver.getId()));
        model.addAttribute("idempotencyKey", UUID.randomUUID().toString());
        return page(model, "availability", "Disponibilidad");
    }

    @PostMapping("/ui/availability")
    public String availability(@RequestParam UUID vehicleId,
            @RequestParam(defaultValue = "false") boolean connected,
            @RequestParam(defaultValue = "false") boolean available, @RequestParam String idempotencyKey,
            RedirectAttributes flash) throws NoSuchAlgorithmException {
        try {
            if (idempotencyKey.length() < 16 || idempotencyKey.length() > 128) {
                throw new IllegalArgumentException("Recargá el formulario antes de enviarlo.");
            }
            UUID driverId = workspace.current().getId();
            // La clave y el resumen permiten reconocer un reenvío de la misma solicitud.
            String body = driverId + ":" + vehicleId + ":" + connected + ":" + available;
            String hash = HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(body.getBytes(StandardCharsets.UTF_8)));
            availability.execute(new RequestAvailabilityCommand(driverId, vehicleId, connected, available,
                    idempotencyKey, hash, workspace.actor(), UUID.randomUUID().toString()));
            flash.addFlashAttribute("success", "Solicitud guardada. La confirmación de M4 sigue pendiente.");
        } catch (IllegalArgumentException | DomainValidationException | DriverNotQualifiedException
                | IdempotencyConflictException ex) {
            flash.addFlashAttribute("error", ex.getMessage());
        }
        return "redirect:/ui/availability";
    }

    // Revisión de conductores, vehículos y documentos por el operador.
    @GetMapping("/ui/operator/drivers")
    public String operators(@RequestParam(name = "estado", required = false) String filter, Model model) {
        model.addAttribute("list",
                OperatorDriverListViewModel.from(workspace.allDriversWithFiles(), filter, Instant.now()));
        return page(model, "operator", "Conductores");
    }

    @GetMapping("/ui/operator/drivers/{id}")
    public String detail(@PathVariable UUID id, Model model) {
        workspace.requireOperator();
        Driver driver = workspace.driver(id);
        var vehicles = workspace.vehicles(id);
        var documents = workspace.documents(id);
        model.addAttribute("driver", driver);
        model.addAttribute("vehicles", vehicles);
        model.addAttribute("documents", documents);
        model.addAttribute("driverStatusLabel",
                OperatorReviewViewModel.statusLabel(driver.getQualificationStatus() != null
                                ? driver.getQualificationStatus().name()
                                : null));
        model.addAttribute("review", OperatorReviewViewModel.from(vehicles, documents));
        // Reúne las decisiones del conductor y de sus vehículos, de la más reciente a la más antigua.
        var decisions = new ArrayList<>(qualification.history(id, null, 0, 100));
        for (var vehicle : vehicles) {
            decisions.addAll(qualification.history(id, vehicle.getId(), 0, 100));
        }
        decisions.sort(Comparator.comparing(QualificationDecision::occurredAt).reversed());
        model.addAttribute("decisions", decisions);
        model.addAttribute("idempotencyKey", UUID.randomUUID().toString());
        return page(model, "operator-detail", "Revisión del conductor");
    }

    @PostMapping("/ui/operator/drivers/{id}/documents/{documentId}/review")
    public String review(@PathVariable UUID id, @PathVariable UUID documentId,
            @RequestParam ReviewDecision decision, @RequestParam(defaultValue = "") String reason,
            @RequestParam long version, RedirectAttributes flash) {
        workspace.requireOperator();
        workspace.driver(id);
        try {
            reviews.reviewDocument(
                    new ReviewDocumentCommand(id, documentId, decision, reason.isBlank() ? null : reason,
                            version, workspace.actor(), UUID.randomUUID().toString()));
            flash.addFlashAttribute("success", "Revisión guardada.");
        } catch (IllegalArgumentException | DomainValidationException | VersionMismatchException ex) {
            flash.addFlashAttribute("error", ex.getMessage());
        }
        return "redirect:/ui/operator/drivers/" + id;
    }

    @PostMapping("/ui/operator/drivers/{id}/qualification")
    public String qualify(@PathVariable UUID id, @RequestParam(required = false) UUID vehicleId,
            @RequestParam QualificationStatus status, @RequestParam String reason, @RequestParam long version,
            @RequestParam String idempotencyKey, RedirectAttributes flash) {
        try {
            qualification.decide(id, vehicleId, status, reason, version, idempotencyKey);
            flash.addFlashAttribute("success", "Decisión guardada con su historial.");
        } catch (DomainValidationException | IllegalArgumentException | VersionMismatchException
                | IdempotencyConflictException ex) {
            flash.addFlashAttribute("error", ex.getMessage());
        }
        return "redirect:/ui/operator/drivers/" + id;
    }

    @PostMapping("/ui/availability/retry")
    public String retry(RedirectAttributes flash) {
        delivery.retry(workspace.current().getId(), Instant.now());
        flash.addFlashAttribute("success", "Se programó el reintento de la última solicitud fallida.");
        return "redirect:/ui/availability";
    }

    // Muestra los pedidos pendientes del conductor.
    @GetMapping("/ui/offers")
    public String offers(Model model) {
        model.addAttribute("legacyOffersEnabled", legacyOffersEnabled);
        UUID driverId = workspace.current().getId();
        model.addAttribute("offers", offers.list(driverId, EstadoSolicitud.PENDIENTE));
        return page(model, "offers", "Pedidos recibidos");
    }

    // Al aceptar se confirma el pedido con M5; al rechazar no se consulta a M5.
    @PostMapping("/ui/offers/{offerId}/decision")
    public String decideOffer(
            @PathVariable UUID offerId, @RequestParam String decision, RedirectAttributes flash) {
        if (!legacyOffersEnabled) {
            flash.addFlashAttribute("error", "Las ofertas se aceptan o rechazan directamente en M5.");
            return "redirect:/ui/offers";
        }
        try {
            Solicitud updated = offers.respond(offerId, decision, Instant.now());
            flash.addFlashAttribute("success",
                    updated.estado() == EstadoSolicitud.ACEPTADO
                            ? "Pedido aceptado. Quedaste OCUPADO con este viaje."
                            : "Pedido rechazado.");
        } catch (DomainValidationException | IntegrationUnavailableException | IllegalArgumentException
                | TransicionInvalidaException | SolicitudVencidaException ex) {
            flash.addFlashAttribute("error", ex.getMessage());
        }
        return "redirect:/ui/offers";
    }

    /**
     * Viaje actual: la solicitud aceptada mientras el conductor siga OCUPADO. Llegar, iniciar y finalizar el
     * viaje son acciones del conductor contra M6 con su propio token, por eso no están acá; al terminar, el
     * conductor queda disponible.
     */
    @GetMapping("/ui/trip")
    public String trip(Model model) {
        UUID driverId = workspace.current().getId();
        model.addAttribute("trip", offers.currentAccepted(driverId).orElse(null));
        model.addAttribute("location", locationSimulation.currentLocation(driverId));
        model.addAttribute("ratingSummary", driverRatings.summary(driverId));
        return page(model, "trip", "Viaje actual");
    }

    @GetMapping("/ui/trip/status")
    @ResponseBody
    public TripStatusPayload tripStatus() {
        UUID driverId = workspace.current().getId();
        return new TripStatusPayload(
                offers.currentAccepted(driverId).orElse(null), locationSimulation.currentLocation(driverId));
    }

    // Al finalizar un viaje, el conductor puede volver a estar disponible.
    @PostMapping("/ui/trip/available")
    public String becomeAvailable(RedirectAttributes flash) {
        try {
            stateUpdates.execute(new UpdateDriverStateCommand(workspace.current().getId(), "DISPONIBLE",
                    false, null, null, null, workspace.actor(), null));
            flash.addFlashAttribute("success", "Quedaste DISPONIBLE para nuevos pedidos.");
        } catch (DriverNotQualifiedException | IllegalArgumentException ex) {
            flash.addFlashAttribute(
                    "error", "Para quedar disponible necesitás habilitación y un vehículo activo aprobados.");
        }
        return "redirect:/ui/trip";
    }

    // Valoraciones que el conductor hizo a clientes.
    @GetMapping("/ui/customer-ratings")
    public String ratings(Model model) {
        Driver driver = workspace.current();
        model.addAttribute("ratings", ratings.history(driver.getId(), 0, 100));
        model.addAttribute("driver", driver);
        model.addAttribute("idempotencyKey", UUID.randomUUID().toString());
        return page(model, "ratings", "Valoraciones");
    }

    @PostMapping("/ui/customer-ratings")
    public String rate(@RequestParam String tripId, @RequestParam int score,
            @RequestParam(defaultValue = "") String comment, @RequestParam String idempotencyKey,
            RedirectAttributes flash) {
        try {
            ratings.rate(workspace.current().getId(), tripId, score, comment, idempotencyKey);
            flash.addFlashAttribute("success", "Valoración registrada.");
        } catch (DomainValidationException | IllegalArgumentException | IntegrationUnavailableException
                | IdempotencyConflictException ex) {
            flash.addFlashAttribute("error", ex.getMessage());
        }
        return "redirect:/ui/customer-ratings";
    }

    // Errores compartidos y ayuda para preparar las vistas.
    @ExceptionHandler({IllegalArgumentException.class, DriverAccessDeniedException.class,
            DriverAlreadyExistsException.class})
    public String error(RuntimeException ex, Model model) {
        model.addAttribute("error", ex.getMessage());
        return page(model, "error", "No se pudo completar la operación");
    }

    private String page(Model model, String page, String title) {
        model.addAttribute("page", page);
        model.addAttribute("title", title);
        return "workspace";
    }

    private String m3LoginPath() {
        return developmentMode.enabled() ? "/login/m1" : "/oauth2/authorization/keycloak";
    }

    private String access(Model model, boolean m1Unavailable) {
        model.addAttribute("development", developmentMode.enabled());
        model.addAttribute("m1Unavailable", m1Unavailable && developmentMode.enabled());
        model.addAttribute("demoAccessAvailable", demoAccessEnabled && !demoAccessSubject.isBlank());
        model.addAttribute("modules", modulePortal.modules(m3LoginPath()));
        return "access";
    }

    private void startDemoSession(HttpServletRequest request) {
        if (!demoAccessEnabled || demoAccessSubject.isBlank()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        var session = request.getSession(true);
        // Reemplaza una sesión M1 previa para volver al recorrido completo de demostración.
        session.removeAttribute("SPRING_SECURITY_CONTEXT");
        session.setAttribute(DemoAccessAuthenticationFilter.SUBJECT_ATTRIBUTE, demoAccessSubject);
        SecurityContextHolder.clearContext();
    }

    public record TripStatusPayload(Solicitud trip, LocationSimulationService.LocationSnapshot location) {}
}
