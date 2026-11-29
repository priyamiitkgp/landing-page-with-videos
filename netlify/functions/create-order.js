/**
 * Netlify Function: POST /.netlify/functions/create-order
 * Creates a Razorpay Order for Inspire AI (₹1,999 = 199900 paise)
 */

const AMOUNT_PAISE = 199900;
const CURRENCY = 'INR';
const COURSE_ID = '40017';

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: CORS_HEADERS,
    body: JSON.stringify(body)
  };
}

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method Not Allowed' });
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    console.error('Missing RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET env vars.');
    return jsonResponse(500, { error: 'Payment gateway is not configured on the server.' });
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return jsonResponse(400, { error: 'Invalid JSON request body.' });
  }

  const name = String(payload.name || '').trim();
  const email = String(payload.email || '').trim().toLowerCase();
  const phone = normalizePhone(payload.phone);

  if (name.length < 2) {
    return jsonResponse(400, { error: 'Please enter your full name.' });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonResponse(400, { error: 'Please enter a valid email address.' });
  }

  if (!/^[6-9]\d{9}$/.test(phone)) {
    return jsonResponse(400, { error: 'Please enter a valid 10-digit Indian mobile number.' });
  }

  const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');

  try {
    const razorpayRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        amount: AMOUNT_PAISE,
        currency: CURRENCY,
        receipt: `inspireai_${Date.now()}`,
        notes: {
          course_id: COURSE_ID,
          name,
          email,
          phone,
          source: 'netlify_v2'
        }
      })
    });

    const orderData = await razorpayRes.json();

    if (!razorpayRes.ok || !orderData.id) {
      console.error('Razorpay order creation failed:', orderData);
      return jsonResponse(502, {
        error: (orderData.error && orderData.error.description) || 'Unable to create Razorpay order. Please try again.'
      });
    }

    return jsonResponse(200, {
      order_id: orderData.id,
      amount: AMOUNT_PAISE,
      currency: CURRENCY,
      key_id: keyId
    });
  } catch (err) {
    console.error('Unexpected error creating Razorpay order:', err);
    return jsonResponse(500, { error: 'Network error while initializing payment. Please try again.' });
  }
};
