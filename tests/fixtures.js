const { spawn } = require('node:child_process');
const path = require('node:path');
const base = require('@playwright/test');

const API_KEY = 'test-key';
const PATH = '/v1/lending/applications';
const FIRST_PORT = 8100;
const VALID = { loanAmount: 1000, loanTermInMonths: 12, riskBand: 'LOW' };

// Resolves once the server is listening, or rejects with its output if it stops first.
function waitUntilReady(server, port) {
  return new Promise((resolve, reject) => {
    let output = '';
    const onData = (chunk) => {
      output += chunk;
      if (output.includes('running at')) resolve();
    };
    server.stdout.on('data', onData);
    server.stderr.on('data', onData);
    server.once('error', reject);
    server.once('exit', () => reject(new Error(`The mock server did not start on port ${port}:\n${output}`)));
  });
}

const test = base.test.extend({
  // Random 500 errors are off unless a test sets its own rate with test.use().
  // null leaves the mock's default rate in place.
  serverErrorRate: [0, { option: true }],

  // Every test gets a new mock server, so its quote list starts empty.
  baseURL: async ({ serverErrorRate }, use, testInfo) => {
    const port = FIRST_PORT + testInfo.parallelIndex;
    const env = { ...process.env, PORT: String(port), API_KEY };
    delete env.SERVER_ERROR_RATE;
    if (serverErrorRate !== null) env.SERVER_ERROR_RATE = String(serverErrorRate);

    const server = spawn(process.execPath, [path.join(__dirname, '..', 'mock-server.js')], { env });
    const stopped = new Promise((resolve) => server.once('close', resolve));
    try {
      await waitUntilReady(server, port);
      await use(`http://127.0.0.1:${port}`);
    } finally {
      server.kill();
      await stopped;
    }
  },

  // Calls the API directly. Pass { key: null } to leave out the api-key header.
  api: async ({ request }, use) => {
    const headers = (key) => (key === null ? {} : { 'api-key': key });
    const api = {
      // A string is sent exactly as it is, so that malformed JSON can be tested.
      submit: (body, { key = API_KEY } = {}) => request.post(PATH, {
        headers: { ...headers(key), 'content-type': 'application/json' },
        data: typeof body === 'string' ? Buffer.from(body) : body,
      }),
      list: ({ key = API_KEY } = {}) => request.get(PATH, { headers: headers(key) }),
      quotes: async () => (await (await api.list()).json()).quotes,
    };
    await use(api);
  },

  // Points the page at this test's server, whatever api-base-url is set to in index.html.
  page: async ({ page, baseURL }, use) => {
    await page.route(`${baseURL}/`, async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const body = html.replace(/(<meta name="api-base-url" content=")[^"]*/, `$1${baseURL}`);
      await route.fulfill({ response, body });
    });
    await use(page);
  },
});

module.exports = { test, expect: base.expect, API_KEY, PATH, VALID };
