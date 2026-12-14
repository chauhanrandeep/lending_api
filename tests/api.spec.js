const { test, expect, PATH, VALID } = require('./fixtures');

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const AMOUNT_ERROR = 'loanAmount must be a valid currency amount from $100 to $1,000,000, with at most two decimal places';
const TERM_ERROR = 'loanTermInMonths must be an integer from 3 to 360';
const BAND_ERROR = 'riskBand must be one of LOW, MEDIUM, HIGH';
const KEY_ERROR = 'The api-key header is missing or invalid';

// The application without one of its fields.
const without = (field) => Object.fromEntries(Object.entries(VALID).filter(([name]) => name !== field));

test.describe('successful applications', () => {
  for (const { riskBand, commissionRate, totalCommission } of [
    { riskBand: 'LOW', commissionRate: 1.5, totalCommission: 375 },
    { riskBand: 'MEDIUM', commissionRate: 2.5, totalCommission: 625 },
    { riskBand: 'HIGH', commissionRate: 3.5, totalCommission: 875 },
  ]) {
    test(`${riskBand} risk returns a ${commissionRate}% commission and is listed`, async ({ api }) => {
      const application = { loanAmount: 25000, loanTermInMonths: 36, riskBand };
      const response = await api.submit(application);
      expect(response.status()).toBe(201);

      const quote = await response.json();
      expect(quote).toEqual({
        quoteId: expect.stringMatching(UUID),
        commissionRate,
        totalCommission,
        status: expect.stringMatching(/^(PROCESSING|APPROVED)$/),
      });
      expect(await api.quotes()).toEqual([{ ...application, ...quote }]);
    });
  }

  test('the status is only ever PROCESSING or APPROVED', async ({ api }) => {
    const statuses = new Set();
    for (let i = 0; i < 60; i++) statuses.add((await (await api.submit(VALID)).json()).status);
    expect([...statuses].sort()).toEqual(['APPROVED', 'PROCESSING']);
  });

  for (const change of [
    { loanAmount: 100 },
    { loanAmount: 100.01 },
    { loanAmount: 999999.99 },
    { loanAmount: 1000000 },
    { loanTermInMonths: 3 },
    { loanTermInMonths: 360 },
  ]) {
    test(`accepts ${JSON.stringify(change)}`, async ({ api }) => {
      expect((await api.submit({ ...VALID, ...change })).status()).toBe(201);
    });
  }
});

test.describe('rejected applications', () => {
  for (const { name, body, description } of [
    { name: 'amount below 100', body: { ...VALID, loanAmount: 99.99 }, description: AMOUNT_ERROR },
    { name: 'amount above 1,000,000', body: { ...VALID, loanAmount: 1000000.01 }, description: AMOUNT_ERROR },
    { name: 'amount with three decimal places', body: { ...VALID, loanAmount: 250.555 }, description: AMOUNT_ERROR },
    { name: 'negative amount', body: { ...VALID, loanAmount: -1000 }, description: AMOUNT_ERROR },
    { name: 'amount sent as text', body: { ...VALID, loanAmount: '1000' }, description: AMOUNT_ERROR },
    { name: 'missing amount', body: without('loanAmount'), description: AMOUNT_ERROR },
    { name: 'term below 3', body: { ...VALID, loanTermInMonths: 2 }, description: TERM_ERROR },
    { name: 'term above 360', body: { ...VALID, loanTermInMonths: 361 }, description: TERM_ERROR },
    { name: 'term that is not whole', body: { ...VALID, loanTermInMonths: 12.5 }, description: TERM_ERROR },
    { name: 'term sent as text', body: { ...VALID, loanTermInMonths: '12' }, description: TERM_ERROR },
    { name: 'missing term', body: without('loanTermInMonths'), description: TERM_ERROR },
    { name: 'unknown risk band', body: { ...VALID, riskBand: 'EXTREME' }, description: BAND_ERROR },
    { name: 'missing risk band', body: without('riskBand'), description: BAND_ERROR },
    { name: 'unknown field', body: { ...VALID, currency: 'AUD' }, description: 'Unknown field: currency' },
    { name: 'malformed JSON', body: '{"loanAmount":', description: 'Request body must be valid JSON' },
    { name: 'body that is not an object', body: '[]', description: 'Request body must be a JSON object' },
  ]) {
    test(`${name} returns 400 REJECTED without a quoteId`, async ({ api }) => {
      const response = await api.submit(body);
      expect(response.status()).toBe(400);
      // toEqual also fails on extra fields, so this proves there is no quoteId.
      expect(await response.json()).toEqual({ code: 4000, status: 'REJECTED', description });
      expect(await api.quotes()).toEqual([]);
    });
  }
});

test.describe('API key', () => {
  for (const { name, key } of [{ name: 'missing', key: null }, { name: 'wrong', key: 'not-the-key' }]) {
    test(`${name} key is refused when submitting`, async ({ api }) => {
      const response = await api.submit(VALID, { key });
      expect(response.status()).toBe(401);
      expect(await response.json()).toEqual({ code: 4010, status: 'REJECTED', description: KEY_ERROR });
      expect(await api.quotes()).toEqual([]);
    });

    test(`${name} key is refused when listing`, async ({ api }) => {
      const response = await api.list({ key });
      expect(response.status()).toBe(401);
      expect(await response.json()).toEqual({ code: 4010, description: KEY_ERROR });
    });
  }
});

test.describe('server errors', () => {
  test('a 500 returns a quoteId and is listed without a commission', async ({ api }) => {
    const application = { ...VALID, loanAmount: 500 };
    const response = await api.submit(application);
    expect(response.status()).toBe(500);

    const error = await response.json();
    expect(error).toEqual({
      quoteId: expect.stringMatching(UUID),
      code: 5000,
      status: expect.stringMatching(/^(ACCEPTED|SUBMITTED|PROCESSING)$/),
      description: 'An unexpected error occurred while calculating the commission',
    });
    expect(await api.quotes()).toEqual([{ ...application, quoteId: error.quoteId, status: error.status }]);
  });

  test('the status is only ever ACCEPTED, SUBMITTED or PROCESSING', async ({ api }) => {
    const statuses = new Set();
    for (let i = 0; i < 100; i++) statuses.add((await (await api.submit({ ...VALID, loanAmount: 500 })).json()).status);
    expect([...statuses].sort()).toEqual(['ACCEPTED', 'PROCESSING', 'SUBMITTED']);
  });

  test.describe('at the default rate', () => {
    test.use({ serverErrorRate: null });

    test('about 3 in 10 valid applications fail', async ({ api }) => {
      let failures = 0;
      for (let i = 0; i < 1000; i++) if ((await api.submit(VALID)).status() === 500) failures++;
      // Wide enough that chance alone will not fail the test.
      expect(failures).toBeGreaterThan(200);
      expect(failures).toBeLessThan(400);
    });
  });
});

test.describe('listing and routing', () => {
  test('the list starts empty', async ({ api }) => {
    const response = await api.list();
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ quotes: [] });
  });

  test('the newest quote is listed first', async ({ api }) => {
    for (const loanAmount of [1000, 2000, 3000]) await api.submit({ ...VALID, loanAmount });
    expect((await api.quotes()).map((quote) => quote.loanAmount)).toEqual([3000, 2000, 1000]);
  });

  test('a single quote cannot be fetched by its quoteId', async ({ api, request }) => {
    const { quoteId } = await (await api.submit(VALID)).json();
    const response = await request.get(`${PATH}/${quoteId}`, { headers: { 'api-key': 'test-key' } });
    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ code: 4041, description: 'No such endpoint' });
  });
});
