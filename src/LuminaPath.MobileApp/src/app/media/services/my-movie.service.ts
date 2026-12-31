import { Injectable } from '@angular/core';
import { MyMediaBaseService } from 'src/app/shared/services/my-media-base.service';
import { MyMovie } from '../models/movies.model';

@Injectable({
  providedIn: 'root',
})
export class MyMovieService extends MyMediaBaseService<MyMovie> {
  constructor() {
    super('mymovies', 'movieId', false);
  }
}
