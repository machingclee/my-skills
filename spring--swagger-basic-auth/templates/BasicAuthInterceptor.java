package {{basePackage}}.common.auth.interceptor;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Lightweight HTTP Basic Authentication interceptor — no Spring Security needed.
 * <p>
 * When a request to a protected path lacks a valid {@code Authorization: Basic
 * <credentials>} header, sends {@code 401 Unauthorized} with
 * {@code WWW-Authenticate: Basic realm="..."} so browsers show their native
 * login dialog.
 * <p>
 * Credentials come from {@code app.basic-auth.username} and
 * {@code app.basic-auth.password} in {@code application.yml}.
 */
@Component
public class BasicAuthInterceptor implements HandlerInterceptor {

    private static final Logger log = LoggerFactory.getLogger(BasicAuthInterceptor.class);
    private static final String BASIC_PREFIX = "Basic ";

    private final byte[] expectedCredentials;

    public BasicAuthInterceptor(
            @Value("${app.basic-auth.username}") String username,
            @Value("${app.basic-auth.password}") String password) {
        String encoded = Base64.getEncoder()
                .encodeToString((username + ":" + password).getBytes(StandardCharsets.UTF_8));
        this.expectedCredentials = encoded.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response,
                             Object handler) throws Exception {
        // Let CORS preflight requests through — browsers don't send auth headers on OPTIONS.
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }

        String authHeader = request.getHeader(HttpHeaders.AUTHORIZATION);
        boolean authorized = false;

        if (authHeader != null
                && authHeader.regionMatches(true, 0, BASIC_PREFIX, 0, BASIC_PREFIX.length())) {
            byte[] provided = authHeader.substring(BASIC_PREFIX.length())
                    .trim()
                    .getBytes(StandardCharsets.UTF_8);
            authorized = MessageDigest.isEqual(expectedCredentials, provided);
        }

        if (!authorized) {
            log.debug("Basic auth failed for {} — sending 401 + WWW-Authenticate challenge",
                    request.getRequestURI());

            response.setHeader(HttpHeaders.WWW_AUTHENTICATE,
                    "Basic realm=\"{{appName}}\"");
            response.setStatus(HttpStatus.UNAUTHORIZED.value());
            response.setContentType("application/json");
            response.getWriter().write("""
                    {"success":false,"errorMessage":"authentication required"}""");
            return false;
        }

        return true;
    }
}
