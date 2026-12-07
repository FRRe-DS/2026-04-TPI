package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.adapter.security.RoleNavigation;
import ar.edu.utn.frre.m3.application.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.application.port.in.GetMyDriverProfileUseCase;
import ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.core.Authentication;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.bind.annotation.ModelAttribute;

/** Adds role-aware navigation flags to every Thymeleaf web view. */
@ControllerAdvice
public class UiNavigationModelAdvice {
    @org.springframework.beans.factory.annotation.Value("${m3.defensa:false}")
    private boolean defense;
    private final RoleNavigation navigation;
    private final ObjectProvider<GetMyDriverProfileUseCase> getMyDriverProfile;
    private final ObjectProvider<DriverWorkspaceService> workspace;

    public UiNavigationModelAdvice(ObjectProvider<RoleNavigation> navigation,
                                   ObjectProvider<GetMyDriverProfileUseCase> getMyDriverProfile,
                                   ObjectProvider<DriverWorkspaceService> workspace) {
        this.navigation = navigation.getIfAvailable(RoleNavigation::new);
        this.getMyDriverProfile = getMyDriverProfile;
        this.workspace = workspace;
    }

    @ModelAttribute
    public void addNavigation(Model model, Authentication authentication) {
        model.addAttribute("defense", defense);
        boolean hasDriverRole = navigation.hasDriverRole(authentication);
        boolean hasOperatorRole = navigation.hasOperatorRole(authentication);
        model.addAttribute("hasDriverRole", hasDriverRole);
        model.addAttribute("hasOperatorRole", hasOperatorRole);
        model.addAttribute("showCreateProfile", hasDriverRole && !hasDriverProfile());
        model.addAttribute("homePath", navigation.landingPath(authentication));
        model.addAttribute("pendingReviews", hasOperatorRole ? pendingReviews() : 0L);
        model.addAttribute("sessionUser", sessionUser(authentication));
        model.addAttribute("sessionRole", hasOperatorRole && !hasDriverRole ? "Operador"
                : hasDriverRole ? "Conductor" : "");
    }

    /** Drivers waiting for the operator (pending or observed), for the sidebar badge. */
    private long pendingReviews() {
        DriverWorkspaceService service = workspace.getIfAvailable();
        if (service == null) {
            return 0;
        }
        try {
            return service.allDrivers().stream()
                    .filter(driver -> OperatorDriverListViewModel.needsReview(driver.getQualificationStatus()))
                    .count();
        } catch (RuntimeException ignored) {
            return 0; // the badge is a hint: it must never break the page
        }
    }

    /**
     * A readable name for the sidebar: the M1 username, full name or email when the token carries one. The login only
     * asks for the "openid" scope, so the subject is often a bare UUID: that is not shown (the role label is enough).
     */
    static String sessionUser(Authentication authentication) {
        if (authentication == null || !authentication.isAuthenticated()) {
            return "";
        }
        if (authentication.getPrincipal() instanceof OidcUser oidc) {
            for (String candidate : new String[]{oidc.getPreferredUsername(), oidc.getFullName(), oidc.getEmail()}) {
                if (candidate != null && !candidate.isBlank()) {
                    return candidate;
                }
            }
        }
        String name = authentication.getName();
        return name == null || UUID_LIKE.matcher(name).matches() ? "" : name;
    }

    private static final java.util.regex.Pattern UUID_LIKE =
            java.util.regex.Pattern.compile("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    private boolean hasDriverProfile() {
        GetMyDriverProfileUseCase useCase = getMyDriverProfile.getIfAvailable();
        if (useCase == null) {
            return false;
        }
        try {
            useCase.getMyDriverProfile();
            return true;
        } catch (DriverNotFoundException ignored) {
            return false;
        }
    }
}
