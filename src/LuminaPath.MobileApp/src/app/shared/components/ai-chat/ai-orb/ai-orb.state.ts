export type AiOrbState = 'idle' | 'thinking' | 'tool' | 'streaming' | 'error';

export type AiOrbVisualTargets = {
  speed: number;
  amplitude: number;
  intensity: number;
  ringOpacity: number;
  ringSpeed: number;
  colorA: string;
  colorB: string;
};

/**
 * Derive target shader parameters for each AI assistant state, blending with
 * the active theme accents so the orb stays cohesive across media modes.
 */
export function resolveOrbTargets(
  state: AiOrbState,
  accentA = '#60a5fa',
  accentB = '#22d3ee',
): AiOrbVisualTargets {
  switch (state) {
    case 'thinking':
      return {
        speed: 2.35,
        amplitude: 0.16,
        intensity: 1.18,
        ringOpacity: 0.55,
        ringSpeed: 1.65,
        colorA: '#818cf8',
        colorB: accentB,
      };
    case 'tool':
      return {
        speed: 3.1,
        amplitude: 0.21,
        intensity: 1.32,
        ringOpacity: 0.78,
        ringSpeed: 2.6,
        colorA: '#fbbf24',
        colorB: accentB,
      };
    case 'streaming':
      return {
        speed: 2.0,
        amplitude: 0.13,
        intensity: 1.24,
        ringOpacity: 0.42,
        ringSpeed: 1.2,
        colorA: accentA,
        colorB: '#38bdf8',
      };
    case 'error':
      return {
        speed: 0.65,
        amplitude: 0.05,
        intensity: 0.92,
        ringOpacity: 0.25,
        ringSpeed: 0.35,
        colorA: '#fb7185',
        colorB: '#f43f5e',
      };
    case 'idle':
    default:
      return {
        speed: 0.85,
        amplitude: 0.075,
        intensity: 0.95,
        ringOpacity: 0.22,
        ringSpeed: 0.45,
        colorA: accentA,
        colorB: accentB,
      };
  }
}

export function statusCopyForOrbState(state: AiOrbState): string {
  switch (state) {
    case 'thinking':
      return 'Thinking…';
    case 'tool':
      return 'Checking your LuminaPath data…';
    case 'streaming':
      return 'Writing response…';
    case 'error':
      return 'Something went wrong — try again.';
    case 'idle':
    default:
      return 'Ask about releases, your library, or your plan.';
  }
}
