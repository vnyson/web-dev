import { expect, test } from '@playwright/test';

const initialSettings = {
  message: 'Taking drop-offs this week.',
  showMessage: true,
  monthlySpecial: {
    title: 'Poly Tour Pro',
    subtitle: 'TOURNA BIG HITTER SILVER 17G',
    description: '17g, full bed',
    listedPriceCents: 3000,
    specialPriceCents: 2400,
    show: true,
    percentOff: 20,
  },
};

async function mockDashboardApis(page, saveStatus = 200) {
  await page.addInitScript(() => localStorage.setItem('admin_token', 'test-admin-token'));
  await page.route('**/api/site-settings', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(initialSettings),
      });
      return;
    }
    await route.fulfill({
      status: saveStatus,
      contentType: 'application/json',
      body: saveStatus < 300 ? '{"success":true}' : '{"error":"Save failed"}',
    });
  });
  await page.route('**/api/players', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/stringing', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/inventory', (route) => route.fulfill({ json: [] }));
}

test('loads and saves monthly special separately from the public message', async ({ page }) => {
  await mockDashboardApis(page);
  const settingsUpdates = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/site-settings') && request.method() === 'PUT') {
      settingsUpdates.push(request.postDataJSON());
    }
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'String Special' })).toBeVisible();
  await expect(page.locator('#site-message')).toHaveValue('Taking drop-offs this week.');
  await expect(page.locator('#monthly-special-title')).toHaveValue('Poly Tour Pro');
  await expect(page.locator('#monthly-special-subtitle')).toHaveValue(
    'TOURNA BIG HITTER SILVER 17G',
  );
  await expect(page.locator('#monthly-special-listed-price')).toHaveValue('30.00');
  await expect(page.locator('#monthly-special-price')).toHaveValue('24.00');
  await expect(page.locator('#monthly-special-description')).toHaveValue('17g, full bed');
  await expect(page.locator('#monthly-special-visible')).toBeChecked();

  await page.locator('#monthly-special-title').fill('Poly Tour Pro full bed');
  await page.getByRole('button', { name: 'Save Special' }).click();
  await expect(page.locator('#monthly-special-status')).toHaveText('Special saved.');

  await page.locator('#site-message').fill('Closed Friday');
  await page.getByRole('button', { name: 'Save Message' }).click();
  await expect(page.locator('#site-message-status')).toHaveText('Message saved.');

  expect(settingsUpdates).toEqual([
    {
      monthlySpecial: {
        title: 'Poly Tour Pro full bed',
        subtitle: 'TOURNA BIG HITTER SILVER 17G',
        description: '17g, full bed',
        listedPriceCents: 3000,
        specialPriceCents: 2400,
        show: true,
      },
    },
    { message: 'Closed Friday', showMessage: true },
  ]);
});

test('shows an error and preserves the monthly special form when saving fails', async ({
  page,
}) => {
  await mockDashboardApis(page, 500);
  await page.goto('/');
  await page.locator('#monthly-special-title').fill('Keep this special');
  await page.getByRole('button', { name: 'Save Special' }).click();

  await expect(page.locator('#monthly-special-status')).toHaveText('Save failed');
  await expect(page.locator('#monthly-special-title')).toHaveValue('Keep this special');
});
