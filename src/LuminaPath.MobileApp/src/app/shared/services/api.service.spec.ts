import { MediaFilter } from 'src/app/core/entities/media-filter';
import { HttpClient } from '@angular/common/http';
import { ApiEndpointService } from 'src/app/core/services/api-endpoint.service';
import { ApiService } from './api.service';

class TestApiService extends ApiService<unknown> {
  get url() {
    return this.apiUrl;
  }
}

describe('ApiService', () => {
  let service: TestApiService;

  beforeEach(() => {
    service = new TestApiService({} as HttpClient, new ApiEndpointService(), 'games');
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('sends selected priorities as repeated query parameters including zero', () => {
    const get = vi.fn();
    const api = new TestApiService({ get } as unknown as HttpClient, new ApiEndpointService(), 'games');
    const filter = new MediaFilter();
    filter.Priorities = [0, 2, 4];
    filter.SortBy = 'priority-asc';
    api.getAll(filter);
    const params = get.mock.calls[0][1].params;
    expect(params.getAll('priorities')).toEqual(['0', '2', '4']);
    expect(params.get('sortBy')).toBe('priority-asc');
  });

  it('builds endpoint URLs through ApiEndpointService', () => {
    expect(service.url).toBe('https://localhost:7013/api/games');
  });
});
