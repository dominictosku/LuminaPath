import { resolveOrbTargets, statusCopyForOrbState } from './ai-orb.state';

describe('ai-orb.state', () => {
  it('ramps speed and turbulence from idle through thinking to tool calls', () => {
    const idle = resolveOrbTargets('idle', '#60a5fa', '#22d3ee');
    const thinking = resolveOrbTargets('thinking', '#60a5fa', '#22d3ee');
    const tool = resolveOrbTargets('tool', '#60a5fa', '#22d3ee');
    const error = resolveOrbTargets('error', '#60a5fa', '#22d3ee');

    expect(thinking.speed).toBeGreaterThan(idle.speed);
    expect(tool.speed).toBeGreaterThan(thinking.speed);
    expect(tool.amplitude).toBeGreaterThan(idle.amplitude);
    expect(tool.colorA).toBe('#fbbf24');
    expect(error.colorA).toBe('#fb7185');
  });

  it('returns clear user-facing status copy for every orb state', () => {
    expect(statusCopyForOrbState('idle')).toContain('Ask');
    expect(statusCopyForOrbState('thinking')).toContain('Thinking');
    expect(statusCopyForOrbState('tool')).toContain('Checking');
    expect(statusCopyForOrbState('streaming')).toContain('Writing');
    expect(statusCopyForOrbState('error')).toContain('wrong');
  });
});
