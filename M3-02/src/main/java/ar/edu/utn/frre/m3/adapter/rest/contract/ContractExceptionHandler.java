package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.adapter.rest.DriverStateContractController;
import ar.edu.utn.frre.m3.application.exception.CalificacionDuplicadaException;
import ar.edu.utn.frre.m3.application.exception.DniDuplicadoException;
import ar.edu.utn.frre.m3.application.exception.DriverAccessDeniedException;
import ar.edu.utn.frre.m3.application.exception.DriverAlreadyExistsException;
import ar.edu.utn.frre.m3.application.exception.LicenciaVigenteRequeridaException;
import ar.edu.utn.frre.m3.application.exception.PatenteDuplicadaException;
import ar.edu.utn.frre.m3.application.exception.SolicitudDuplicadaException;
import ar.edu.utn.frre.m3.application.exception.SolicitudVencidaException;
import ar.edu.utn.frre.m3.application.exception.TransicionInvalidaException;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotQualifiedException;
import ar.edu.utn.frre.m3.domain.exception.IntegrationUnavailableException;
import ar.edu.utn.frre.m3.domain.exception.InvalidDocumentPeriodException;
import ar.edu.utn.frre.m3.domain.exception.VehicleNotFoundException;
import jakarta.servlet.http.HttpServletRequest;
import java.util.NoSuchElementException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/**
 * Traduce los errores de las operaciones del contrato M3 3.0.1 a sus códigos ({@code codigo}) y textos ({@code mensaje}).
 * Sólo atiende a los controladores del contrato; el resto de la API sigue con {@code GlobalRestExceptionHandler}.
 * Cada controlador nuevo del contrato se agrega a {@code assignableTypes}.
 */
@RestControllerAdvice(assignableTypes = {DriverStateContractController.class, SolicitudesContractController.class,
        CalificacionesContractController.class, DriverDirectoryContractController.class, ConductorContractController.class})
@Order(Ordered.HIGHEST_PRECEDENCE)
public class ContractExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ContractExceptionHandler.class);

    @ExceptionHandler({ar.edu.utn.frre.m3.application.exception.DriverNotFoundException.class,
            ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException.class})
    public ResponseEntity<ProblemDetail> driverNotFound(RuntimeException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.NOT_FOUND, "NO_ENCONTRADO", "El conductor indicado no existe.", request);
    }

    @ExceptionHandler(VehicleNotFoundException.class)
    public ResponseEntity<ProblemDetail> vehicleNotFound(VehicleNotFoundException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.NOT_FOUND, "NO_ENCONTRADO", "El vehículo indicado no existe para ese conductor.", request);
    }

    @ExceptionHandler(NoSuchElementException.class)
    public ResponseEntity<ProblemDetail> notFound(NoSuchElementException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.NOT_FOUND, "NO_ENCONTRADO", message(ex, "El recurso indicado no existe."), request);
    }

    @ExceptionHandler(DriverAccessDeniedException.class)
    public ResponseEntity<ProblemDetail> forbidden(DriverAccessDeniedException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.FORBIDDEN, "ACCESO_PROHIBIDO", message(ex, "No tenés permiso para esta operación."), request);
    }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<ProblemDetail> badRequest(Exception ex, HttpServletRequest request) {
        String mensaje = ex instanceof IllegalArgumentException ? message(ex, "La solicitud no es válida.") : "El cuerpo o los parámetros de la solicitud no son válidos.";
        return ContractProblem.of(HttpStatus.BAD_REQUEST, "SOLICITUD_INVALIDA", mensaje, request);
    }

    @ExceptionHandler(DriverNotQualifiedException.class)
    public ResponseEntity<ProblemDetail> notQualified(DriverNotQualifiedException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.UNPROCESSABLE_ENTITY, "CONDUCTOR_NO_HABILITADO",
                "El conductor debe estar habilitado y tener un vehículo activo habilitado.", request);
    }

    @ExceptionHandler(DomainValidationException.class)
    public ResponseEntity<ProblemDetail> invalidData(DomainValidationException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.UNPROCESSABLE_ENTITY, "DATOS_INVALIDOS", message(ex, "Los datos enviados no son válidos."), request);
    }

    @ExceptionHandler(TransicionInvalidaException.class)
    public ResponseEntity<ProblemDetail> invalidTransition(TransicionInvalidaException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.CONFLICT, "TRANSICION_INVALIDA", message(ex, "La transición solicitada no está permitida."), request);
    }

    @ExceptionHandler(SolicitudDuplicadaException.class)
    public ResponseEntity<ProblemDetail> duplicatedOffer(SolicitudDuplicadaException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.CONFLICT, "SOLICITUD_DUPLICADA", message(ex, "La oferta ya existe para ese conductor con otros datos."), request);
    }

    @ExceptionHandler(CalificacionDuplicadaException.class)
    public ResponseEntity<ProblemDetail> duplicatedRating(CalificacionDuplicadaException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.CONFLICT, "CALIFICACION_DUPLICADA", message(ex, "El viaje ya fue calificado con otro puntaje."), request);
    }

    @ExceptionHandler(DniDuplicadoException.class)
    public ResponseEntity<ProblemDetail> duplicatedDni(DniDuplicadoException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.CONFLICT, "DNI_DUPLICADO", message(ex, "Ya existe un conductor con ese DNI."), request);
    }

    @ExceptionHandler(PatenteDuplicadaException.class)
    public ResponseEntity<ProblemDetail> duplicatedPlate(PatenteDuplicadaException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.CONFLICT, "PATENTE_DUPLICADA", message(ex, "Ya existe un vehículo con esa patente."), request);
    }

    @ExceptionHandler(DriverAlreadyExistsException.class)
    public ResponseEntity<ProblemDetail> driverAlreadyExists(DriverAlreadyExistsException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.CONFLICT, "CONDUCTOR_EXISTENTE", message(ex, "El usuario ya tiene un conductor asociado."), request);
    }

    @ExceptionHandler(LicenciaVigenteRequeridaException.class)
    public ResponseEntity<ProblemDetail> validLicenseRequired(LicenciaVigenteRequeridaException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.UNPROCESSABLE_ENTITY, "LICENCIA_VIGENTE_REQUERIDA",
                message(ex, "El conductor no tiene una licencia vigente cargada."), request);
    }

    @ExceptionHandler(InvalidDocumentPeriodException.class)
    public ResponseEntity<ProblemDetail> invalidDocumentPeriod(InvalidDocumentPeriodException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.UNPROCESSABLE_ENTITY, "DATOS_INVALIDOS",
                "fecha_emision debe ser anterior a fecha_vencimiento.", request);
    }

    @ExceptionHandler(SolicitudVencidaException.class)
    public ResponseEntity<ProblemDetail> expired(SolicitudVencidaException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.GONE, "SOLICITUD_VENCIDA", message(ex, "La solicitud ya venció."), request);
    }

    @ExceptionHandler(IntegrationUnavailableException.class)
    public ResponseEntity<ProblemDetail> m5Unavailable(IntegrationUnavailableException ex, HttpServletRequest request) {
        return ContractProblem.of(HttpStatus.BAD_GATEWAY, "M5_NO_DISPONIBLE",
                "No se pudo confirmar la aceptación con M5; la oferta sigue PENDIENTE.", request);
    }

    @ExceptionHandler(DataAccessException.class)
    public ResponseEntity<ProblemDetail> databaseDown(DataAccessException ex, HttpServletRequest request) {
        log.error("Base de datos no disponible en una operación del contrato", ex);
        return ContractProblem.of(HttpStatus.SERVICE_UNAVAILABLE, "SERVICIO_TEMPORALMENTE_NO_DISPONIBLE",
                "El servicio no está disponible temporalmente.", request);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ProblemDetail> internal(Exception ex, HttpServletRequest request) {
        log.error("Error no controlado en una operación del contrato", ex);
        return ContractProblem.of(HttpStatus.INTERNAL_SERVER_ERROR, "ERROR_INTERNO", "Ocurrió un error interno.", request);
    }

    private static String message(Exception ex, String fallback) {
        return ex.getMessage() == null || ex.getMessage().isBlank() ? fallback : ex.getMessage();
    }
}
