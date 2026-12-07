package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.adapter.integration.ServiceTokenProvider;
import ar.edu.utn.frre.m3.adapter.security.DevelopmentMode;
import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.OffsetDateTime;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/** Datos de la sesión de M3 para el panel local de demostración de M4. */
@RestController
@Profile("defensa")
public class M4DemoController {
    private static final Pattern LOCATION_WRITE = Pattern.compile(
            "^/api/v1/conductores/([0-9a-fA-F-]{36})/(ubicacion|estado-operativo)(?:\\?.*)?$");
    private final DriverWorkspaceService workspace;
    private final LocationSimulationService locations;
    private final DriverRepository drivers;
    private final ServiceTokenProvider tokens;
    private final ServiceTokenProvider m3Tokens;
    private final String proxySecret;

    public M4DemoController(DriverWorkspaceService workspace, LocationSimulationService locations, DriverRepository drivers, DevelopmentMode mode,
            ServiceTokenProvider m3Tokens,
            @Value("${m3.integration.token-uri:}") String tokenUri,
            @Value("${demo.m4.client-secret:}") String clientSecret,
            @Value("${demo.m4.proxy-secret:}") String proxySecret) {
        this.workspace = workspace;
        this.locations = locations;
        this.drivers = drivers;
        this.tokens = new ServiceTokenProvider(mode, tokenUri, "grupo-03", clientSecret);
        this.m3Tokens = m3Tokens;
        this.proxySecret = proxySecret;
    }

    @GetMapping("/ui/m4-demo/me")
    public ResponseEntity<DriverView> driver() {
        var driver = workspace.current();
        var intent = workspace.availability(driver.getId());
        var position = locations.currentLocation(driver.getId());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new DriverView(
                driver.getId(), driver.getDisplayName(), intent != null && intent.isConnected(),
                intent != null && intent.effectiveAvailable(), position == null ? null : position.latitude(),
                position == null ? null : position.longitude(), position == null ? null : position.recordedAt(),
                position != null && position.m4Synced()));
    }

    /** El proxy local agrega el JWT a la llamada a M4; el navegador no lo recibe. */
    @GetMapping("/ui/m4-demo/token")
    public ResponseEntity<Void> token(@RequestHeader(value = "X-Demo-Key", defaultValue = "") String key,
            @RequestHeader(value = "X-Original-URI", defaultValue = "") String originalUri) {
        workspace.current();
        if (proxySecret.isBlank() || !MessageDigest.isEqual(proxySecret.getBytes(StandardCharsets.UTF_8), key.getBytes(StandardCharsets.UTF_8))) {
            return ResponseEntity.status(403).build();
        }
        // El simulador de M4 no debe sobrescribir la ubicación de un conductor de M3.
        var write = LOCATION_WRITE.matcher(originalUri);
        if (write.matches()) {
            try {
                if (drivers.findById(UUID.fromString(write.group(1))).isPresent()) return ResponseEntity.status(403).build();
            } catch (IllegalArgumentException invalidId) {
                return ResponseEntity.status(403).build();
            }
        }
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
                .header("X-M4-Token", tokens.token(null))
                .header("X-M4-Write-Token", m3Tokens.token(null)).build();
    }

    public record DriverView(UUID id, String name, boolean connected, boolean available,
            Double latitude, Double longitude, OffsetDateTime updatedAt, boolean synced) {}
}
