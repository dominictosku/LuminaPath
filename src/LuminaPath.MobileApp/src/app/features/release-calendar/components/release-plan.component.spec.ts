import { Game, MyGame } from 'src/app/media/models/games.model';
import { GameStatus } from 'src/app/media/models/library-status.model';
import { ReleasePlanComponent } from './release-plan.component';

describe('ReleasePlanComponent forecasts', () => {
  it('distinguishes unknown duration from time remaining at the weekly pace', () => {
    const plan = new ReleasePlanComponent();
    const game = new Game();
    game.myGames = new MyGame(1);
    game.myGames.status = GameStatus.Playing;
    game.myGames.timeSpend = 10;

    expect(plan.forecastLabel(game)).toBe('Estimate unavailable');
    game.playtime = 25;
    expect(plan.forecastLabel(game)).toBe('15h left · about 2 weeks');
    game.playtime = 10;
    expect(plan.forecastLabel(game)).toBe('0h left');
  });
});
