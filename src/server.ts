console.log('[boot] server.ts: start');
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { handleIncomingMessage, verifyWebhook } from './controllers/webhook.controller';
import cronRoute from './routes/cron.route';
import emailRoute from './routes/email.route';
import loeSignedRoute from './routes/loeSigned.route';
import outboundNotifyRoute from './routes/outboundNotify.route';
import adminRoute from './routes/admin.route';
import signingRoute from './routes/signing.route';
import { claimFormRouter } from './routes/claimForm.route';
import { claimFormDeps } from './services/claimsDemo.service';
import claimSignedRoute from './routes/claimSigned.route';
import { claimLinkRouter } from './routes/shareClaim.route';
import { claimLinkDeps } from './services/claimLink.service';
console.log('[boot] server.ts: all imports resolved');

dotenv.config();
console.log('[boot] server.ts: dotenv configured');

const app = express();
// Don't announce the framework in every response (TTTFG-5935 security review, 8 Dec 2026).
app.disable('x-powered-by');
const PORT = process.env.PORT || 3001;

app.use(cors());

// Routes that need access to the raw request body for HMAC verification must
// mount BEFORE the global express.json() parser, otherwise the body stream is
// consumed before the route's own raw-body middleware sees it.
app.use('/webhook/loe-signed', loeSignedRoute);
app.use('/webhook/outbound-notify', outboundNotifyRoute);
// TTTFG-5196: the signing page (its own body limits) and its claims callback (raw body, HMAC).
app.use('/sign', signingRoute);
app.use('/webhook/claim-signed', claimSignedRoute);
// TTTFG-5562: the guided claim form (its own body limits).
app.use('/claim-form', claimFormRouter(claimFormDeps));
// TTTFG-5935: the shareable claim link (ID number, SMS code, claim type, policy, then the guided form). Its own small
// form bodies; off until CLAIMS_CLAIM_LINK is set. Express mounts on path segments, so /claim-form isn't matched here.
app.use('/claim', claimLinkRouter(claimLinkDeps));

app.use(express.json());

app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/webhook', verifyWebhook);
app.post('/webhook', handleIncomingMessage);

app.use('/api/cron', cronRoute);
app.use('/admin', adminRoute);
app.use('/webhook/email', emailRoute);

const server = app.listen(PORT, () => {
    console.log(`🚀 TTT WhatsApp Tax Bot server running on port ${PORT}`);
    console.log(`📱 Webhook endpoint: http://localhost:${PORT}/webhook`);
    console.log(`📧 Email webhook:   http://localhost:${PORT}/webhook/email`);
});

process.on('SIGTERM', () => server.close());
process.on('SIGINT', () => server.close());
