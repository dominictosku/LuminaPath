import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { of } from 'rxjs';

import { PaginateResult } from 'src/app/core/entities/paginated-result';
import { RequestCache } from 'src/app/core/services/request-cache.service';
import { createSpyObj, flushMicrotasks } from 'src/app/testing/vitest-helpers';
import { AnimeService } from 'src/app/media/services/anime.service';
import { GameService } from 'src/app/media/services/game.service';
import { MovieService } from 'src/app/media/services/movie.service';
import { QuestBoardService } from '../../quests/services/quest-board.service';
import { BrowseService } from '../../release-calendar/services/browse.service';
import { SeriesService } from 'src/app/media/services/series.service';
import { JourneyPage } from './journey.page';

function pageOf<T>(items: T[]): PaginateResult<T> {
  const page = new PaginateResult<T>();
  page.data = items;
  return page;
}

describe('JourneyPage', () => {
  let fixture: ComponentFixture<JourneyPage>;
  let component: JourneyPage;

  beforeEach(async () => {
    const gameService = createSpyObj<GameService>(['getAll']);
    const animeService = createSpyObj<AnimeService>(['getAll']);
    const movieService = createSpyObj<MovieService>(['getAll']);
    const seriesService = createSpyObj<SeriesService>(['getAll']);
    const questBoardService = createSpyObj<QuestBoardService>(['getBoard']);
    const browseService = createSpyObj<BrowseService>(['getGameReleases', 'getAnimeReleases']);

    gameService.getAll.mockReturnValue(of(pageOf([])));
    animeService.getAll.mockReturnValue(of(pageOf([])));
    movieService.getAll.mockReturnValue(of(pageOf([])));
    seriesService.getAll.mockReturnValue(of(pageOf([])));
    questBoardService.getBoard.mockResolvedValue({
      xp: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      quests: [],
      skills: [],
      folders: [],
      achievements: [],
    });
    browseService.getGameReleases.mockReturnValue(of([
      {
        id: 50,
        name: 'Horizon Release',
        description: '',
        releaseDate: new Date(Date.now() + 86_400_000 * 10).toISOString(),
        genre: 'RPG',
        kind: 'games',
        addedCount: 1,
        image: null,
      },
    ]));
    browseService.getAnimeReleases.mockReturnValue(of([]));

    TestBed.configureTestingModule({
      imports: [JourneyPage],
      providers: [
        provideIonicAngular(),
        provideRouter([]),
        { provide: GameService, useValue: gameService },
        { provide: AnimeService, useValue: animeService },
        { provide: MovieService, useValue: movieService },
        { provide: SeriesService, useValue: seriesService },
        { provide: QuestBoardService, useValue: questBoardService },
        { provide: BrowseService, useValue: browseService },
      ],
    });
    await TestBed.compileComponents();
    TestBed.inject(RequestCache).openScope('journey-test');

    fixture = TestBed.createComponent(JourneyPage);
    component = fixture.componentInstance;
  });

  it('loads milestones and falls back gracefully when WebGL is unavailable in jsdom', async () => {
    fixture.detectChanges();
    await flushMicrotasks();
    fixture.detectChanges();

    expect(component).toBeTruthy();
    expect(component.categoryCount('release')).toBe(1);
    expect(component.categoryCount(null)).toBe(1);
  });
});
