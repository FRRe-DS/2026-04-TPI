package ar.edu.utn.frre.m3.adapter.rest.contract;

import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;

/**
 * Error de una operación del contrato M3 2.0.0: {@code application/problem+json} (RFC 9457, exigido por AGENTS.md)
 * con los miembros {@code codigo} y {@code mensaje} del esquema {@code Error} del contrato.
 */
public final class ContractProblem {

    private ContractProblem() {}

    public static ResponseEntity<ProblemDetail> of(HttpStatus status, String codigo, String mensaje, HttpServletRequest request) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, mensaje);
        problem.setTitle(status.getReasonPhrase());
        problem.setInstance(URI.create(request.getRequestURI()));
        problem.setProperty("codigo", codigo);
        problem.setProperty("mensaje", mensaje);
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(problem);
    }
}
