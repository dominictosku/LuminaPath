import { Injectable } from '@angular/core';
import { MyMediaBaseService } from 'src/app/shared/services/my-media-base.service';
import { MySeries } from '../models/series.model';

@Injectable({
  providedIn: 'root',
})
export class MySeriesService extends MyMediaBaseService<MySeries> {
  constructor() {
    super('myseries', 'seriesId', true);
  }
}
