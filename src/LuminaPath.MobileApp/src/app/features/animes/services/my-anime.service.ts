import { Injectable } from '@angular/core';
import { MyMediaBaseService } from 'src/app/shared/services/my-media-base.service';
import { MyAnime } from '../models/animes.model';

@Injectable({
  providedIn: 'root',
})
export class MyAnimeService extends MyMediaBaseService<MyAnime> {
  constructor() {
    super('myanimes', 'animeId', true);
  }
}
