import { test, expect } from '@playwright/test';
import { setupApiMocks, navigateToSite } from './helpers.js';

test.describe('Responsive Layout', () => {
  test('uses the sakura logo as the site favicon', async ({ page }) => {
    await setupApiMocks(page);
    await navigateToSite(page);

    const favicon = page.locator('link[rel="icon"]');
    await expect(favicon).toHaveAttribute('href', /sakura-logo-high-contrast-72-72/);
    await expect(favicon).toHaveAttribute('type', 'image/png');

    const faviconResponse = await page.request.get(await favicon.getAttribute('href'));
    expect(faviconResponse.ok()).toBe(true);
    expect(faviconResponse.headers()['content-type']).toContain('image/png');
  });

  test('shows desktop section at desktop viewport', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await setupApiMocks(page);
    await navigateToSite(page);

    // Desktop navigation bar should be visible
    const desktopNav = page.locator('.desktop-navigation-bar');
    await expect(desktopNav).toBeVisible();

    // Desktop customer actions should be visible
    const desktopActions = page.locator('.desktop-customer-actions');
    await expect(desktopActions).toBeVisible();

    // Use first() since there are two .desktop-section elements
    await expect(page.locator('.desktop-section').first()).toBeVisible();
  });

  test('shows mobile navigation at mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await setupApiMocks(page);
    await navigateToSite(page);

    // Mobile navigation should be visible
    const mobileNav = page.locator('.mobile-navigation-bottom');
    await expect(mobileNav).toBeVisible();

    // Mobile profile button should be visible
    const mobileProfileButton = page.locator('.profile-button-mobile');
    await expect(mobileProfileButton).toBeVisible();

    // Mobile inventory button should be visible
    const mobileInventoryButton = page.locator('.inventory-button-mobile');
    await expect(mobileInventoryButton).toBeVisible();

    // Mobile queue indicator should be visible
    const mobileQueue = page.locator('.queue-indicator.mobile');
    await expect(mobileQueue).toBeVisible();
  });

  test('desktop contact card contains business info', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await setupApiMocks(page);
    await navigateToSite(page);

    const contactTitle = page.locator('.desktop-section .brand-lockup');
    await expect(contactTitle).toBeVisible();
    await expect(contactTitle).toHaveAttribute('aria-label', 'RVA Racket Services');
    await expect(contactTitle.locator('.brand-lockup__text')).toHaveCSS(
      'text-transform',
      'uppercase',
    );
    const logos = contactTitle.locator('.brand-lockup__logo');
    await expect(logos).toHaveCount(2);
    await expect(logos.first()).toBeVisible();
    await expect(logos.last()).toBeVisible();

    // Should show name and phone
    const contactInfo = page.locator('.desktop-section .contact-header__info');
    await expect(contactInfo.first()).toBeVisible();
  });

  test('keeps desktop wordmark and flowers separated at intermediate widths', async ({ page }) => {
    await setupApiMocks(page);
    await navigateToSite(page);

    const contactTitle = page.locator('.desktop-section .brand-lockup');
    for (const width of [769, 820, 900, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(contactTitle).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      const layout = await contactTitle.evaluate((title) => {
        const text = title.querySelector('.brand-lockup__text');
        const logos = [...title.querySelectorAll('.brand-lockup__logo')];
        const textRange = document.createRange();
        textRange.selectNodeContents(text);
        const textRects = [...textRange.getClientRects()];
        const logoRects = logos.map((logo) => logo.getBoundingClientRect());
        const overlaps = textRects.some((textRect) =>
          logoRects.some(
            (logoRect) =>
              textRect.left < logoRect.right &&
              textRect.right > logoRect.left &&
              textRect.top < logoRect.bottom &&
              textRect.bottom > logoRect.top,
          ),
        );

        return {
          textOverflow: text.scrollWidth > text.clientWidth,
          overlaps,
          pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
        };
      });

      expect(layout, `layout at ${width}px`).toEqual({
        textOverflow: false,
        overlaps: false,
        pageOverflow: false,
      });
    }
  });

  test('desktop contact card shows the public site message when enabled', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await setupApiMocks(page, {
      siteSettings: { message: 'Taking drop-offs this week.', showMessage: true },
    });
    await navigateToSite(page);

    await expect(page.locator('.desktop-section [data-site-message]')).toHaveText(
      'Taking drop-offs this week.',
    );
  });

  test('mobile contact section shows business info', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await setupApiMocks(page);
    await navigateToSite(page);

    // The mobile section has its own contact header
    const mobileContactHeader = page.locator('.mobile-section .contact-header__content');
    await expect(mobileContactHeader).toBeVisible();
    const brandLockup = mobileContactHeader.locator('.brand-lockup');
    await expect(brandLockup).toHaveAttribute('aria-label', 'RVA Racket Services');
    await expect(brandLockup.locator('.brand-lockup__text')).toHaveCSS(
      'text-transform',
      'uppercase',
    );
    const logos = brandLockup.locator('.brand-lockup__logo');
    await expect(logos).toHaveCount(2);
    await expect(logos.first()).toBeVisible();
    await expect(logos.last()).toBeVisible();
    await expect(brandLockup.locator('.brand-lockup__mobile-break').first()).toHaveCSS(
      'display',
      'block',
    );
    const titleText = brandLockup.locator('.brand-lockup__text');
    await expect
      .poll(() => titleText.evaluate((element) => element.scrollWidth <= element.clientWidth))
      .toBe(true);

    await page.setViewportSize({ width: 320, height: 667 });
    await expect
      .poll(() => titleText.evaluate((element) => element.scrollWidth <= element.clientWidth))
      .toBe(true);
  });

  test('mobile contact section shows the public site message when enabled', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await setupApiMocks(page, {
      siteSettings: { message: 'Taking drop-offs this week.', showMessage: true },
    });
    await navigateToSite(page);

    await expect(page.locator('.mobile-section [data-site-message]')).toHaveText(
      'Taking drop-offs this week.',
    );
  });
});
