package ar.edu.utn.frre.m3.application.usecase;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.out.CurrentPrincipalPort;
import ar.edu.utn.frre.m3.application.exception.DriverAccessDeniedException;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import java.util.UUID;
public class DriverAccessService {
    private final DriverRepository drivers;
    private final CurrentPrincipalPort principal;
    public DriverAccessService(DriverRepository drivers, CurrentPrincipalPort principal) { this.drivers=drivers; this.principal=principal; }
    public String actor() { return principal.getSubject().orElseThrow(() -> new DriverAccessDeniedException("Se requiere una identidad autenticada.")); }
    public boolean operator() { return principal.hasRole("OPERATOR") || principal.hasRole("OPERADOR") || principal.hasRole("ADMIN") || principal.hasRole("ADMINISTRADOR"); }
    public void requireOperator() { actor(); if (!operator()) throw new DriverAccessDeniedException("Se requiere rol de operador o administrador."); }
    public Driver driver(UUID id) {
        String subject=actor();
        Driver d=drivers.findById(id).orElseThrow(() -> new DriverNotFoundException(id));
        if (!operator() && !isSelf(d,subject)) throw new DriverAccessDeniedException("No tenés permiso para acceder a este conductor.");
        return d;
    }
    public void own(UUID id) {
        Driver d=driver(id);
        if(!isSelf(d,actor())) throw new DriverAccessDeniedException("La operación corresponde al propio conductor.");
    }
    public java.util.Optional<String> subjectIfPresent() { return principal.getSubject(); }
    public boolean isDriverClaimPresent() { return principal.claim("id_conductor").isPresent(); }
    public UUID operatorId() {
        var claimed = principal.claim("id_operador");
        if (claimed.isPresent()) {
            UUID parsed = parseUuidOrNull(claimed.get());
            if (parsed != null) return parsed;
        }
        return principal.getSubject().map(DriverAccessService::parseUuidOrNull).orElse(null);
    }
    private static UUID parseUuidOrNull(String value) {
        if (value == null || value.isBlank()) return null;
        try { return UUID.fromString(value.trim()); }
        catch (IllegalArgumentException ex) { return null; }
    }
    /**
     * Contrato M3 2.0.0: el token del rol conductor trae el claim {@code id_conductor}. Si viene, decide sólo él;
     * si no viene, se usa el sujeto del token ({@code identity_subject}), como antes.
     */
    private boolean isSelf(Driver d,String subject) {
        var claimed=principal.claim("id_conductor");
        if(claimed.isPresent()) return d.getId().toString().equalsIgnoreCase(claimed.get().trim());
        return d.isOwnedBy(subject);
    }
}
