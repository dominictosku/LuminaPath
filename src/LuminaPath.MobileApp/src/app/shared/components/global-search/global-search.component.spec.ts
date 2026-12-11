import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { GlobalSearchService } from 'src/app/shared/services/global-search.service';
import { GlobalSearchComponent } from './global-search.component';

describe('GlobalSearchComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GlobalSearchComponent],
      providers: [
        provideRouter([]),
        GlobalSearchService,
      ],
    }).compileComponents();
  });

  it('ignores synthetic keydown events without a key (e.g. Android autofill)', () => {
    const fixture = TestBed.createComponent(GlobalSearchComponent);
    const searchService = TestBed.inject(GlobalSearchService);
    fixture.detectChanges();

    // Chromium/Android WebView autofill dispatches a plain Event('keydown') with key === undefined.
    const syntheticEvent = new Event('keydown') as KeyboardEvent;
    expect(() => fixture.componentInstance.handleKeydown(syntheticEvent)).not.toThrow();
    expect(searchService.isOpen()).toBe(false);
  });

  it('opens on Ctrl+K and closes on Escape', () => {
    const fixture = TestBed.createComponent(GlobalSearchComponent);
    const searchService = TestBed.inject(GlobalSearchService);
    vi.spyOn(searchService, 'search').mockReturnValue(of([]));
    fixture.detectChanges();

    const openEvent = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true });
    fixture.componentInstance.handleKeydown(openEvent);
    expect(searchService.isOpen()).toBe(true);
    expect(openEvent.defaultPrevented).toBe(true);

    const closeEvent = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    fixture.componentInstance.handleKeydown(closeEvent);
    expect(searchService.isOpen()).toBe(false);
    expect(closeEvent.defaultPrevented).toBe(true);
  });
});
