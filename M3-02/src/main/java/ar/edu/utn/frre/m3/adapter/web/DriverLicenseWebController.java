package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.application.usecase.RegisterDriverLicenseCommand;
import ar.edu.utn.frre.m3.application.usecase.RegisterDriverLicenseUseCase;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.VersionMismatchException;
import jakarta.validation.Valid;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.UUID;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.validation.BindingResult;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;

/** Muestra el historial y permite registrar licencias del conductor. */
@Controller
public class DriverLicenseWebController {
    private static final ZoneId ARGENTINA = ZoneId.of("America/Argentina/Buenos_Aires");
    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm");
    private final RegisterDriverLicenseUseCase licenses;

    public DriverLicenseWebController(RegisterDriverLicenseUseCase licenses) {
        this.licenses = licenses;
    }

    /* esto son los endpoint adonde ingresa con un  metodo http get*/
    @GetMapping("/ui/drivers/{driverId}/documents")
    public String page(@PathVariable UUID driverId, Model model) {
        if (!model.containsAttribute("form")) {
            DriverLicenseForm form = new DriverLicenseForm();
            // La versión permite detectar cambios hechos por otra persona.
            form.setExpectedVersion(licenses.driver(driverId).getVersion());
            model.addAttribute("form", form);
        }
        populate(driverId, model);
        return "driver-documents";
    }

    // Spring reúne los datos enviados en DriverLicenseForm: número, fechas, servicios y versión.
    // @Valid aplica primero las validaciones declaradas en el formulario.
    @PostMapping("/ui/drivers/{driverId}/documents")
    public String submit(@PathVariable UUID driverId,
            @Valid @ModelAttribute("form") DriverLicenseForm form,
            BindingResult errors, Model model, RedirectAttributes redirect) {
        // Si un campo ya tiene un error, evitamos agregarle otro por el mismo dato.
        if (!errors.hasFieldErrors("documentNumber")
                && !DocumentInputValidator.validNumber(form.getDocumentNumber())) {
            errors.rejectValue("documentNumber", "format", "Ingresá de 3 a 80 caracteres, con al menos un número; "
                    + "podés usar letras, espacios, puntos, guiones y barras.");
        }
        if (!errors.hasFieldErrors("issuedAt")
                && !DocumentInputValidator.validIssueDate(form.getIssuedAt(), LocalDate.now(ARGENTINA))) {
            errors.rejectValue("issuedAt", "future", "La fecha de emisión no puede ser futura.");
        }
        if (!errors.hasFieldErrors("issuedAt") && !errors.hasFieldErrors("validUntil")
                && !DocumentInputValidator.validPeriod(form.getIssuedAt(), form.getValidUntil())) {
            errors.rejectValue("validUntil", "period", "El vencimiento debe ser posterior a la emisión.");
        }
        if (!errors.hasErrors()) {
            try {
                Instant issuedAt = form.getIssuedAt().atStartOfDay(ARGENTINA).toInstant();
                // El vencimiento incluye el día elegido; se guarda el inicio del día siguiente.
                Instant validUntil = form.getValidUntil().plusDays(1).atStartOfDay(ARGENTINA).toInstant();
                /*Es el objeto que toma los datos ya validados del DriverLicenseForm y los prepara para enviarlos 
                al caso de uso licenses.register().” */
                licenses.register(new RegisterDriverLicenseCommand(driverId, form.getDocumentNumber(),
                        issuedAt, validUntil, form.getServiceTypes(), null, form.getExpectedVersion()));
            } catch (VersionMismatchException ex) {
                errors.reject("version", "Los datos cambiaron. Actualizá la página y volvé a enviar.");
            } catch (DomainValidationException ex) {
                errors.reject("domain", ex.getMessage());
            }
        }
        if (errors.hasErrors()) {
            // Conserva lo ingresado y vuelve a cargar los datos necesarios para mostrar la página.
            populate(driverId, model);
            return "driver-documents";
        }
        redirect.addFlashAttribute("success", "Licencia registrada. Quedó pendiente de revisión.");
        return "redirect:/ui/drivers/" + driverId + "/documents";
    }

    private void populate(UUID driverId, Model model) {
        model.addAttribute("driver", licenses.driver(driverId));
        model.addAttribute("today", LocalDate.now(ARGENTINA));
        // Prepara el historial con las fechas en horario argentino.
        model.addAttribute("history", licenses.history(driverId).stream()
                .map(document -> new DocumentRow(document.getRevision(),
                        DATE_TIME.format(document.getIssuedAt().atZone(ARGENTINA)),
                        DATE_TIME.format(document.getValidUntil().atZone(ARGENTINA)),
                        document.getStatus().name(), document.isCurrent(),
                        document.getServiceTypes().toString()))
                .toList());
    }

    public record DocumentRow(int revision, String issuedAt, String validUntil,
                              String status, boolean current, String services) {}
}
