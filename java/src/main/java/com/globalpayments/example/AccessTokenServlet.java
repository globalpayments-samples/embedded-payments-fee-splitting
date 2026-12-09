package com.globalpayments.example;

import com.global.api.entities.enums.Channel;
import com.global.api.entities.enums.Environment;
import com.global.api.entities.gpApi.entities.AccessTokenInfo;
import com.global.api.serviceConfigs.GpApiConfig;
import com.global.api.services.GpApiService;
import io.github.cdimascio.dotenv.Dotenv;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import java.io.IOException;
import org.json.JSONObject;

/**
 * Access Token for Hosted Fields
 *
 * Returns a short lived GP API access token that can only create a single use
 * payment token. The page passes it to globalpayments.js, which tokenizes the
 * card inside the Global Payments iframes, so the card number, expiry and CVV
 * never reach this server.
 *
 * @author Global Payments
 * @version 1.0
 */
@WebServlet(urlPatterns = {"/get-access-token"})
public class AccessTokenServlet extends HttpServlet {

    private static final long serialVersionUID = 1L;

    // .env is optional, the variables can also come from the environment (Docker)
    private final Dotenv dotenv = Dotenv.configure().ignoreIfMissing().load();

    @Override
    protected void doPost(HttpServletRequest request, HttpServletResponse response)
            throws IOException {
        response.setContentType("application/json");

        try {
            boolean isProduction = "PRODUCTION".equals(dotenv.get("GP_API_ENVIRONMENT"));

            GpApiConfig config = new GpApiConfig();
            config.setAppId(dotenv.get("GP_APP_ID"));
            config.setAppKey(dotenv.get("GP_APP_KEY"));
            config.setEnvironment(isProduction ? Environment.PRODUCTION : Environment.TEST);
            config.setChannel(Channel.CardNotPresent);
            config.setCountry("US");
            config.setPermissions(new String[] {"PMT_POST_Create_Single"});
            config.setSecondsToExpire(600);

            AccessTokenInfo accessToken = GpApiService.generateTransactionKey(config);

            JSONObject result = new JSONObject();
            result.put("success", true);
            result.put("token", accessToken.getAccessToken());
            result.put("environment", isProduction ? "production" : "sandbox");
            response.getWriter().write(result.toString());
        } catch (Exception e) {
            System.err.println("Access token error: " + e.getMessage());
            response.setStatus(HttpServletResponse.SC_INTERNAL_SERVER_ERROR);
            response.getWriter().write("{\"success\":false,\"message\":\"Could not create the access token\"}");
        }
    }
}
