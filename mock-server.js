// Local stand-in for the Lending API described in openapi.yaml. It also serves index.html.
// Development only: quotes are kept in memory and the commission rates are made up.
//
//   node mock-server.js        then open http://localhost:8080 and use the key "demo-key"
//
// Valid applications fail at random with a 500 error, about 3 times in 10 (SERVER_ERROR_RATE).
// A loan amount of exactly 500 always does, for trying out the error display.
// If you change PORT, change the api-base-url in index.html to match.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const PORT = process.env.PORT || 8080;
const API_KEY = process.env.API_KEY || 'demo-key';
const RATES = { LOW: 1.5, MEDIUM: 2.5, HIGH: 3.5 };
const SERVER_ERROR_RATE = Number(process.env.SERVER_ERROR_RATE ?? 0.3);
const SERVER_ERROR_STATUSES = ['ACCEPTED', 'SUBMITTED', 'PROCESSING'];
const SUCCESS_STATUSES = ['PROCESSING', 'APPROVED'];
const MIN_LOAN = 100;
const MAX_LOAN = 1000000;
const LOAN_AMOUNT_ERROR = 'loanAmount must be a valid currency amount from $100 to $1,000,000, with at most two decimal places';
const MIN_TERM = 3;
const MAX_TERM = 360;
const LOAN_TERM_ERROR = 'loanTermInMonths must be an integer from 3 to 360';
const BASE = '/v1/lending/applications';

const quotes = new Map();

const pickRandom = (items) => items[Math.floor(Math.random() * items.length)];

function send(res, httpStatus, body) {
  res.writeHead(httpStatus, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

// A number within the loan limits that has at most two decimal places.
function isValidLoanAmount(amount) {
  return typeof amount === 'number' && amount >= MIN_LOAN && amount <= MAX_LOAN && Number(amount.toFixed(2)) === amount;
}

function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Request body must be a JSON object';
  const { loanAmount, loanTermInMonths, riskBand, ...unknown } = body;
  if (!isValidLoanAmount(loanAmount)) return LOAN_AMOUNT_ERROR;
  if (!Number.isInteger(loanTermInMonths) || loanTermInMonths < MIN_TERM || loanTermInMonths > MAX_TERM) return LOAN_TERM_ERROR;
  if (Object.keys(unknown).length) return `Unknown field: ${Object.keys(unknown)[0]}`;
  if (typeof riskBand !== 'string' || !Object.hasOwn(RATES, riskBand)) return 'riskBand must be one of LOW, MEDIUM, HIGH';
  return null;
}

// Client errors never become a quote, so they have no quoteId and are not listed.
function reject(res, httpStatus, code, description) {
  send(res, httpStatus, { code, status: 'REJECTED', description });
}

async function createQuote(req, res) {
  let body;
  try {
    let text = '';
    for await (const chunk of req.setEncoding('utf8')) text += chunk;
    body = JSON.parse(text);
  } catch {
    return reject(res, 400, 4000, 'Request body must be valid JSON');
  }
  const problem = validate(body);
  if (problem) return reject(res, 400, 4000, problem);

  const quoteId = randomUUID();
  if (body.loanAmount === 500 || Math.random() < SERVER_ERROR_RATE) {
    // The error can strike at any of these stages. The quote is still listed, without a commission.
    const status = pickRandom(SERVER_ERROR_STATUSES);
    quotes.set(quoteId, { quoteId, ...body, status });
    return send(res, 500, {
      quoteId, code: 5000, status, description: 'An unexpected error occurred while calculating the commission',
    });
  }

  const commissionRate = RATES[body.riskBand];
  const totalCommission = Math.round(body.loanAmount * commissionRate) / 100;
  const status = pickRandom(SUCCESS_STATUSES);
  quotes.set(quoteId, { quoteId, ...body, commissionRate, totalCommission, status });
  send(res, 201, { quoteId, commissionRate, totalCommission, status });
}

const server = http.createServer((req, res) => {
  const pathname = req.url.split('?')[0];

  // Lets index.html call this server when it is opened directly as a file.
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'api-key, content-type',
    });
    return res.end();
  }

  if (req.method === 'GET' && pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
  }

  const isCreate = req.method === 'POST';
  if (pathname !== BASE || !(isCreate || req.method === 'GET')) {
    return send(res, 404, { code: 4041, description: 'No such endpoint' });
  }

  if (req.headers['api-key'] !== API_KEY) {
    const description = 'The api-key header is missing or invalid';
    return isCreate ? reject(res, 401, 4010, description) : send(res, 401, { code: 4010, description });
  }
  if (isCreate) return createQuote(req, res);
  send(res, 200, { quotes: [...quotes.values()].reverse() });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Lending API mock running at http://localhost:${PORT} (api-key: ${API_KEY})`);
});
