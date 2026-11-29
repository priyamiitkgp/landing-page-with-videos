/**
 * Netlify Function: POST /.netlify/functions/razorpay-webhook
 * Verifies Razorpay HMAC-SHA256 webhook signature on `payment.captured`
 * and forwards enrollment payload to ENROLLMENT_WEBHOOK_URL if configured.
 */

const crypto = require('crypto');

const DEFAULT_COURSE_ID = '40017';
const COURSE_AMOUNT_INR = 1999;

function getHeaderCaseInsensitive(headers, name) {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return v || '';
    }
  }
  return '';
}

function verifySignature(rawBody, receivedSignature, secret) {
  if (!receivedSignature || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const receivedBuf = Buffer.from(receivedSignature, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');

  if (receivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Method Not Allowed' })
    };
  }

  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('Missing RAZORPAY_WEBHOOK_SECRET env var.');
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Webhook secret not configured.' })
    };
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body || '', 'base64').toString('utf8')
    : (event.body || '');

  const signature = getHeaderCaseInsensitive(event.headers, 'x-razorpay-signature');

  if (!verifySignature(rawBody, signature, webhookSecret)) {
    console.warn('Rejected Razorpay webhook: invalid signature.');
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Invalid webhook signature.' })
    };
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Invalid JSON payload.' })
    };
  }

  // Only process payment.captured; acknowledge all other events cleanly with 200
  if (body.event !== 'payment.captured') {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ received: true, ignored_event: body.event || 'unknown' })
    };
  }

  const payment = (body.payload && body.payload.payment && body.payload.payment.entity) || {};
  const notes = payment.notes || {};

  // Ignore payments from FreshLearn or other checkouts sharing this Razorpay account
  if (notes.source !== 'netlify_v2') {
    console.log('Ignoring non-netlify_v2 payment:', payment.id || 'unknown', 'source:', notes.source || 'none');
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ received: true, ignored_source: notes.source || 'other' })
    };
  }

  const enrollmentPayload = {
    name: notes.name || '',
    email: notes.email || payment.email || '',
    phone: notes.phone || payment.contact || '',
    course_id: notes.course_id || DEFAULT_COURSE_ID,
    payment_id: payment.id || '',
    amount: payment.amount ? Math.round(payment.amount / 100) : COURSE_AMOUNT_INR
  };

  const enrollmentWebhookUrl = process.env.ENROLLMENT_WEBHOOK_URL;
  if (enrollmentWebhookUrl) {
    try {
      const forwardRes = await fetch(enrollmentWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enrollmentPayload)
      });

      if (!forwardRes.ok) {
        const text = await forwardRes.text().catch(() => '');
        console.error('ENROLLMENT_WEBHOOK_URL returned non-2xx:', forwardRes.status, text);
      } else {
        console.log('Forwarded enrollment webhook for payment:', enrollmentPayload.payment_id);
      }
    } catch (err) {
      console.error('Failed forwarding to ENROLLMENT_WEBHOOK_URL:', err);
    }
  } else {
    console.log('Payment captured (ENROLLMENT_WEBHOOK_URL not set):', enrollmentPayload);
  }

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ received: true, payment_id: enrollmentPayload.payment_id })
  };
};
