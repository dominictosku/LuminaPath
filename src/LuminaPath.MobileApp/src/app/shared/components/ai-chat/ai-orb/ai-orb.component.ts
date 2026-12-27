import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  effect,
  input,
  signal,
} from '@angular/core';

import { AiOrbScene } from './ai-orb.scene';
import { AiOrbState } from './ai-orb.state';

/**
 * Deferred Three.js orb rendered in the AI chat panel.
 * Reads the active theme accent CSS variables from the host element so the orb
 * automatically harmonizes with whichever media mode (Games/Anime/Movies/Series)
 * the user is viewing, and falls back to a pure CSS glow orb if WebGL fails.
 */
@Component({
  selector: 'app-ai-orb',
  templateUrl: './ai-orb.component.html',
  styleUrl: './ai-orb.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiOrbComponent implements AfterViewInit, OnDestroy {
  readonly state = input<AiOrbState>('idle');
  /** Increment to trigger a brief luminous pulse (e.g. on incoming tokens or tool calls). */
  readonly pulseTick = input(0);
  readonly size = input(42);

  @ViewChild('host', { static: true }) private readonly hostRef!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private readonly canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly webglFallback = signal(false);

  private scene: AiOrbScene | null = null;
  private initialized = false;
  private lastPulse = 0;

  constructor() {
    effect(() => {
      const nextState = this.state();
      if (!this.initialized || !this.scene) return;
      const { accentA, accentB } = this.readThemeAccents();
      this.scene.setState(nextState, accentA, accentB);
    });

    effect(() => {
      const tick = this.pulseTick();
      if (!this.initialized || !this.scene || tick === this.lastPulse) return;
      this.lastPulse = tick;
      this.scene.triggerPulse(this.state() === 'tool' ? 1.0 : 0.55);
    });
  }

  ngAfterViewInit(): void {
    const scene = new AiOrbScene();
    const ok = scene.init(this.canvasRef.nativeElement, this.hostRef.nativeElement);
    if (!ok) {
      this.webglFallback.set(true);
      return;
    }

    this.scene = scene;
    this.initialized = true;
    this.lastPulse = this.pulseTick();
    const { accentA, accentB } = this.readThemeAccents();
    scene.setState(this.state(), accentA, accentB);
  }

  ngOnDestroy(): void {
    this.scene?.dispose();
    this.scene = null;
    this.initialized = false;
  }

  private readThemeAccents(): { accentA: string; accentB: string } {
    if (typeof window === 'undefined' || !this.hostRef?.nativeElement) {
      return { accentA: '#60a5fa', accentB: '#22d3ee' };
    }
    const styles = getComputedStyle(this.hostRef.nativeElement);
    const accentA = styles.getPropertyValue('--app-theme-accent').trim() || '#60a5fa';
    const accentB = styles.getPropertyValue('--app-theme-accent-2').trim() || '#22d3ee';
    return { accentA, accentB };
  }
}
