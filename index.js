// index.js
require('dotenv').config();
const express = require('express');
const axios = require('axios');
const base64 = require('base-64');

const app = express();
app.use(express.json());

const {
  ENVIRONMENT, // "sandbox"
  CONSUMER_KEY,
  CONSUMER_SECRET,
  PASSKEY,
  BUSINESS_SHORTCODE, // your TILL number in sandbox
  CALLBACK_URL // https://mpesa-callback-opn6.onrender.com
} = process.env;

if (!CONSUMER_KEY || !CONSUMER_SECRET || !PASSKEY || !BUSINESS_SHORTCODE || !CALLBACK_URL) {
  console.warn('Missing one or more required env vars. Set CONSUMER_KEY, CONSUMER_SECRET, PASSKEY, BUSINESS_SHORTCODE, CALLBACK_URL.');
}

// helper: get OAuth token
async function getOAuthToken() {
  const env = (ENVIRONMENT || 'sandbox').toLowerCase();
  const oauthUrl = env === 'production'
    ? 'https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials'
    : 'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials';

  const auth = Buffer.from(`${CONSUMER_KEY}:${CONSUMER_SECRET}`).toString('base64');
  try {
    const resp = await axios.get(oauthUrl, {
      headers: { Authorization: `Basic ${auth}` }
    });
    return resp.data.access_token;
  } catch (err) {
    console.error('OAuth error:', err.response ? err.response.data : err.message);
    throw err;
  }
}

// helper: build STK password
function buildPassword(shortcode, passkey, timestamp) {
  const raw = `${shortcode}${passkey}${timestamp}`;
  return Buffer.from(raw).toString('base64');
}

// helper: timestamp YYYYMMDDHHMMSS
function nowTimestamp() {
  const d = new Date();
  const YYYY = d.getFullYear();
  const MM = `${d.getMonth() + 1}`.padStart(2, '0');
  const DD = `${d.getDate()}`.padStart(2, '0');
  const hh = `${d.getHours()}`.padStart(2, '0');
  const mm = `${d.getMinutes()}`.padStart(2, '0');
  const ss = `${d.getSeconds()}`.padStart(2, '0');
  return `${YYYY}${MM}${DD}${hh}${mm}${ss}`;
}

// POST /stkpush
// body: { phone: "2547XXXXXXXX", amount: 1, accountReference: "Order123", transactionDesc: "Payment" }
app.post('/stkpush', async (req, res) => {
  try {
    const { phone, amount = 1, accountReference = 'Ref', transactionDesc = 'Payment' } = req.body;
    if (!phone) return res.status(400).json({ error: 'phone is required (format 2547XXXXXXXX)' });

    const accessToken = await getOAuthToken();
    const timestamp = nowTimestamp();
    const password = buildPassword(BUSINESS_SHORTCODE, PASSKEY, timestamp);

    const env = (ENVIRONMENT || 'sandbox').toLowerCase();
    const stkUrl = env === 'production'
      ? 'https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest'
      : 'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest';

    const payload = {
      "BusinessShortCode": BUSINESS_SHORTCODE,
      "Password": password,
      "Timestamp": timestamp,
      "TransactionType": "CustomerPayBillOnline", // for till/paybill usually CustomerPayBillOnline
      "Amount": amount,
      "PartyA": phone,                // customer phone
      "PartyB": BUSINESS_SHORTCODE,   // till/paybill
      "PhoneNumber": phone,
      "CallBackURL": CALLBACK_URL,
      "AccountReference": accountReference,
      "TransactionDesc": transactionDesc
    };

    const resp = await axios.post(stkUrl, payload, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      timeout: 20000
    });

    // return Safaricom's response to the frontend
    return res.json({ success: true, data: resp.data });
  } catch (err) {
    console.error('STK push error:', err.response ? err.response.data : err.message);
    const message = err.response && err.response.data ? err.response.data : { message: err.message };
    return res.status(500).json({ success: false, error: message });
  }
});

// Callback endpoint for Safaricom to call (you already have https://mpesa-callback-opn6.onrender.com)
// If you deploy this app to Render, set CALLBACK_URL env to point to your /callback route on your Render app.
// But since you already have a callback URL, you can either:
//  - continue using your existing callback, or
//  - set this app's CALLBACK_URL to your existing one so sandbox posts there.
// The callback below accepts Safaricom's request and returns 200.
app.post('/callback', (req, res) => {
  // Safaricom sends JSON - log it and respond quickly with 200
  console.log('MPESA Callback received:', JSON.stringify(req.body, null, 2));
  // IMPORTANT: Safaricom expects 200 OK; you may also return JSON result if required by your test harness.
  res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });
});

// Optional root for health
app.get('/', (req, res) => res.send('MPESA STK Push Server (Sandbox)'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

