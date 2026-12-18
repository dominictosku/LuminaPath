import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ApiService } from 'src/app/shared/services/api.service';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';
import { MyGame } from '../models/games.model';
import { UserGameAchievement } from '../models/my-game.model';

export type AddMyGameRequest = {
  id: number;
  gameId: number;
  status: number;
  timeSpend: number | null;
  priority?: number | null;
  rating?: number | null;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  personalNotes?: string | null;
};

@Injectable({
  providedIn: 'root',
})
export class MyGameService extends ApiService<MyGame> {
  constructor() {
    const httpClient = inject(HttpClient);
    const apiEndpoint = inject(ApiEndpointService);

    super(httpClient, apiEndpoint, 'mygames');
  }

  addToLibrary(gameId: number, details: Omit<AddMyGameRequest, 'id' | 'gameId'>) {
    const request: AddMyGameRequest = {
      id: 0,
      gameId,
      ...details,
    };

    return this.post(request as MyGame);
  }

  updateLibraryEntry(myGameId: number, gameId: number, details: Omit<AddMyGameRequest, 'id' | 'gameId'>) {
    const request: AddMyGameRequest = {
      id: myGameId,
      gameId,
      ...details,
    };

    return this.put(myGameId, request as MyGame);
  }

  getAchievements(myGameId: number) {
    return this.http.get<UserGameAchievement[]>(`${this.apiUrl}/${myGameId}/achievements`, {
      withCredentials: true,
    });
  }
}
