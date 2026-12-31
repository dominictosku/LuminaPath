import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  computed,
  effect,
  input,
  signal,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { IonIcon } from '@ionic/angular/standalone';

import { BacklogItem, KIND_ICONS, StatisticKind, libraryKindFor } from 'src/app/media/models/backlog-item.model';
import {
  GalaxyCluster,
  GalaxyScope,
  GalaxyStar,
  buildGalaxyLayout,
  filterGalaxyItems,
} from '../../domain/media-galaxy.layout';
import { GalaxyHoverEvent, MediaGalaxyScene } from './media-galaxy.scene';

type ScopeOption = {
  value: GalaxyScope;
  label: string;
};

const SCOPE_OPTIONS: readonly ScopeOption[] = [
  { value: 'all', label: 'All' },
  { value: 'completed', label: 'Completed' },
  { value: 'active', label: 'Active' },
  { value: 'favorites', label: 'Top rated' },
];

/**
 * Interactive 3D Media Galaxy for the Statistics page.
 * Lazy-loaded via `@defer` when the user toggles into Galaxy view so Three.js
 * stays completely out of the initial statistics bundle.
 */
@Component({
  selector: 'app-statistic-media-galaxy',
  templateUrl: './statistic-media-galaxy.component.html',
  styleUrl: './statistic-media-galaxy.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, DecimalPipe, RouterLink, IonIcon],
})
export class StatisticMediaGalaxyComponent implements AfterViewInit, OnDestroy {
  readonly items = input<BacklogItem[]>([]);
  readonly paused = input(false);

  @ViewChild('stage', { static: true }) private readonly stageRef!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private readonly canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly scopeOptions = SCOPE_OPTIONS;
  protected readonly scope = signal<GalaxyScope>('all');
  protected readonly activeKind = signal<StatisticKind | null>(null);
  protected readonly selectedStar = signal<GalaxyStar | null>(null);
  protected readonly hoverState = signal<GalaxyHoverEvent | null>(null);
  protected readonly autoRotate = signal(true);
  protected readonly webglUnavailable = signal(false);

  protected readonly scopedItems = computed(() => filterGalaxyItems(this.items(), this.scope()));
  protected readonly layout = computed(() => buildGalaxyLayout(this.scopedItems()));

  protected readonly navigableStars = computed(() => {
    const kind = this.activeKind();
    const stars = this.layout().stars;
    return kind ? stars.filter((star) => star.item.kind === kind) : stars;
  });

  protected readonly scopeCounts = computed<Record<GalaxyScope, number>>(() => {
    const all = this.items();
    return {
      all: all.length,
      completed: filterGalaxyItems(all, 'completed').length,
      active: filterGalaxyItems(all, 'active').length,
      favorites: filterGalaxyItems(all, 'favorites').length,
    };
  });

  protected readonly totalHours = computed(() =>
    Math.round(this.scopedItems().reduce((sum, item) => sum + item.consumedHours, 0)),
  );

  private scene: MediaGalaxyScene | null = null;
  private initialized = false;

  constructor() {
    effect(() => {
      const nextLayout = this.layout();
      if (!this.initialized || !this.scene) return;
      this.scene.setLayout(nextLayout);
      const current = this.selectedStar();
      if (current && !nextLayout.stars.some((star) => star.key === current.key)) {
        this.selectedStar.set(null);
      }
    });

    effect(() => {
      const kind = this.activeKind();
      this.scene?.setActiveKind(kind);
    });

    effect(() => {
      this.scene?.setPaused(this.paused());
    });
  }

  ngAfterViewInit(): void {
    const scene = new MediaGalaxyScene({
      onHover: (event) => this.hoverState.set(event),
      onSelect: (star) => this.selectedStar.set(star),
    });

    const ok = scene.init(this.canvasRef.nativeElement, this.stageRef.nativeElement);
    if (!ok) {
      this.webglUnavailable.set(true);
      return;
    }

    this.scene = scene;
    this.initialized = true;
    scene.setAutoRotate(this.autoRotate());
    scene.setPaused(this.paused());
    scene.setLayout(this.layout());
    scene.setActiveKind(this.activeKind());
  }

  ngOnDestroy(): void {
    this.scene?.dispose();
    this.scene = null;
    this.initialized = false;
  }

  setScope(scope: GalaxyScope): void {
    if (this.scope() === scope) return;
    this.scope.set(scope);
    this.selectedStar.set(null);
  }

  selectCluster(cluster: GalaxyCluster | null): void {
    if (!cluster || this.activeKind() === cluster.kind) {
      this.activeKind.set(null);
      this.scene?.resetView();
      return;
    }
    this.activeKind.set(cluster.kind);
    this.selectedStar.set(null);
    this.scene?.focusCluster(cluster);
  }

  toggleAutoRotate(): void {
    const next = !this.autoRotate();
    this.autoRotate.set(next);
    this.scene?.setAutoRotate(next);
  }

  resetView(): void {
    this.activeKind.set(null);
    this.selectedStar.set(null);
    this.scene?.resetView();
  }

  closeInspector(): void {
    this.selectedStar.set(null);
    this.scene?.focusStar(null);
  }

  stepSelection(delta: 1 | -1): void {
    const list = this.navigableStars();
    if (!list.length) return;
    const current = this.selectedStar();
    const index = current ? list.findIndex((star) => star.key === current.key) : -1;
    const nextIndex = index < 0 ? 0 : (index + delta + list.length) % list.length;
    const target = list[nextIndex];
    this.selectedStar.set(target);
    this.scene?.focusStar(target.key);
  }

  kindIcon(kind: StatisticKind): string {
    return KIND_ICONS[kind];
  }

  libraryLinkParams(item: BacklogItem): { mediaKind: string; mediaId: number } {
    return { mediaKind: libraryKindFor(item.kind), mediaId: item.id };
  }
}
