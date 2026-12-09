/**
 * Embedded Payments Processing Application
 *
 * This Express application demonstrates embedded payments processing with fee splitting
 * using the Global Payments SDK. It charges the single use token from Hosted Fields, validates seller
 * information, and processes payments with automatic fee split calculation.
 */

import express from 'express';
import * as dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { readFileSync } from 'fs';
import {
    ServicesContainer,
    GpApiConfig,
    Address,
    CreditCardData,
    ApiError,
    Channel,
    Environment,
    GpApiService
} from 'globalpayments-api';
import multer from 'multer';
import SellerManager from './lib/SellerManager.js';
import SplitCalculator from './lib/SplitCalculator.js';

// Load environment variables from .env file
dotenv.config();

/**
 * Initialize Express application with necessary middleware
 */
const app = express();
const port = process.env.PORT || 8000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Configure multer for multipart/form-data parsing
const upload = multer();

// Configure Global Payments SDK with credentials and settings
const config = new GpApiConfig();
config.appId = process.env.GP_APP_ID;
config.appKey = process.env.GP_APP_KEY;
config.environment = process.env.GP_API_ENVIRONMENT === 'PRODUCTION'
    ? 'production'
    : 'test';
config.channel = Channel.CardNotPresent;
config.country = 'US';
ServicesContainer.configureService(config);

/**
 * Utility function to sanitize postal code
 */
/**
 * Access token for Hosted Fields
 *
 * The page tokenizes the card in the Global Payments iframes, so the card
 * number, expiry and CVV never reach this server. This token can only create
 * a single use payment token.
 */
app.post('/get-access-token', async (req, res) => {
    try {
        const tokenConfig = new GpApiConfig();
        tokenConfig.appId = process.env.GP_APP_ID;
        tokenConfig.appKey = process.env.GP_APP_KEY;
        tokenConfig.environment = config.environment;
        tokenConfig.channel = Channel.CardNotPresent;
        tokenConfig.country = 'US';
        tokenConfig.permissions = ['PMT_POST_Create_Single'];
        tokenConfig.secondsToExpire = 600;

        const accessToken = await GpApiService.generateTransactionKey(tokenConfig);

        res.json({
            success: true,
            token: accessToken.accessToken,
            environment: config.environment === 'production' ? 'production' : 'sandbox'
        });
    } catch (error) {
        console.error('Access token error:', error);
        res.status(500).json({
            success: false,
            message: 'Could not create the access token'
        });
    }
});

const sanitizePostalCode = (postalCode) => {
    if (!postalCode) return '';
    return postalCode.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 10);
};

/**
 * Embedded payments processing endpoint with fee splitting
 */
app.post('/process-embedded-payments-payment', upload.none(), async (req, res) => {
    try {
        const {
            payment_token,
            billing_zip,
            amount,
            seller_id,
            platform_fee_rate
        } = req.body;

        // Validate required fields
        if (!payment_token || !billing_zip || !amount || !seller_id) {
            return res.status(400).json({
                success: false,
                message: 'Missing required fields'
            });
        }

        const amountNum = parseFloat(amount);
        if (amountNum < 0.50) {
            return res.status(400).json({
                success: false,
                message: 'Amount must be at least $0.50'
            });
        }

        // Validate seller
        if (!SellerManager.isValidSeller(seller_id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid seller selected'
            });
        }

        const seller = SellerManager.getSellerById(seller_id);
        const platformFeeRate = Number(platform_fee_rate || process.env.PLATFORM_FEE_RATE || 10);
        if (!Number.isFinite(platformFeeRate) || platformFeeRate < 5 || platformFeeRate > 25) {
            return res.status(400).json({
                success: false,
                message: 'Platform fee must be between 5% and 25%'
            });
        }

        // Calculate split
        const calculator = new SplitCalculator(platformFeeRate);
        const splitDetails = calculator.calculateSplit(amountNum);
        splitDetails.sellerId = seller_id;
        splitDetails.sellerName = seller.name;

        // Charge the single use token the Hosted Fields created
        const card = new CreditCardData();
        card.token = payment_token;

        const address = new Address();
        address.postalCode = sanitizePostalCode(billing_zip);

        // Process payment
        const response = await card.charge(amountNum)
            .withAllowDuplicates(true)
            .withCurrency('USD')
            .withAddress(address)
            .execute();

        if (!response || (response.responseCode !== '00' && response.responseCode !== 'SUCCESS')) {
            return res.status(400).json({
                success: false,
                message: 'Payment processing failed',
                error: {
                    code: 'PAYMENT_DECLINED',
                    details: response?.responseMessage || 'Transaction declined'
                }
            });
        }

        res.json({
            success: true,
            message: `Payment successful! Transaction ID: ${response.transactionId}`,
            data: {
                transactionId: response.transactionId,
                amount: amountNum,
                currency: 'USD',
                splitDetails
            }
        });
    } catch (error) {
        if (error instanceof ApiError || error.name === 'ApiError') {
            return res.status(400).json({
                success: false,
                message: 'Payment processing failed',
                error: {
                    code: 'API_ERROR',
                    details: error.message
                }
            });
        }

        res.status(500).json({
            success: false,
            message: 'Internal server error',
            error: {
                code: 'SERVER_ERROR',
                details: error.message
            }
        });
    }
});

// Serve only the frontend page, never the server's own files
const indexHtml = readFileSync(path.join(__dirname, 'index.html'), 'utf8');
app.get(['/', '/index.html'], (req, res) => {
    res.type('html').send(indexHtml);
});

// A bad multipart body gets a JSON 400 instead of Express's error page with the stack trace
app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        return res.status(400).json({ success: false, message: 'Invalid form data' });
    }
    next(err);
});

// Start the server
app.listen(port, '0.0.0.0', () => {
    console.log(`Server running at http://localhost:${port}`);
});
