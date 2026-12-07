package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.DriverAccessDeniedException;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.out.CurrentPrincipalPort;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/**
 * Contrato M3 2.0.0: el token del rol conductor trae el claim {@code id_conductor}; si pide datos de otro
 * conductor recibe 403. Sin ese claim se sigue usando el sujeto del token ({@code identity_subject}).
 */
class DriverAccessServiceTest {

    UUID anaId = UUID.randomUUID();
    DriverRepository drivers; CurrentPrincipalPort principal; DriverAccessService access;

    @BeforeEach
    void setUp() {
        drivers = mock(DriverRepository.class); principal = mock(CurrentPrincipalPort.class);
        access = new DriverAccessService(drivers, principal);
        when(drivers.findById(anaId)).thenReturn(Optional.of(
                new Driver(anaId, "ana-sub", "Ana", QualificationStatus.APPROVED, 1, Instant.EPOCH, Instant.EPOCH)));
        when(principal.hasRole(anyString())).thenAnswer(c -> "CONDUCTOR".equals(c.getArgument(0)));
        when(principal.claim(anyString())).thenReturn(Optional.empty());
    }

    @Test @DisplayName("Claim id_conductor igual al id: accede aunque el sujeto sea otro")
    void claimIdConductorGrantsAccessEvenIfSubjectDiffers() {
        when(principal.getSubject()).thenReturn(Optional.of("otro-sub"));
        when(principal.claim("id_conductor")).thenReturn(Optional.of(anaId.toString()));
        assertEquals(anaId, access.driver(anaId).getId());
        assertDoesNotThrow(() -> access.own(anaId));
    }

    @Test @DisplayName("Claim id_conductor de otro conductor: 403 aunque el sujeto coincida")
    void claimIdConductorOfAnotherDriverIsDenied() {
        when(principal.getSubject()).thenReturn(Optional.of("ana-sub"));
        when(principal.claim("id_conductor")).thenReturn(Optional.of(UUID.randomUUID().toString()));
        assertThrows(DriverAccessDeniedException.class, () -> access.driver(anaId));
        assertThrows(DriverAccessDeniedException.class, () -> access.own(anaId));
    }

    @Test @DisplayName("Sin claim: se usa el sujeto del token, como antes")
    void withoutClaimTheSubjectDecides() {
        when(principal.getSubject()).thenReturn(Optional.of("ana-sub"));
        assertEquals(anaId, access.driver(anaId).getId());
        when(principal.getSubject()).thenReturn(Optional.of("otro-sub"));
        assertThrows(DriverAccessDeniedException.class, () -> access.driver(anaId));
    }

    @Test @DisplayName("Un operador ignora el claim id_conductor")
    void operatorIgnoresIdConductorClaim() {
        when(principal.getSubject()).thenReturn(Optional.of("laura"));
        when(principal.hasRole(anyString())).thenAnswer(c -> "OPERATOR".equals(c.getArgument(0)));
        when(principal.claim("id_conductor")).thenReturn(Optional.of(UUID.randomUUID().toString()));
        assertEquals(anaId, access.driver(anaId).getId());
    }
}
