const { test, expect, API_KEY, PATH, VALID } = require('./fixtures');

const keyField = (page) => page.getByLabel('API key');
const createButton = (page) => page.getByRole('button', { name: 'Generate Quote' });
const errors = (page) => page.getByRole('alert');
const quoteRows = (page) => page.locator('#rows tr');

async function openWithKey(page, key = API_KEY) {
  await page.goto('/');
  await keyField(page).fill(key);
  await keyField(page).blur();
}

async function submitQuote(page, { loanAmount, loanTermInMonths, riskBand }) {
  await page.getByLabel('Loan amount').fill(String(loanAmount));
  await page.getByLabel('Loan term (months)').fill(String(loanTermInMonths));
  await page.getByLabel('Risk band').selectOption(riskBand);
  await createButton(page).click();
}

// The value shown next to a label in the Errors section.
const errorDetail = (page, name) =>
  errors(page).locator('dl > div').filter({ has: page.getByText(name, { exact: true }) }).locator('dd');

test.describe('API key', () => {
  test('asks for a key before loading quotes', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Enter your API key to see your quotes.')).toBeVisible();
    await expect(page.getByText('No errors.')).toBeVisible();
  });

  test('shows an empty list once a valid key is entered', async ({ page }) => {
    await openWithKey(page);
    await expect(page.getByText('No quotes yet. Create one above.')).toBeVisible();
  });

  test('shows an error for a wrong key', async ({ page }) => {
    await openWithKey(page, 'not-the-key');
    await expect(page.getByRole('heading', { name: 'Could not load quotes' })).toBeVisible();
    await expect(errors(page)).toContainText('The api-key header is missing or invalid');
    await expect(errorDetail(page, 'HTTP status')).toHaveText('401');
  });

  test('remembers the key after a reload', async ({ page }) => {
    await openWithKey(page);
    await expect(page.getByText('No quotes yet. Create one above.')).toBeVisible();
    await page.reload();
    await expect(keyField(page)).toHaveValue(API_KEY);
    await expect(page.getByText('No quotes yet. Create one above.')).toBeVisible();
  });
});

test.describe('creating a quote', () => {
  test('confirms the quote, lists it and clears the form', async ({ page, api }) => {
    await openWithKey(page);
    await submitQuote(page, { loanAmount: 25000, loanTermInMonths: 36, riskBand: 'MEDIUM' });

    await expect(page.getByText(/^Quote .+ created\. Commission is 625\.00 at 2\.5%\.$/)).toBeVisible();
    const [quote] = await api.quotes();
    const status = { PROCESSING: 'Processing', APPROVED: 'Approved' }[quote.status];
    await expect(quoteRows(page)).toHaveCount(1);
    await expect(quoteRows(page).getByRole('cell')).toHaveText(
      [quote.quoteId, status, '25,000.00', '36', 'Medium', '2.5%', '625.00'],
    );
    await expect(page.getByLabel('Loan amount')).toHaveValue('');
    await expect(page.getByText('No errors.')).toBeVisible();
  });

  test('does not send the form until every field is filled in', async ({ page }) => {
    await openWithKey(page);
    let submissions = 0;
    page.on('request', (request) => { if (request.method() === 'POST') submissions++; });

    await createButton(page).click();
    await expect(page.getByLabel('Loan amount')).toBeFocused();
    await page.getByLabel('Loan amount').fill('1000');
    await createButton(page).click();
    await expect(page.getByLabel('Loan term (months)')).toBeFocused();
    await page.getByLabel('Loan term (months)').fill('12');
    await createButton(page).click();
    await expect(page.getByLabel('Risk band')).toBeFocused();
    expect(submissions).toBe(0);
  });
});

test.describe('errors', () => {
  for (const { name, change, description } of [
    { name: 'an amount below the limit', change: { loanAmount: 50 }, description: 'loanAmount must be a valid currency amount from $100 to $1,000,000' },
    { name: 'an amount above the limit', change: { loanAmount: 1000001 }, description: 'loanAmount must be a valid currency amount from $100 to $1,000,000' },
    { name: 'a term below the limit', change: { loanTermInMonths: 2 }, description: 'loanTermInMonths must be an integer from 3 to 360' },
    { name: 'a term above the limit', change: { loanTermInMonths: 361 }, description: 'loanTermInMonths must be an integer from 3 to 360' },
  ]) {
    test(`shows ${name} as rejected and does not list it`, async ({ page, api }) => {
      await openWithKey(page);
      await submitQuote(page, { ...VALID, ...change });

      await expect(page.getByRole('heading', { name: 'Could not create the quote' })).toBeVisible();
      await expect(errors(page)).toContainText(description);
      await expect(errorDetail(page, 'Error code')).toHaveText('4000');
      await expect(errorDetail(page, 'Status')).toHaveText('Rejected');
      await expect(errorDetail(page, 'HTTP status')).toHaveText('400');
      await expect(errorDetail(page, 'Quote ID')).toHaveCount(0);
      expect(await api.quotes()).toEqual([]);
      await expect(page.getByText('No quotes yet. Create one above.')).toBeVisible();
    });
  }

  test('shows a server error and lists its quote without a commission', async ({ page, api }) => {
    await openWithKey(page);
    await submitQuote(page, { ...VALID, loanAmount: 500 });

    await expect(errors(page)).toContainText('An unexpected error occurred while calculating the commission');
    const [quote] = await api.quotes();
    const status = { ACCEPTED: 'Accepted', SUBMITTED: 'Submitted', PROCESSING: 'Processing' }[quote.status];
    await expect(errorDetail(page, 'Status')).toHaveText(status);
    await expect(errorDetail(page, 'HTTP status')).toHaveText('500');
    await expect(errorDetail(page, 'Quote ID')).toHaveText(quote.quoteId);
    await expect(quoteRows(page)).toHaveCount(1);
    await expect(quoteRows(page).getByRole('cell')).toHaveText(
      [quote.quoteId, status, '500.00', '12', 'Low', '—', '—'],
    );
  });

  test('clears the error after a successful submission', async ({ page }) => {
    await openWithKey(page);
    await submitQuote(page, { ...VALID, loanAmount: 50 });
    await expect(errors(page)).toContainText('loanAmount must be');
    await submitQuote(page, VALID);
    await expect(quoteRows(page)).toHaveCount(1);
    await expect(page.getByText('No errors.')).toBeVisible();
  });

  test('explains when the API cannot be reached', async ({ page }) => {
    await page.route(`**${PATH}`, (route) => route.abort());
    await openWithKey(page);
    await expect(errors(page)).toContainText('Could not reach the Lending API.');
    await expect(page.getByText('Quotes could not be loaded.')).toBeVisible();
  });
});

test('Refresh loads quotes created elsewhere', async ({ page, api }) => {
  await openWithKey(page);
  await expect(page.getByText('No quotes yet. Create one above.')).toBeVisible();
  const { quoteId } = await (await api.submit(VALID)).json();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(quoteRows(page)).toHaveCount(1);
  await expect(quoteRows(page)).toContainText(quoteId);
});
