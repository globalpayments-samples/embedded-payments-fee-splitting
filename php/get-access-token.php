<?php

declare(strict_types=1);

/**
 * Access Token for Hosted Fields
 *
 * Returns a short lived GP API access token that can only create a single use
 * payment token. The page passes it to globalpayments.js, which tokenizes the
 * card inside the Global Payments iframes, so the card number, expiry and CVV
 * never reach this server.
 *
 * PHP version 7.4 or higher
 *
 * @category  Payment_Processing
 * @package   GlobalPayments_EmbeddedPayments
 * @author    Global Payments
 * @license   MIT License
 * @link      https://github.com/globalpayments
 */

require_once 'vendor/autoload.php';

use Dotenv\Dotenv;
use GlobalPayments\Api\Entities\Enums\Channel;
use GlobalPayments\Api\Entities\Enums\Environment;
use GlobalPayments\Api\ServiceConfigs\Gateways\GpApiConfig;
use GlobalPayments\Api\Services\GpApiService;

ini_set('display_errors', '0');

header('Content-Type: application/json');

try {
    // .env is optional, the variables can also come from the environment (Docker)
    $dotenv = Dotenv::createImmutable(__DIR__);
    $dotenv->safeLoad();

    $isProduction = ($_ENV['GP_API_ENVIRONMENT'] ?? '') === 'PRODUCTION';

    $config = new GpApiConfig();
    $config->appId = $_ENV['GP_APP_ID'];
    $config->appKey = $_ENV['GP_APP_KEY'];
    $config->environment = $isProduction ? Environment::PRODUCTION : Environment::TEST;
    $config->channel = Channel::CardNotPresent;
    $config->country = 'US';
    $config->permissions = ['PMT_POST_Create_Single'];
    $config->secondsToExpire = 600;

    $accessToken = GpApiService::generateTransactionKey($config);

    echo json_encode([
        'success' => true,
        'token' => $accessToken->accessToken,
        'environment' => $isProduction ? 'production' : 'sandbox'
    ]);
} catch (\Throwable $e) {
    error_log('Access token error: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode([
        'success' => false,
        'message' => 'Could not create the access token'
    ]);
}
