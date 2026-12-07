package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.adapter.security.DevelopmentMode;
import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService;
import ar.edu.utn.frre.m3.domain.AvailabilityIntent;
import ar.edu.utn.frre.m3.domain.Driver;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class M4DemoControllerTest {
    @Test void panelUsesTheLoggedInDriverAndTheLastPosition() {
        var workspace = mock(DriverWorkspaceService.class);
        var locations = mock(LocationSimulationService.class);
        var driver = mock(Driver.class);
        var drivers = mock(DriverRepository.class);
        var intent = mock(AvailabilityIntent.class);
        UUID id = UUID.randomUUID();
        when(workspace.current()).thenReturn(driver);
        when(driver.getId()).thenReturn(id);
        when(driver.getDisplayName()).thenReturn("Conductor de prueba");
        when(workspace.availability(id)).thenReturn(intent);
        when(intent.isConnected()).thenReturn(true);
        when(intent.effectiveAvailable()).thenReturn(true);
        when(locations.currentLocation(id)).thenReturn(new LocationSimulationService.LocationSnapshot(
                id, -27.45, -58.98, OffsetDateTime.now(), true));
        var controller = new M4DemoController(workspace, locations, drivers, mock(DevelopmentMode.class),
                mock(ar.edu.utn.frre.m3.adapter.integration.ServiceTokenProvider.class), "", "", "clave-interna");

        var view = controller.driver().getBody();
        assertNotNull(view);
        assertEquals(id, view.id());
        assertTrue(view.connected());
        assertTrue(view.available());
        assertEquals(-27.45, view.latitude());
        assertTrue(view.synced());
        assertEquals(403, controller.token("clave-incorrecta", "").getStatusCode().value());
        when(drivers.findById(id)).thenReturn(java.util.Optional.of(driver));
        assertEquals(403, controller.token("clave-interna", "/api/v1/conductores/" + id + "/ubicacion")
                .getStatusCode().value());
    }
}
