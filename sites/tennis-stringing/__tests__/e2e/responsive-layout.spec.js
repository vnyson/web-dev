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

  test('shows desktop monthly-special details and placement', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await setupApiMocks(page, {
      siteSettings: {
        message: '',
        showMessage: false,
        monthlySpecial: {
          title: 'Poly Tour Pro — full bed',
          subtitle: 'TOURNA BIG HITTER SILVER 17G',
          description: '17g setup with care.',
          listedPriceCents: 3000,
          specialPriceCents: 2400,
          show: true,
          percentOff: 20,
        },
      },
    });
    await navigateToSite(page);

    const special = page.locator('[data-monthly-special-desktop]');
    await expect(special).toBeVisible();
    await expect(special.locator('[data-special-title]')).toHaveText('Poly Tour Pro — full bed');
    await expect(special.locator('[data-special-price]')).toHaveText('$24.00');
    await expect(special.locator('[data-special-listed-price]')).toHaveText('Listed $30.00');
    await expect(special.locator('[data-special-discount]')).toHaveText('20% OFF');
    await expect(special.locator('[data-special-subtitle]')).toHaveText(
      'TOURNA BIG HITTER SILVER 17G',
    );
    await expect(special.locator('[data-special-subtitle]')).toHaveCSS(
      'text-transform',
      'uppercase',
    );
    await expect(special.locator('[data-special-subtitle]')).toHaveCSS('font-size', '9.6px');
    await expect(special.locator('[data-special-description]')).toHaveText('17g setup with care.');
    await expect(special.locator('[data-special-description]')).toHaveCSS('font-size', '9.92px');
    await expect(page.locator('[data-special-info]')).toBeHidden();

    const order = await special.evaluate((element) => {
      const afterContact = element.compareDocumentPosition(
        document.querySelector('.desktop-navigation-bar'),
      );
      const beforeActions = element.compareDocumentPosition(
        document.querySelector('.desktop-customer-actions'),
      );
      const beforeServices = element.compareDocumentPosition(document.querySelector('.services'));
      return {
        afterContact: Boolean(afterContact & Node.DOCUMENT_POSITION_PRECEDING),
        beforeActions: Boolean(beforeActions & Node.DOCUMENT_POSITION_FOLLOWING),
        beforeServices: Boolean(beforeServices & Node.DOCUMENT_POSITION_FOLLOWING),
      };
    });
    expect(order).toEqual({ afterContact: true, beforeActions: true, beforeServices: true });
  });

  test('shows a compact mobile special and opens accessible detail dialog', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await setupApiMocks(page, {
      siteSettings: {
        message: '',
        showMessage: false,
        monthlySpecial: {
          title: '<img src=x onerror=alert(1)>',
          subtitle: 'TOURNA BIG HITTER SILVER 17G',
          description: '17g setup with care.',
          listedPriceCents: 3000,
          specialPriceCents: 2400,
          show: true,
          percentOff: 20,
        },
      },
    });
    await navigateToSite(page);

    const mobileSpecial = page.locator('[data-monthly-special-mobile]');
    await expect(mobileSpecial).toBeVisible();
    await expect(mobileSpecial.locator('[data-special-title]')).toHaveText(
      '<img src=x onerror=alert(1)>',
    );
    await expect(mobileSpecial.locator('[data-special-subtitle]')).toHaveText(
      'TOURNA BIG HITTER SILVER 17G',
    );
    await expect(mobileSpecial.locator('[data-special-subtitle]')).toHaveCSS(
      'text-transform',
      'uppercase',
    );
    await expect(mobileSpecial.locator('[data-special-price]')).toHaveText('$24.00');
    await expect(mobileSpecial.locator('[data-special-price]')).toHaveCSS(
      'font-family',
      '"Dogica Pixel", monospace',
    );
    const headingLayout = await mobileSpecial.evaluate((card) => {
      const heading = card.querySelector('.monthly-special-mobile-heading');
      const title = heading?.querySelector('[data-special-title]').getBoundingClientRect();
      const price = heading?.querySelector('[data-special-price]').getBoundingClientRect();
      return title && price
        ? {
            sameRow: Math.abs(title.top - price.top) < 4,
            titleRight: title.right,
            priceLeft: price.left,
          }
        : null;
    });
    expect(headingLayout?.sameRow).toBe(true);
    const infoButton = page.getByRole('button', { name: 'View string special details' });
    await expect(infoButton).toBeVisible();
    await expect(infoButton).toHaveText('i');
    await expect(infoButton).toHaveCSS('background-color', 'rgb(13, 110, 253)');
    await expect(infoButton).toHaveCSS('width', '40px');
    await expect(infoButton).toHaveClass(/button-mobile/);
    await expect(infoButton).toHaveClass(/pixel-borders--2/);
    await expect(page.locator('[data-monthly-special-desktop]')).toBeHidden();
    const dialog = page.getByRole('dialog', { name: 'String special' });

    await infoButton.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(infoButton).toBeFocused();

    await infoButton.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-special-title]')).toHaveText('<img src=x onerror=alert(1)>');
    await expect(dialog.locator('[data-special-title] img')).toHaveCount(0);
    await expect(dialog.locator('[data-special-subtitle]')).toHaveText(
      'TOURNA BIG HITTER SILVER 17G',
    );
    await expect(dialog.locator('[data-special-price]')).toHaveText('$24.00');
    await expect(dialog.locator('[data-special-listed-price]')).toHaveText('Listed $30.00');
    await expect(dialog.locator('[data-special-discount]')).toHaveText('20% OFF');
    await expect(dialog.locator('[data-special-description]')).toHaveText('17g setup with care.');
    await expect(page.locator('[data-special-close]')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(infoButton).toBeFocused();

    await infoButton.click();
    await page.locator('[data-special-close]').click();
    await expect(dialog).toBeHidden();
    await expect(infoButton).toBeFocused();
  });

  test('keeps the monthly-special cards hidden when the special is disabled', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await setupApiMocks(page);
    await navigateToSite(page);

    await expect(page.locator('[data-monthly-special-desktop]')).toBeHidden();
    await expect(page.locator('[data-monthly-special-mobile]')).toBeHidden();
  });
});
