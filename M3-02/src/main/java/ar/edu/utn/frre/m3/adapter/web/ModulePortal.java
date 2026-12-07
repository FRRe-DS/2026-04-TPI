package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.adapter.integration.ModuleHealthClient;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Modules of the local environment (M1, M4, M3) for the single entry page ("/"), in the order the page shows them.
 * Each module has one entry action (what "ingresar" means for it) and a live status. M1 and M4 are checked in
 * parallel so the page waits at most one timeout; M3 uses the same check as /health/ready (its database answers).
 * Browser URLs (links) and health URLs are configured separately because inside Docker M3 reaches the
 * other modules by service name (keycloak:8080, m4:8000) while the browser uses localhost.
 */
@Component
public class ModulePortal {

    public enum Status { UP, DOWN, NOT_CONFIGURED }

    public record Link(String label, String url, boolean external) {}

    /** @param entry main action of the module, or null when its URL is not configured */
    public record Module(String code, String name, String description, Status status, Link entry) {
        public String statusLabel() {
            return switch (status) {
                case UP -> "En línea";
                case DOWN -> "Sin respuesta";
                case NOT_CONFIGURED -> "Sin configurar";
            };
        }
    }

    private final ModuleHealthClient health;
    private final BooleanSupplier m3Ready;
    private final String m1ConsoleUrl;
    private final String m1HealthUrl;
    private final String m4FrontUrl;
    private final String m4HealthUrl;

    @Autowired
    public ModulePortal(ModuleHealthClient health, DataSource dataSource,
            @Value("${app.modules.m1-console-url:}") String m1ConsoleUrl,
            @Value("${app.modules.m1-health-url:}") String m1HealthUrl,
            @Value("${app.modules.m4-front-url:}") String m4FrontUrl,
            @Value("${app.modules.m4-health-url:}") String m4HealthUrl) {
        this(health, () -> databaseAnswers(dataSource), m1ConsoleUrl, m1HealthUrl, m4FrontUrl, m4HealthUrl);
    }

    ModulePortal(ModuleHealthClient health, BooleanSupplier m3Ready, String m1ConsoleUrl, String m1HealthUrl,
            String m4FrontUrl, String m4HealthUrl) {
        this.health = health;
        this.m3Ready = m3Ready;
        this.m1ConsoleUrl = m1ConsoleUrl;
        this.m1HealthUrl = m1HealthUrl;
        this.m4FrontUrl = m4FrontUrl;
        this.m4HealthUrl = m4HealthUrl;
    }

    /** @param m3LoginPath where the M3 entry sends the user (the M1 login flow, or the local fallback). */
    public List<Module> modules(String m3LoginPath) {
        CompletableFuture<Status> m1 = check(m1HealthUrl);
        CompletableFuture<Status> m4 = check(m4HealthUrl);
        Status m3 = m3Ready.getAsBoolean() ? Status.UP : Status.DOWN;
        return List.of(
                new Module("M1", "Identidad", "Administrá usuarios, roles y clientes de la plataforma.",
                        m1.join(), link("Ingresar M1", m1ConsoleUrl)),
                new Module("M4", "Ubicación y disponibilidad", "Simulador con mapa: estado de conductores, cercanos y rutas.",
                        m4.join(), link("Ingresar M4", m4FrontUrl)),
                new Module("M3", "Conductores y vehículos", "Administrá conductores y vehículos.",
                        m3, new Link("Ingresar M3", m3LoginPath, false)));
    }

    private CompletableFuture<Status> check(String url) {
        if (!ModuleHealthClient.isAbsoluteHttpUrl(url)) return CompletableFuture.completedFuture(Status.NOT_CONFIGURED);
        return health.isUp(url.trim()).thenApply(up -> up ? Status.UP : Status.DOWN);
    }

    /** Same rule as GET /health/ready: M3 is ready when its own database answers. */
    private static boolean databaseAnswers(DataSource dataSource) {
        try (Connection connection = dataSource.getConnection()) {
            return connection.isValid(2);
        } catch (SQLException ex) {
            return false;
        }
    }

    /** External link, or null when the URL is not an absolute http(s) URL (no broken anchors). */
    private static Link link(String label, String url) {
        return ModuleHealthClient.isAbsoluteHttpUrl(url) ? new Link(label, url.trim(), true) : null;
    }
}
