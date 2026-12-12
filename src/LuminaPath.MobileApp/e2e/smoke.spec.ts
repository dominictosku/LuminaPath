import { expect, test } from '@playwright/test';

test.describe('LuminaPath smoke E2E', () => {
  test('redirects unauthenticated visitors to login and exposes PWA manifest', async ({ page, request }) => {
    await page.route('**/api/manage/info', (route) =>
      route.fulfill({ status: 401, contentType: 'application/problem+json', body: '{"status":401}' }),
    );

    await page.goto('/');
    await expect(page).toHaveURL(/\/auth\/login/);
    await expect(page.getByRole('heading')).toBeVisible();

    const manifestResp = await request.get('/manifest.webmanifest');
    expect(manifestResp.ok()).toBe(true);
    const manifest = await manifestResp.json();
    expect(manifest.name).toBe('LuminaPath');
    expect(manifest.display).toBe('standalone');
  });

  test('renders core authenticated routes (dashboard, library, quests, settings) cleanly', async ({ page }) => {
    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/api/manage/info')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ email: 'smoke@example.test', isEmailConfirmed: true }),
        });
      }
      if (url.includes('/api/manage/roles')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ roles: ['User'] }),
        });
      }
      if (url.includes('/api/Quests/board')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            xp: 0,
            currentStreakDays: 0,
            longestStreakDays: 0,
            quests: [],
            skills: [],
            folders: [],
            achievements: [],
          }),
        });
      }
      if (url.includes('/api/steam/status') || url.includes('/api/imports/psn/status') || url.includes('/api/integrations/google/status')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ configured: false, connected: false, email: null, lastSyncedAt: null, psnOnlineId: null, psnAccountId: null }),
        });
      }
      if (url.includes('/api/MyGames') || url.includes('/api/MyAnimes') || url.includes('/api/MyMovies') || url.includes('/api/MySeries') || url.includes('/api/Games')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], pageIndex: 1, totalPages: 1, totalCount: 0, hasPreviousPage: false, hasNextPage: false }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });

    await page.goto('/home');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    const navigation = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(navigation.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page');

    await navigation.getByRole('link', { name: 'Library', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileTabs = page.locator('ion-tab-bar');
    await expect(mobileTabs).toBeVisible();
    await mobileTabs.getByText('Quests', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Quests', exact: true })).toBeVisible();

    await page.goto('/settings');
    await expect(page.locator('app-settings')).toBeVisible();
    await expect(page.locator('app-library-import-card')).toBeVisible();
  });

  test('reopens a verified account in read-only mode when its API is unreachable', async ({ page }) => {
    let unreachable = false;
    await page.route('**/api/**', async (route) => {
      if (unreachable) return route.abort('internetdisconnected');
      const url = new URL(route.request().url());
      const body = url.pathname.endsWith('/manage/info') ? { email: 'offline@example.test' }
        : url.pathname.endsWith('/manage/roles') ? { roles: ['Administrator'] }
        : [];
      return route.fulfill({ status: 200, json: body });
    });

    await page.goto('/home');
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    unreachable = true;

    await page.goto('/settings');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    await expect(page.getByText('Cached pages are available in read-only mode.')).toBeVisible();
    await expect(page.locator('app-ai-chat')).toHaveCount(0);
  });
});
