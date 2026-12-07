package ar.edu.utn.frre.m3.adapter.security;

import ar.edu.utn.frre.m3.application.exception.DriverAccessDeniedException;
import ar.edu.utn.frre.m3.application.port.out.CurrentPrincipalPort;
import ar.edu.utn.frre.m3.application.usecase.DriverAccessService;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Control de acceso del contrato común M3 3.0.1. Roles del contrato: {@code conductor}, {@code operador} y
 * {@code servicio} (más compatibilidad con roles del realm compartido como {@code DRIVER}, {@code OPERATOR},
 * {@code solicitud-be} y {@code clientes-be}).
 */
public class ContractAccessRules {

    private static final String UUID_RE = "([0-9a-fA-F-]{36})";
    private static final Pattern DRIVER_COLLECTION = Pattern.compile("^/api/v1/conductores/?$");
    private static final Pattern DRIVER_ONE = Pattern.compile("^/api/v1/conductores/" + UUID_RE + "$");
    private static final Pattern DRIVER_SERVICE_OR_OWNER_READ = Pattern.compile(
            "^/api/v1/conductores/" + UUID_RE + "/(?:estado|ubicacion|vehiculos|vehiculos/" + UUID_RE + "(?:/tipos-servicio)?)$");
    private static final Pattern DRIVER_HUMAN_SCOPED = Pattern.compile(
            "^/api/v1/conductores/" + UUID_RE + "/(?:documentacion|vehiculos/" + UUID_RE + "/documentacion|calificaciones-cliente)$");
    private static final Pattern DRIVER_QUALIFICATION = Pattern.compile("^/api/v1/conductores/" + UUID_RE + "/habilitacion$");
    private static final Pattern VEHICLE_COLLECTION = Pattern.compile("^/api/v1/conductores/" + UUID_RE + "/vehiculos$");
    private static final Pattern VEHICLE_QUALIFICATION = Pattern.compile(
            "^/api/v1/conductores/" + UUID_RE + "/vehiculos/" + UUID_RE + "/habilitacion$");
    private static final Pattern DRIVER_STATE = Pattern.compile("^/api/v1/conductores/" + UUID_RE + "/estado$");
    private static final Pattern OFFER_LIST = Pattern.compile("^/api/v1/conductores/" + UUID_RE + "/solicitudes$");
    private static final Pattern OFFER_BATCH = Pattern.compile("^/api/v1/solicitudes/ofertas/lotes$");
    private static final Pattern DRIVER_RATING = Pattern.compile("^/api/v1/conductores/" + UUID_RE + "/calificaciones$");

    private final CurrentPrincipalPort principal;
    private final DriverAccessService access;
    private final Set<String> serviceRoles;
    private final boolean developmentMode;
    private final Set<String> offerRoles;

    public ContractAccessRules(CurrentPrincipalPort principal, DriverAccessService access, Set<String> serviceRoles) {
        this(principal, access, serviceRoles, false);
    }

    public ContractAccessRules(CurrentPrincipalPort principal, DriverAccessService access, Set<String> serviceRoles, boolean developmentMode) {
        this(principal, access, serviceRoles, developmentMode, Set.of("SERVICIO", "solicitud-be"));
    }

    public ContractAccessRules(CurrentPrincipalPort principal, DriverAccessService access, Set<String> serviceRoles,
            boolean developmentMode, Set<String> offerRoles) {
        this.offerRoles = Set.copyOf(offerRoles);
        this.principal = principal;
        this.access = access;
        this.serviceRoles = Set.copyOf(serviceRoles);
        this.developmentMode = developmentMode;
    }

    public boolean authorize(HttpServletRequest request) {
        String path = request.getRequestURI();
        String method = request.getMethod();

        if ("GET".equals(method) && DRIVER_COLLECTION.matcher(path).matches()) {
            if (!developmentMode && !isService() && !access.operator()) {
                throw new DriverAccessDeniedException("Sólo un operador o un servicio puede listar conductores.");
            }
            return true;
        }
        if ("POST".equals(method) && DRIVER_COLLECTION.matcher(path).matches()) {
            requireHuman();
            return true;
        }
        Matcher one = DRIVER_ONE.matcher(path);
        if ("GET".equals(method) && one.matches()) {
            return authorizeServiceOrOwner(UUID.fromString(one.group(1)));
        }
        Matcher read = DRIVER_SERVICE_OR_OWNER_READ.matcher(path);
        if ("GET".equals(method) && read.matches()) {
            return authorizeServiceOrOwner(UUID.fromString(read.group(1)));
        }
        Matcher qualDriver = DRIVER_QUALIFICATION.matcher(path);
        if (qualDriver.matches()) {
            UUID driverId = UUID.fromString(qualDriver.group(1));
            if ("GET".equals(method)) return authorizeOwnerOrOperator(driverId);
            if ("POST".equals(method)) return authorizeOperatorOnly(driverId);
        }
        Matcher qualVehicle = VEHICLE_QUALIFICATION.matcher(path);
        if ("POST".equals(method) && qualVehicle.matches()) {
            return authorizeOperatorOnly(UUID.fromString(qualVehicle.group(1)));
        }
        Matcher vehicles = VEHICLE_COLLECTION.matcher(path);
        if ("POST".equals(method) && vehicles.matches()) {
            return authorizeOwnerOrOperator(UUID.fromString(vehicles.group(1)));
        }
        Matcher humanScoped = DRIVER_HUMAN_SCOPED.matcher(path);
        if ("POST".equals(method) && humanScoped.matches()) {
            return authorizeOwnerOrOperator(UUID.fromString(humanScoped.group(1)));
        }
        if ("POST".equals(method) && OFFER_BATCH.matcher(path).matches()) {
            if (!developmentMode && offerRoles.stream().noneMatch(principal::hasRole)) {
                throw new DriverAccessDeniedException("Sólo M5 entrega ofertas.");
            }
            return true;
        }
        Matcher offers = OFFER_LIST.matcher(path);
        if ("GET".equals(method) && offers.matches()) {
            return authorizeOwnerOrOperator(UUID.fromString(offers.group(1)));
        }
        if ("POST".equals(method) && DRIVER_RATING.matcher(path).matches()) {
            if (!developmentMode && !isService() && !principal.hasRole("clientes-be")) {
                throw new DriverAccessDeniedException("Las calificaciones las registra el servicio autorizado.");
            }
            return true;
        }
        Matcher state = DRIVER_STATE.matcher(path);
        if ("PATCH".equals(method) && state.matches()) {
            return authorizeOwnerOrOperator(UUID.fromString(state.group(1)));
        }
        return false;
    }

    private boolean authorizeServiceOrOwner(UUID driverId) {
        if (isService()) return true;
        return authorizeOwnerOrOperator(driverId);
    }

    private boolean authorizeOwnerOrOperator(UUID driverId) {
        requireHuman();
        access.driver(driverId);
        return true;
    }

    private boolean authorizeOperatorOnly(UUID driverId) {
        if (!developmentMode && !access.operator()) {
            throw new DriverAccessDeniedException("Se requiere rol operador.");
        }
        access.driver(driverId);
        return true;
    }

    boolean isService() {
        return serviceRoles.stream().anyMatch(principal::hasRole);
    }

    void requireHuman() {
        if (!developmentMode && !(principal.hasRole("DRIVER") || principal.hasRole("CONDUCTOR") || access.operator())) {
            throw new DriverAccessDeniedException("La operación requiere un rol humano autorizado.");
        }
    }
}
