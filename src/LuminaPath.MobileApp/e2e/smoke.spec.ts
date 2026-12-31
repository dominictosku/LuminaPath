import { expect, test, type Page } from '@playwright/test';

const board = { xp: 0, currentStreakDays: 0, longestStreakDays: 0, quests: [], skills: [], folders: [], achievements: [] };
const game = { id: 1, name: 'Star Trail', platforms: 1, playtime: 20, myGames: null };

function mediaPage(data: unknown[], pageIndex = 1, totalCount = data.length) {
  return { data, pageIndex, totalCount, totalPages: Math.ceil(totalCount / 100) };
}

async function mockApp(page: Page, signedIn = true) {
  const state = { signedIn, offline: false, unexpected: new Set<string>() };
  await page.route('**/assets/env.js*', route => route.fulfill({
    contentType: 'application/javascript', body: "window.__LUMINAPATH_CONFIG__ = {apiEndpoint: '/api'};",
  }));
  await page.route('**/api/**', async route => {
    if (state.offline) return route.abort('internetdisconnected');
    const path = new URL(route.request().url()).pathname.toLowerCase();
    const json = (value: unknown) => route.fulfill({ json: value });
    switch (path) {
      case '/api/login': state.signedIn = true; return json({});
      case '/api/logout': state.signedIn = false; return json({});
      case '/api/manage/info':
        return state.signedIn ? json({ email: 'demo@example.test', isEmailConfirmed: true })
          : route.fulfill({ status: 401, json: { status: 401 } });
      case '/api/manage/roles': return json({ roles: ['User'] });
      case '/api/manage/2fa': return json({ isTwoFactorEnabled: false, recoveryCodesLeft: 0 });
      case '/api/quests/board': return json(board);
      case '/api/steam/status':
      case '/api/imports/psn/status':
      case '/api/integrations/google/status': return json({ configured: false, connected: false });
      case '/api/library/release-alerts': return json([]);
      case '/api/library/collection/games':
      case '/api/library/collection/animes':
      case '/api/library/collection/movies':
      case '/api/library/collection/series':
        return json({ total: 0, active: 0, remainingHours: 0, short: 0, stalled: 0, finishable: 0 });
      case '/api/library/summary': return json({ total: 0, completed: 0, active: 0 });
      case '/api/gamingsessions':
      case '/api/library/game-options':
      case '/api/library/releases': return json([]);
      case '/api/games':
      case '/api/animes':
      case '/api/movies':
      case '/api/series': return json(mediaPage([]));
      default:
        state.unexpected.add(route.request().method() + ' ' + path);
        return route.fulfill({ status: 501, json: { title: 'Missing API fixture' } });
    }
  });
  return state;
}

test.describe('LuminaPath smoke E2E', () => {
  let state: Awaited<ReturnType<typeof mockApp>>;
  test.beforeEach(async ({ page }) => { state = await mockApp(page); });
  test.afterEach(() => { expect([...state.unexpected]).toEqual([]); });

  test('redirects anonymous users and signs in and out', async ({ page, request }) => {
    state.signedIn = false;
    await page.goto('/');
    await expect(page).toHaveURL(/\/auth\/login/);
    const manifest = await request.get('/manifest.webmanifest');
    expect(await manifest.json()).toMatchObject({ name: 'LuminaPath', display: 'standalone' });
    await page.locator('#email').fill('demo@example.test');
    await page.locator('#password').fill('test-password');
    await page.locator('button[type=submit]').click();
    await expect(page).toHaveURL(/\/home/);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/auth\/login/);
    expect(state.signedIn).toBe(false);
  });

  test('renders authenticated routes on desktop and mobile', async ({ page }) => {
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

  test('Steam preview shows the full count when the API samples the first 12', async ({ page }) => {
    await page.route('**/api/steam/status', route => route.fulfill({ json: { configured: true } }));
    await page.route('**/api/steam/preview', route => route.fulfill({ json: {
      profile: { steamId: '1234', personaName: 'Demo' },
      gameCount: 87,
      games: Array.from({ length: 12 }, (_, i) => ({ name: 'Sample ' + i, appId: 1 + i, playtimeMinutes: 120 })),
    } }));
    await page.goto('/settings');
    const card = page.locator('app-library-import-card');
    await card.locator('input[name=steamIdentifier]').fill('1234');
    await card.locator('ion-button').filter({ hasText: 'Preview' }).click();
    await expect(card.locator('.settings-card__message')).toContainText('Found 87 Steam');
  });

  test('Statistics shows the same completion rate in the headline and status mix', async ({ page }) => {
    const games = [3, 4, 5].map(status => ({ ...game, id: status, myGames: { id: status, status } }));
    await page.route('**/api/games?*', route => route.fulfill({ json: mediaPage(games) }));
    await page.route('**/api/statistics/psn-trophies', route => route.fulfill({
      json: { bronze: 0, silver: 0, gold: 0, platinum: 0, total: 0 },
    }));

    await page.goto('/statistic');
    const metric = page.locator('app-statistic-metrics article').filter({ hasText: '1/3 finished' });
    await expect(metric.locator('strong')).toHaveText('33%');
    const completed = page.locator('app-statistic-status-mix li').filter({ hasText: 'Completed' });
    await expect(completed.locator('.status-legend__count')).toHaveText('1');
    await expect(completed.locator('.status-legend__percent')).toHaveText('33%');
  });

  test('reopens a verified account offline and reconnects', async ({ page }) => {
    await page.goto('/home');
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    state.offline = true;
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByText('Cached pages are available in read-only mode.')).toBeVisible();
    await expect(page.locator('app-ai-chat')).toHaveCount(0);
    state.offline = false;
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    await expect(page.getByText('Cached pages are available in read-only mode.')).toHaveCount(0);
    await page.goto('/settings');
    await expect(page.locator('app-settings')).toBeVisible();
  });

  test('loads the last game in a 101-entry library', async ({ page }) => {
    const games = Array.from({ length: 101 }, (_, i) => ({
      ...game, id: i + 1, name: 'Entry ' + (i + 1), myGames: { id: i + 1, status: i === 100 ? 2 : 1 },
    }));
    await page.route('**/api/library/summary', route => route.fulfill({ json: { total: 101, completed: 0, active: 1 } }));
    await page.route('**/api/games?*', route => {
      const index = Number(new URL(route.request().url()).searchParams.get('paging.pageIndex'));
      return route.fulfill({ json: mediaPage(games.slice((index - 1) * 100, index * 100), index, games.length) });
    });
    await page.goto('/home');
    await expect(page.getByText('Entry 101', { exact: true }).first()).toBeVisible();
    await expect(page.locator('.metric').filter({ hasText: 'Library' }).locator('strong')).toHaveText('101');
  });

  test('keeps the full library count across layouts and infinite scroll', async ({ page }) => {
    const games = Array.from({ length: 53 }, (_, index) => ({
      ...game, id: index + 1, name: 'Star Trail ' + (index + 1), genre: 'Adventure', releaseDate: '2025-04-01',
      myGames: { id: index + 1, status: 2, priority: 2, rating: 8, timeSpend: 12 },
    }));
    const requests: number[] = [];
    await page.route('**/api/games?*', route => {
      const params = new URL(route.request().url()).searchParams;
      const index = Number(params.get('paging.pageIndex'));
      const size = Number(params.get('paging.count'));
      if (params.get('ownership') !== 'mine') return route.fallback();
      requests.push(index);
      const results = games.filter(item => item.name.includes(params.get('searchString') ?? ''));
      return route.fulfill({ json: {
        data: results.slice((index - 1) * size, index * size), pageIndex: index,
        totalCount: results.length, totalPages: Math.ceil(results.length / size),
      } });
    });
    await page.goto('/library');
    const heading = page.locator('.results-heading h2');
    await expect(heading).toHaveText('53 games in your library · 24 loaded');
    const layouts = page.getByRole('group', { name: 'Library layout' });
    const table = page.getByRole('table', { name: 'Games' });
    await layouts.getByRole('button', { name: 'Table' }).click();
    await expect(table.getByRole('columnheader', { name: 'Priority' })).toBeVisible();
    await expect(table.getByRole('button', { name: 'Edit tracking for Star Trail 1', exact: true })).toBeVisible();
    await expect(table.getByText('8/10').first()).toBeVisible();
    await expect(table.getByRole('row').nth(1)).toHaveCSS('height', '72px');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await table.getByRole('checkbox', { name: 'Select Star Trail 1', exact: true }).check();
    await layouts.getByRole('button', { name: 'Grid' }).click();
    await expect(page.locator('app-library-card').first()).toBeVisible();
    expect(await page.locator('app-library-card').count()).toBeLessThan(24);
    await layouts.getByRole('button', { name: 'Table' }).click();
    await expect(table.getByRole('checkbox', { name: 'Select Star Trail 1', exact: true })).toBeChecked();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    expect(requests).toEqual([1]);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(table).toBeVisible();
    await expect(table.getByRole('button', { name: 'Edit tracking for Star Trail 1', exact: true })).toBeInViewport();
    const content = page.locator('ion-content.library-shell');
    const scrollToBottom = () => content.evaluate(el => (el as HTMLElement & { scrollToBottom(ms: number): Promise<void> }).scrollToBottom(0));
    await scrollToBottom();
    await expect(heading).toHaveText('53 games in your library · 48 loaded');
    await scrollToBottom();
    await expect(heading).toHaveText('53 games in your library');
    await scrollToBottom();
    await expect(table.getByText('Star Trail 53', { exact: true })).toBeInViewport();
    expect(requests).toEqual([1, 2, 3]);
    await page.getByRole('searchbox', { name: 'Search titles' }).fill('Trail 53');
    await expect(heading).toHaveText('1 game matching your filters');
    await expect(table.getByText('Star Trail 53', { exact: true })).toBeVisible();
    await page.reload();
    await expect(layouts.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    await expect(table).toBeVisible();
  });

  test('warms a single next page and keeps a bounded grid while refreshing filters', async ({ page }) => {
    const games = Array.from({ length: 73 }, (_, i) => ({
      ...game, id: i + 1, name: 'Library title ' + (i + 1), myGames: { id: i + 1, status: 1 },
    }));
    const requests: number[] = [];
    let finishSearch!: () => void;
    const searchPending = new Promise<void>(resolve => { finishSearch = resolve; });
    let summaries = 0;
    await page.route('**/api/library/collection/games', route => {
      summaries++;
      return route.fulfill({ json: { total: 73, active: 35, remainingHours: 309, short: 5, stalled: 4, finishable: 47 } });
    });
    await page.route('**/api/games?*', async route => {
      const params = new URL(route.request().url()).searchParams;
      const index = Number(params.get('paging.pageIndex'));
      const size = Number(params.get('paging.count'));
      requests.push(size === 24 && params.get('ownership') === 'mine' ? index : -1);
      const search = params.get('searchString');
      if (search) await searchPending;
      const results = search ? games.slice(-1) : games;
      await route.fulfill({ json: {
        data: results.slice((index - 1) * size, index * size), pageIndex: index,
        totalCount: results.length, totalPages: Math.ceil(results.length / size),
      } });
    });
    await page.goto('/library');
    const heading = page.locator('.results-heading h2');
    const content = page.locator('ion-content.library-shell');
    const grid = page.locator('.game-grid');
    const cards = grid.locator('app-library-card');
    await expect(heading).toHaveText('73 games in your library · 24 loaded');
    await page.getByText('Filters & sort', { exact: true }).click();
    await page.getByText('Collection summary', { exact: true }).click();
    await expect(page.locator('.collection-summary')).toContainText('35 in progress');
    await expect(page.locator('.collection-summary')).toContainText('309h');
    await page.getByText('Filters & sort', { exact: true }).click();
    expect(requests).toEqual([1]);

    const scroll = (distance: number) => content.evaluate(async (element, distance) => {
      const el = await (element as HTMLElement & { getScrollElement(): Promise<HTMLElement> }).getScrollElement();
      el.scrollTop = el.scrollHeight - el.clientHeight - distance;
    }, distance);
    await scroll(400);
    await expect.poll(() => requests).toEqual([1, 2]);
    await expect(heading).toHaveText('73 games in your library · 24 loaded');
    await scroll(0);
    await expect(heading).toHaveText('73 games in your library · 48 loaded');
    await scroll(0);
    await expect(heading).toHaveText('73 games in your library · 72 loaded');
    await page.setViewportSize({ width: 390, height: 844 });
    await scroll(0);
    await expect(heading).toHaveText('73 games in your library');
    await scroll(0);
    await expect(grid.getByText('Library title 73', { exact: true })).toBeInViewport();
    expect(await cards.count()).toBeLessThan(24);
    expect(requests).toEqual([1, 2, 3, 4]);

    await page.getByRole('searchbox', { name: 'Search titles' }).fill('73');
    await expect(heading).toHaveText('Updating results…');
    await expect(grid).toBeVisible();
    await expect(cards.first()).toBeVisible();
    await expect(page.locator('.loading-grid')).toHaveCount(0);
    finishSearch();
    await expect(heading).toHaveText('1 game matching your filters');
    await expect(cards).toHaveCount(1);
    expect(summaries).toBe(1);
  });

  async function mockOwnedGame(page: Page, status = 1) {
    const owned = { ...game, myGames: { id: 8, status, gameId: 1 } };
    await page.route('**/api/games?*', route => route.fulfill({ json: mediaPage([owned]) }));
    await page.route('**/api/games/1', route => route.fulfill({ json: owned }));
    await page.route('**/api/gamingsessions/forecast/8', route => route.fulfill({ status: 204 }));
    await page.route('**/api/mygames/8/achievements', route => route.fulfill({ json: [] }));
  }

  test('fits movie, anime and series details on narrow phones', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    const name = 'AReallyLongTitleWithoutSpacesThatNeedsToWrap';
    for (const kind of ['movies', 'animes', 'series']) {
      await page.route(`**/api/${kind}/1`, route => route.fulfill({ json: { id: 1, name, episodeCount: 12 } }));
      await page.goto(`/library?mediaKind=${kind}&mediaId=1`);
      const details = page.locator('.details-page');
      await expect(details.locator('h1')).toHaveText(name);
      await expect.poll(() => details.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      expect(await details.locator('.hero-card').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    }
  });

  for (const [kind, label] of [['games', 'game'], ['movies', 'movie'], ['animes', 'anime'], ['series', 'series']]) {
    test('deleting a catalog ' + label + ' returns to the filtered Discover list', async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      let deleted = false;
      await page.route('**/api/manage/roles', route => route.fulfill({ json: { roles: ['Editor'] } }));
      await page.route('**/api/' + kind + '?*', route => route.fulfill({ json: mediaPage(deleted ? [] : [game]) }));
      await page.route('**/api/' + kind + '/1', route => {
        if (route.request().method() !== 'DELETE') return route.fulfill({ json: game });
        deleted = true;
        return route.fulfill({ status: 200 });
      });
      await page.addInitScript(kind => localStorage.setItem('luminapath.mediaMode', kind), kind);
      await page.goto('/discover?source=test');
      const search = page.getByRole('searchbox', { name: 'Search titles' });
      await search.fill('Trail');
      await expect(page.getByRole('button', { name: 'Remove search: Trail' })).toBeVisible();
      await page.getByRole('button', { name: 'Open Star Trail' }).click();
      await page.getByRole('button', { name: 'Delete ' + label }).click();
      await page.locator('ion-alert').getByText('Delete', { exact: true }).click();
      await expect(page.locator('.details-page')).toHaveCount(0);
      expect(deleted).toBe(true);
      await expect(page).toHaveURL('/discover?source=test');
      await expect(search).toHaveValue('Trail');
      await expect(page.getByText('No matching titles')).toBeVisible();
      await expect(page.locator('ion-toast')).toContainText('Deleted from the catalog.');
      await page.goBack();
      await expect(page).toHaveURL('/discover?source=test');
      await expect(page.locator('.details-page')).toHaveCount(0);
    });
  }

  test('keeps the title open on cancellation and failure, then removes only the library entry', async ({ page }) => {
    let attempts = 0;
    const owned = { ...game, myGames: { id: 8, status: 2, gameId: 1 } };
    await mockOwnedGame(page, 2);
    await page.route('**/api/mygames/8', route => {
      expect(route.request().method()).toBe('DELETE');
      attempts++;
      return attempts === 1 ? route.fulfill({ status: 409, json: { detail: 'Please retry removal.' } })
        : route.fulfill({ status: 200 });
    });
    await page.route('**/api/games?*', route => route.fulfill({ json: mediaPage(attempts < 2 ? [owned] : []) }));
    await page.goto('/library?mediaKind=games&mediaId=1');
    const more = page.getByRole('button', { name: 'More actions' });
    const confirm = async (button: string) => {
      await more.click();
      await page.locator('ion-action-sheet').getByText('Remove from library').click();
      await page.locator('ion-alert').getByText(button, { exact: true }).click();
    };
    await confirm('Keep');
    await expect(more).toBeVisible();
    expect(attempts).toBe(0);
    await confirm('Remove');
    await expect(page.locator('ion-header [role="alert"]')).toContainText('Please retry removal.');
    await expect(page.locator('.details-page h1')).toHaveText('Star Trail');
    await expect(page).toHaveURL('/library?mediaKind=games&mediaId=1');
    await confirm('Remove');
    await expect(page).toHaveURL('/library');
    await expect(page.locator('.details-page')).toHaveCount(0);
    await expect(page.locator('.empty-state')).toBeVisible();
    expect(attempts).toBe(2);
  });

  test('adds a movie, edits tracking and removes it without deleting the Discover card', async ({ page }) => {
    let entry: Record<string, unknown> | null = null;
    const movie = () => ({ id: 1, name: game.name, myMovies: entry, expectedWatchTimeMinutes: 120 });
    await page.route('**/api/movies?*', route => route.fulfill({ json: mediaPage([movie()]) }));
    await page.route('**/api/movies/1', route => {
      expect(route.request().method()).toBe('GET');
      return route.fulfill({ json: movie() });
    });
    await page.route(/\/api\/mymovies(\/9)?$/, route => {
      if (route.request().method() === 'DELETE') {
        entry = null;
        return route.fulfill({ status: 200 });
      }
      entry = { ...route.request().postDataJSON(), id: 9 };
      return route.fulfill({ json: entry });
    });
    await page.goto('/discover?mediaKind=movies&mediaId=1');
    await page.getByRole('button', { name: 'Add to library', exact: true }).click();
    await page.getByRole('button', { name: 'Edit tracking', exact: true }).click();
    await page.locator('input[name=timeSpend]').fill('1');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page).toHaveURL('/discover');
    await page.getByRole('button', { name: 'Open Star Trail' }).click();
    await expect(page.locator('.progress-panel')).toContainText('50%');
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.locator('ion-action-sheet').getByText('Remove from library').click();
    await page.locator('ion-alert').getByText('Remove', { exact: true }).click();
    await expect(page).toHaveURL('/discover');
    await expect(page.getByRole('button', { name: 'Add to backlog: Star Trail' })).toBeVisible();
    expect(entry).toBeNull();
  });

  test('a delayed delete cannot close a different season or leave Discover', async ({ page }) => {
    let deleted = false;
    let finishDelete!: () => void;
    const pending = new Promise<void>(resolve => { finishDelete = resolve; });
    const season = { id: 2, name: 'A new trail', parentSeriesId: 1, parentSeriesName: game.name };
    await page.route('**/api/manage/roles', route => route.fulfill({ json: { roles: ['Editor'] } }));
    await page.route('**/api/series?*', route => route.fulfill({ json: mediaPage([game, season]) }));
    await page.route('**/api/series/1', route => route.fulfill({ json: { ...game, seasons: deleted ? [] : [season] } }));
    await page.route('**/api/series/2', async route => {
      if (route.request().method() !== 'DELETE') return route.fulfill({ json: season });
      await pending;
      deleted = true;
      return route.fulfill({ status: 200 });
    });
    await page.goto('/discover?mediaKind=series&mediaId=1');
    await page.getByRole('link', { name: /A new trail/ }).click();
    await expect(page).toHaveURL('/discover?mediaKind=series&mediaId=2');
    await page.getByRole('button', { name: 'Delete series' }).click();
    await page.locator('ion-alert').getByText('Delete', { exact: true }).click();
    await expect(page.getByText('Deleting from catalog…')).toBeVisible();
    await page.getByRole('link', { name: /Season of Star Trail/ }).click();
    await expect(page.locator('.details-page h1')).toHaveText(game.name);
    finishDelete();
    await expect(page.getByText('Deleting from catalog…')).toHaveCount(0);
    await expect(page).toHaveURL('/discover?mediaKind=series&mediaId=1');
    await expect(page.locator('.details-page h1')).toHaveText(game.name);
    await expect(page.getByRole('link', { name: /A new trail/ })).toHaveCount(0);
  });

  test('an editor can retry a failed catalog delete without losing context', async ({ page }) => {
    let attempts = 0;
    await page.setViewportSize({ width: 320, height: 740 });
    await page.route('**/api/manage/roles', route => route.fulfill({ json: { roles: ['Editor'] } }));
    await page.route('**/api/movies/1', route => {
      if (route.request().method() !== 'DELETE') return route.fulfill({ json: game });
      attempts++;
      return attempts === 1 ? route.fulfill({ status: 409, json: { detail: 'Could not delete this movie.' } })
        : route.fulfill({ status: 200 });
    });
    await page.goto('/library/movies/1');
    const remove = async () => {
      await page.getByRole('button', { name: 'Delete movie' }).click();
      await page.locator('ion-alert').getByText('Delete', { exact: true }).click();
    };
    await remove();
    await expect(page.locator('ion-header [role="alert"]')).toContainText('Could not delete this movie.');
    await expect(page.locator('.details-page h1')).toHaveText(game.name);
    await remove();
    await expect(page.locator('.details-page')).toHaveCount(0);
    await expect(page).toHaveURL('/library');
    expect(attempts).toBe(2);
  });

  test('editing a movie refreshes its Discover card and keeps the detail open', async ({ page }) => {
    let movie = { id: 1, name: game.name };
    await page.route('**/api/manage/roles', route => route.fulfill({ json: { roles: ['Editor'] } }));
    await page.route('**/api/movies?*', route => route.fulfill({ json: mediaPage([movie]) }));
    await page.route('**/api/movies/1', route => {
      if (route.request().method() === 'PUT') movie = route.request().postDataJSON();
      return route.fulfill({ json: movie });
    });
    await page.goto('/discover?mediaKind=movies&mediaId=1');
    await page.getByRole('button', { name: 'Edit movie' }).click();
    const editor = page.locator('.create-dialog');
    await editor.locator('input[name=name]').fill('A New Trail');
    await editor.locator('ion-button[type=submit]').click();
    await expect(editor).toHaveCount(0);
    await expect(page.locator('.details-page h1')).toHaveText('A New Trail');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Open A New Trail' })).toBeVisible();
  });

  test('keeps narrow filters usable and discards a pending search on a media switch', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto('/library');
    const search = page.getByRole('searchbox', { name: 'Search titles' });
    const word = 'ASearchWithoutSpacesThatNeedsToWrapAtTheEdgeOfTheScreen';
    await search.fill(word);
    await expect(page.getByRole('button', { name: 'Remove search: ' + word })).toBeVisible();
    const toolbar = page.locator('app-library-toolbar');
    expect(await toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    const buttons = toolbar.getByRole('group', { name: 'Media type' }).getByRole('button');
    expect(await buttons.evaluateAll(tabs => new Set(tabs.map(t => t.getBoundingClientRect().top)).size)).toBe(1);
    await search.fill('old search');
    await buttons.filter({ hasText: 'Movies' }).click();
    await expect(search).toHaveValue('');
    await expect(page.getByText('No movies saved yet')).toBeVisible();
  });

  test('editor creates, links and unlinks DLC from game details', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const existing = { id: 2, name: 'Orbital', libraryStatus: 4 };
    const dlcs: { id: number; name: string }[] = [];
    await page.route('**/api/manage/roles', route => route.fulfill({ json: { roles: ['Editor'] } }));
    await page.route('**/api/games/1', route => route.fulfill({ json: { ...game, dlcs } }));
    await page.route('**/api/games', route => {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({ name: 'Launch', parentGameId: 1, myGames: null, dlcs: null });
      const created = { ...body, id: 3 };
      dlcs.push(created);
      return route.fulfill({ status: 201, json: created });
    });
    await page.route('**/api/games?*', route => {
      const query = new URL(route.request().url()).searchParams.get('searchString');
      return route.fulfill({ json: mediaPage(query ? [game, existing] : []) });
    });
    await page.route('**/api/games/2/parent', route => {
      const link = dlcs.length === 1;
      expect(route.request().method()).toBe('PUT');
      expect(route.request().postDataJSON()).toEqual({
        parentGameId: link ? 1 : null, expectedParentId: link ? null : 1,
      });
      if (link) dlcs.push(existing);
      else dlcs.pop();
      return route.fulfill({ status: 204 });
    });
    await page.goto('/library?mediaKind=games&mediaId=1');
    const panel = page.locator('app-game-dlc-list');
    await panel.getByText('Add DLC', { exact: true }).click();
    await panel.getByText('Create new DLC').click();
    const dialog = page.locator('.create-dialog');
    await expect(dialog.getByText('Star Trail', { exact: true })).toBeVisible();
    await expect(dialog.locator('app-game-picker')).toHaveCount(0);
    await dialog.locator('input[name=name]').fill('Launch');
    await dialog.locator('ion-button[type=submit]').click();
    await expect(panel.getByRole('link', { name: /Launch/ })).toContainText('Not in library');
    await panel.getByText('Add DLC', { exact: true }).click();
    await panel.getByText('Link existing game').click();
    await panel.getByRole('searchbox').fill('Orbital');
    await expect(panel.locator('app-game-picker')).not.toContainText('Star Trail');
    await panel.getByRole('button', { name: /Orbital/ }).click();
    await page.locator('ion-alert').getByText('Link DLC', { exact: true }).click();
    await expect(panel.getByRole('link', { name: /Orbital/ })).toContainText('In library · Completed');
    await expect.poll(() => panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await panel.getByRole('button', { name: 'Unlink Orbital' }).click();
    await page.locator('ion-alert').getByText('Unlink', { exact: true }).click();
    await expect(panel.getByRole('link', { name: /Orbital/ })).toHaveCount(0);
    await expect(panel.getByRole('link', { name: /Launch/ })).toBeVisible();
    await page.getByRole('button', { name: 'Delete game' }).click();
    await expect(page.locator('ion-alert')).toContainText('All linked DLCs');
  });

  test('DLC cards and parent links are available to readers without edit actions', async ({ page }) => {
    const child = { id: 2, name: 'Orbital', parentGameId: 1, parentGameName: game.name, libraryStatus: 0 };
    await page.route('**/api/games/1', route => route.fulfill({ json: { ...game, dlcs: [child] } }));
    await page.route('**/api/games/2', route => route.fulfill({ json: child }));
    await page.goto('/library?mediaKind=games&mediaId=1');
    const panel = page.locator('app-game-dlc-list');
    await expect(panel).toContainText('In library · On hold');
    await expect(panel.getByRole('button')).toHaveCount(0);
    await panel.getByRole('link', { name: /Orbital/ }).click();
    await page.getByRole('link', { name: 'DLC of Star Trail' }).click();
    await expect(panel).toContainText('Orbital');
  });

  test('DLC parent selection works in the catalog create and edit dialogs', async ({ page }) => {
    let child = { ...game, id: 2, name: 'Orbital', parentGameId: 1, parentGameName: game.name };
    const other = { ...game, id: 3, name: 'Star Trail II' };
    await page.route('**/api/manage/roles', route => route.fulfill({ json: { roles: ['Administrator'] } }));
    await page.route('**/api/games?*', route => route.fulfill({ json: mediaPage([game, other]) }));
    await page.route('**/api/games', route => {
      expect(route.request().postDataJSON()).toMatchObject({ name: 'Orbital', parentGameId: 1 });
      return route.fulfill({ status: 201, json: child });
    });
    await page.route('**/api/games/2', route => {
      if (route.request().method() === 'PUT') {
        expect(route.request().postDataJSON()).toMatchObject({ id: 2, parentGameId: 3, dlcs: null, myGames: null });
        child = { ...child, parentGameId: 3, parentGameName: other.name };
      }
      return route.fulfill({ json: child });
    });

    await page.goto('/library');
    await page.getByRole('button', { name: 'Create new catalog entry' }).click();
    const dialog = page.locator('.create-dialog');
    await dialog.locator('input[name=name]').fill('Orbital');
    await dialog.getByRole('searchbox').fill('Star Trail');
    await dialog.getByRole('button', { name: /Star Trail/ }).first().click();
    await dialog.locator('ion-button[type=submit]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Orbital was created.')).toBeVisible();

    await page.goto('/library?mediaKind=games&mediaId=2');
    await expect(page.locator('app-game-dlc-list')).toHaveCount(0);
    await page.getByRole('button', { name: 'Edit game' }).click();
    await expect(dialog).toContainText('Star Trail');
    await dialog.getByText('Unlink', { exact: true }).click();
    await dialog.getByRole('searchbox').fill('Star Trail II');
    await dialog.getByRole('button', { name: /Star Trail II/ }).click();
    await dialog.locator('ion-button[type=submit]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'DLC of Star Trail II' })).toBeVisible();
  });

  test('fits game details, tabs and session controls on narrow phones', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 832 });
    await mockOwnedGame(page, 4);
    await page.route('**/api/gamingsessions/forecast/8', route => route.fulfill({
      json: { playedHours: 20, remainingHours: 0, weeklyHours: 2, scheduledHours: 0, upcomingSessionCount: 0 },
    }));
    await page.goto('/library?mediaKind=games&mediaId=1');
    const details = page.locator('app-my-game-details .details-page');
    await expect(details.locator('.forecast-panel')).toBeVisible();
    await expect(details.locator('.quick-action').filter({ hasText: 'Completion card' })).toBeVisible();
    const tabs = details.locator('app-detail-tabs ion-label');
    await expect(tabs).toHaveCount(5);
    for (const width of [384, 430, 320]) {
      await page.setViewportSize({ width, height: 832 });
      await expect.poll(() => details.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      expect(await tabs.evaluateAll(labels => labels.filter(el => el.scrollWidth > el.clientWidth)
        .map(el => el.textContent))).toEqual([]);
    }
    await page.route('**/api/quests/for-game/8', route => route.fulfill({ json: [] }));
    await page.route('**/api/media-videos?*', route => route.fulfill({ json: [] }));
    await page.route('**/api/games/1/news', route => route.fulfill({ json: [] }));
    for (const [tab, panel] of [
      ['Sessions', 'app-game-sessions'], ['Gallery', 'app-media-videos'],
      ['Progress', 'app-game-quests'], ['News', 'app-game-news'],
    ]) {
      await details.locator('app-detail-tabs ion-segment-button').filter({ hasText: tab }).click();
      await expect(details.locator(panel)).toBeVisible();
      await expect.poll(() => details.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    }
  });

  test('retries a failed session list and confirms deletion from game details', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 780 });
    await mockOwnedGame(page);
    const session = { id: 18, myGameId: 8, scheduledAt: new Date().toISOString(), durationMinutes: 40 };
    let reads = 0;
    let deleted = false;
    await page.route('**/api/gamingsessions?*', route => {
      if (!route.request().url().includes('myGameId=8')) return route.fulfill({ json: [] });
      if (++reads === 1) return route.fulfill({ status: 503 });
      return route.fulfill({ json: deleted ? [] : [session] });
    });
    await page.route('**/api/gamingsessions/18', route => {
      deleted = route.request().method() === 'DELETE';
      return route.fulfill({ status: 204 });
    });
    await page.goto('/library?mediaKind=games&mediaId=1');
    const details = page.locator('app-my-game-details .details-page');
    await details.locator('app-detail-tabs ion-segment-button').filter({ hasText: 'Sessions' }).click();
    const panel = details.locator('app-game-sessions');
    await expect(panel.getByRole('alert')).toContainText('Sessions could not be loaded');
    await panel.getByRole('button', { name: 'Try again' }).click();
    const remove = panel.getByRole('button', { name: 'Delete session', exact: true });
    await remove.click();
    await panel.getByRole('button', { name: 'Keep' }).click();
    expect(deleted).toBe(false);
    await remove.click();
    await expect.poll(() => details.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await panel.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(panel).toContainText('No sessions planned');
    expect(deleted).toBe(true);
  });

  for (const viaLink of [false, true]) {
    test('opens full details from ' + (viaLink ? 'a tracking link' : 'the Library editor'), async ({ page }) => {
      await mockOwnedGame(page);
      await page.goto(viaLink ? '/library?mediaKind=games&editMediaId=1' : '/library');
      const details = page.locator('app-my-game-details');
      for (let i = 0; i < 2; i++) {
        if (!viaLink || i) await page.getByRole('button', { name: 'Edit tracking for Star Trail' }).click();
        await page.getByRole('button', { name: 'Full details' }).click();
        await expect(page).toHaveURL('/library?mediaKind=games&mediaId=1');
        await expect(details.locator('ion-title').first()).toHaveText('Star Trail');
        await expect(page.locator('ion-modal.add-game-modal.show-modal')).toHaveCount(0);
        if (i === 0) await details.getByRole('button', { name: 'Close', exact: true }).click();
        else await page.keyboard.press('Escape');
        await expect(details).toHaveCount(0);
        await expect(page).toHaveURL('/library');
      }
    });
  }

  test('keeps full details open when returning during the close animation', async ({ page }) => {
    await mockOwnedGame(page);
    await page.goto('/library');
    await page.getByRole('button', { name: 'Open Star Trail' }).click();
    const details = page.locator('app-my-game-details');
    await expect(details.locator('ion-title').first()).toHaveText('Star Trail');
    await page.evaluate(() => new Promise<void>(resolve => {
      document.addEventListener('ionModalWillDismiss', () => history.forward(), { once: true });
      document.addEventListener('ionModalDidDismiss', () => resolve(), { once: true });
      history.back();
    }));
    await expect(details.locator('ion-title').first()).toHaveText('Star Trail');
    await expect(page).toHaveURL('/library?mediaKind=games&mediaId=1');
    await details.getByRole('button', { name: 'Close', exact: true }).click({ timeout: 4000 });
    await expect(details).toHaveCount(0);
  });

  test('adds and updates a library entry', async ({ page }) => {
    let entry: Record<string, unknown> | null = null;
    await page.route('**/api/games?*', route => route.fulfill({ json: mediaPage([{ ...game, myGames: entry }]) }));
    await page.route(/\/api\/mygames(\/8)?$/, route => {
      const create = route.request().method() === 'POST';
      entry = { ...route.request().postDataJSON(), id: 8 };
      return route.fulfill({ status: create ? 201 : 200, json: entry });
    });
    await page.goto('/discover');
    await page.getByRole('button', { name: 'Add to backlog: Star Trail' }).click();
    await page.locator('select[name=priority]').selectOption({ label: '1 · Critical' });
    await page.getByRole('button', { name: 'Add to backlog', exact: true }).click();
    await expect.poll(() => entry).toMatchObject({ gameId: 1, status: 1, priority: 1 });
    await page.goto('/library');
    await expect(page.locator('app-library-card app-media-priority-badge')).toHaveText('1 · Critical');
    await page.getByRole('button', { name: 'Edit tracking for Star Trail' }).click();
    await page.locator('select[name=priority]').selectOption({ label: '4 · Low' });
    await page.locator('input[name=timeSpend]').fill('4');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect.poll(() => entry).toMatchObject({ id: 8, timeSpend: 4, priority: 4 });
    await page.getByText('Filters & sort', { exact: true }).click();
    await page.getByLabel('Sort media').selectOption('priority-asc');
    const priority = page.getByRole('group', { name: 'Filter by priority' });
    await priority.getByText('4 · Low').click();
    const filtered = page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.searchParams.get('sortBy') === 'priority-asc' && url.searchParams.getAll('priorities').join() === '0,4';
    });
    await priority.getByText('Unset').click();
    await filtered;
    await page.getByRole('group', { name: 'Library layout' }).getByRole('button', { name: 'List' }).click();
    await expect(page.locator('app-library-list-row app-media-priority-badge')).toHaveText('4 · Low');
  });

  test('quest editing keeps failed drafts, clears the deep link, and supports Undo on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const quest = { id: 11, title: 'Read one chapter', notes: 'Original', type: 1, priority: 1, recurrence: 0 };
    await page.route('**/api/quests/board', route => route.fulfill({ json: { ...board, quests: [quest] } }));
    const writes: unknown[] = [];
    await page.route('**/api/quests/11', route => {
      const data = route.request().postDataJSON();
      writes.push(data);
      return writes.length === 1 ? route.fulfill({ status: 500 })
        : route.fulfill({ json: { quest: { ...quest, ...data } } });
    });
    await page.goto('/quests?questId=11&keep=1');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport();
    await dialog.getByLabel('Title').fill('Read two chapters');
    await dialog.getByRole('button', { name: 'Today' }).click();
    expect(writes).toHaveLength(0);
    await dialog.getByRole('tab', { name: 'Notes' }).click();
    await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
    await dialog.locator('textarea').fill('');
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('Could not save');
    await dialog.getByRole('tab', { name: 'Details' }).click();
    await expect(dialog.getByLabel('Title')).toHaveValue('Read two chapters');
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/quests\?keep=1$/);
    expect(writes[1]).toMatchObject({ title: 'Read two chapters', notes: '', clearDueDate: false });
    const card = page.locator('app-quest-card').filter({ hasText: 'Read two chapters' });
    await card.getByRole('button', { name: 'Delete quest' }).click();
    await expect(card).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(card).toBeVisible();
    expect(writes).toHaveLength(2);
  });

  test('recovers from a board error and clears a pending quest search immediately', async ({ page }) => {
    let failed = false;
    const quest = { id: 1, title: 'Make tea', dueDate: '2020-04-05' };
    await page.route('**/api/quests/board', route => {
      if (failed) return route.fulfill({ json: { ...board, quests: [quest] } });
      failed = true;
      return route.fulfill({ status: 500 });
    });
    await page.goto('/quests');
    await expect(page.getByText('Nothing needs your attention here')).toHaveCount(0);
    await page.getByRole('button', { name: 'Try again' }).click();
    const search = page.getByLabel('Search quests, notes and tags');
    await search.fill('no results');
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await page.waitForTimeout(300);
    await expect(search).toHaveValue('');
    await expect(page.locator('app-quest-card')).toContainText(quest.title);
    await search.fill('no results');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(search).toHaveValue('');
    await expect(page.locator('app-quest-card')).toContainText(quest.title);
  });

  test('retries missing quest counts on Home and opens the matching due list', async ({ page }) => {
    const quest = { id: 3, title: 'Read the next chapter', dueDate: '2020-03-01' };
    let reads = 0;
    await page.route('**/api/quests/board', route => ++reads === 1
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: { ...board, quests: [quest] } }));
    await page.goto('/home');
    await expect(page.getByRole('alert')).toContainText('Could not refresh quests');
    await expect(page.locator('app-dashboard-focus')).toContainText('Quest counts unavailable');
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByRole('link', { name: /1 quest needs attention/ }).click();
    await expect(page).toHaveURL(/\/quests\?filter=today$/);
    await expect(page.locator('app-quest-card')).toContainText(quest.title);
  });

  test('opens a future session from Home, retries completion and updates Home on return', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const start = new Date();
    start.setDate(start.getDate() + 8);
    start.setHours(14, 0, 0, 0);
    const session = { id: 12, gameName: null, scheduledAt: start.toISOString(), durationMinutes: 60, completed: false };
    const writes: boolean[] = [];
    await page.route('**/api/gamingsessions?*', route => {
      const query = new URL(route.request().url()).searchParams;
      const included = new Date(query.get('from')!) <= start && start < new Date(query.get('to')!);
      return route.fulfill({ json: included ? [session] : [] });
    });
    await page.route('**/api/gamingsessions/12', route => {
      const data = route.request().postDataJSON();
      writes.push(data.completed);
      if (writes.length === 1) return route.fulfill({ status: 500 });
      Object.assign(session, data);
      return route.fulfill({ json: session });
    });
    await page.goto('/home');
    await page.getByRole('link', { name: /Gaming session.*View session/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Edit gaming session');
    await dialog.getByLabel('Notes').fill('Keep these notes');
    const complete = dialog.getByRole('button', { name: 'Complete', exact: true });
    await complete.click();
    await expect(dialog.getByRole('alert')).toContainText('could not be saved');
    await expect(dialog.getByLabel('Notes')).toHaveValue('Keep these notes');
    await complete.click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/weekly-schedule$/);
    expect(writes).toEqual([true, true]);
    await expect(page.locator('.schedule-block--done')).toBeInViewport();
    await expect(page.locator('.day-heading').first()).toBeInViewport({ ratio: .99 });
    await expect(page.locator('.day-heading').last()).toBeInViewport({ ratio: .99 });
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Home', exact: true }).click();
    await expect(page.locator('app-dashboard-focus')).toContainText('Plan a session');
  });

  test('opens a reminder from inside the planner and clears an externally removed session', async ({ page }) => {
    const start = new Date();
    start.setHours(14, 0, 0, 0);
    const session = { id: 23, gameName: 'Star Trail', scheduledAt: start.toISOString(), durationMinutes: 45 };
    let removed = false;
    await page.route('**/api/gamingsessions?*', route => route.fulfill({ json: removed ? [] : [session] }));
    await page.route('**/api/gamingsessions/23', route => {
      removed = true;
      return route.fulfill({ status: 404 });
    });
    await page.goto('/weekly-schedule');
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await page.getByRole('button', { name: 'Open notifications' }).click();
    await page.getByRole('link', { name: /Star Trail session at/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Edit gaming session');
    await dialog.getByRole('button', { name: 'Complete', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('no longer on the schedule');
    await expect(page).toHaveURL(/\/weekly-schedule$/);
    await expect(page.locator('.schedule-block--session')).toHaveCount(0);
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page.locator('.overview-event--session')).toHaveCount(0);
  });

  test('keeps the planner and overview on the same week and confirms session deletion on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const start = new Date();
    start.setDate(start.getDate() + 7);
    start.setHours(12, 0, 0, 0);
    const session = { id: 19, gameName: 'Next week', scheduledAt: start.toISOString(), durationMinutes: 60 };
    let deleted = false;
    await page.route('**/api/gamingsessions?*', route => route.fulfill({ json: deleted ? [] : [session] }));
    await page.route('**/api/gamingsessions/19', route => {
      deleted = route.request().method() === 'DELETE';
      return route.fulfill({ status: 204 });
    });
    await page.goto('/weekly-schedule');
    await expect(page.locator('.day-heading--today')).toBeInViewport({ ratio: .95 });
    await page.getByRole('button', { name: 'Next week' }).click();
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    const event = page.locator('.overview-event--session');
    await expect(event).toContainText('Next week');
    await event.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.getByRole('button', { name: 'Keep' }).click();
    expect(deleted).toBe(false);
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(event).toHaveCount(0);
    expect(deleted).toBe(true);
    await page.getByRole('button', { name: 'Planner', exact: true }).click();
    await expect(page.locator('.day-heading').first()).toBeVisible();
    await expect(page.locator('.day-heading--today, .schedule-block--session')).toHaveCount(0);
  });

  test('completes a recurring quest and receives the next occurrence', async ({ page }) => {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    const quest = { id: 5, title: 'Daily walk', completed: false, type: 1, priority: 1, recurrence: 1,
      dueDate: today.toISOString(), tags: [], subtasks: [], rewardXp: 75, sortOrder: 1 };
    await page.route('**/api/quests/board', route => route.fulfill({ json: { ...board, quests: [quest] } }));
    await page.route('**/api/quests/5', route => route.fulfill({ json: {
      quest: { ...quest, completed: true }, totalXp: 75, unlockedAchievements: [],
      spawnedQuest: { ...quest, id: 6, title: 'Next walk', dueDate: tomorrow.toISOString() },
    } }));
    await page.goto('/quests');
    const saved = page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/quests/5'));
    await page.getByRole('button', { name: 'Toggle complete' }).first().click();
    expect((await saved).postDataJSON()).toMatchObject({ completed: true });
    await page.getByRole('button', { name: 'View upcoming quests' }).click();
    await expect(page.getByText('Next walk', { exact: true }).first()).toBeVisible();
  });

  test('schedules and completes a gaming session', async ({ page }) => {
    await page.route(/\/api\/gamingsessions(\/9)?$/, route => {
      if (route.request().method() === 'GET') return route.fallback();
      return route.fulfill({ json: { ...route.request().postDataJSON(), id: 9, gameName: null } });
    });
    await page.goto('/weekly-schedule');
    await page.locator('.schedule-slot').nth(10).click();
    await page.locator('.slot-choice--session').click();
    await page.locator('.schedule-block--session').click();
    const saved = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith('/gamingsessions/9'));
    await page.getByRole('button', { name: 'Complete', exact: true }).click();
    expect((await saved).postDataJSON()).toMatchObject({ id: 9, completed: true });
    await expect(page.locator('.schedule-block--session.schedule-block--done')).toBeVisible();
  });
});
