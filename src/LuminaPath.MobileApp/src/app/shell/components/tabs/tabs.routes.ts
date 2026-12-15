import { libraryRoutes } from '../../../features/library/library.routes';
import { Routes } from '@angular/router';
import { TabsPage } from './tabs.page';
import { authChildGuard, authGuard } from '../../../core/guards/auth.guard';

export const routes: Routes = [
  {
    path: '',
    component: TabsPage,
    canActivate: [authGuard],
    canActivateChild: [authChildGuard],
    children: [
      {
        path: 'home',
        loadComponent: () =>
          import('../../../features/dashboard/pages/home.page').then((m) => m.HomePage),
      },
      ...libraryRoutes,
      {
        path: 'discover',
        data: { discover: true },
        loadComponent: () =>
          import('../../../features/library/pages/library.page').then((m) => m.LibraryPage),
      },
      {
        path: 'browse',
        redirectTo: '/discover/releases',
        pathMatch: 'full',
      },
      {
        path: 'discover/releases',
        loadComponent: () =>
          import('../../../features/release-calendar/pages/browse.page').then((m) => m.BrowsePage),
      },
      {
        path: 'weekly-schedule',
        loadComponent: () =>
          import('../../../features/planning/schedule/pages/weekly-schedule.page').then((m) => m.WeeklySchedulePage),
      },
      {
        path: 'statistic',
        loadComponent: () =>
          import('../../../features/statistics/pages/statistic.page').then((m) => m.StatisticPage),
      },
      {
        path: 'quests',
        loadComponent: () =>
          import('../../../features/quests/pages/quest-board.page').then((m) => m.QuestBoardPage),
      },
      {
        path: 'skill-tree',
        data: { preload: false },
        loadComponent: () =>
          import('../../../features/skill-tree/pages/skill-tree.page').then((m) => m.SkillTreePage),
      },
      {
        path: 'notifications',
        loadComponent: () =>
          import('../../../features/notifications/pages/notifications.page').then((m) => m.NotificationsPage),
      },
      {
        path: 'profile',
        loadComponent: () =>
          import('../../../features/profile/pages/profile.page').then((m) => m.ProfilePage),
      },
      {
        path: 'friends',
        data: { preload: false },
        loadComponent: () =>
          import('../../../features/social/pages/friends.page').then((m) => m.FriendsPage),
      },
      {
        path: 'chat/:userId',
        data: { preload: false },
        loadComponent: () =>
          import('../../../features/social/pages/chat.page').then((m) => m.ChatPage),
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('../../../features/profile/pages/settings.page').then((m) => m.SettingsPage),
      },
      {
        path: '',
        redirectTo: '/home',
        pathMatch: 'full',
      },
    ],
  }
];
