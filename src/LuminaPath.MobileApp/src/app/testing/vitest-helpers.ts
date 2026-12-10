import { Mock, vi } from 'vitest';

export type SpyObj<T> = T & {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R ? Mock<(...args: A) => R> : T[K];
};

/**
 * Typed Vitest helper mirroring Jasmine's `createSpyObj` for clean service
 * mocking across Angular unit tests.
 */
export function createSpyObj<T extends object>(
  methods: readonly (keyof T)[],
  properties?: Partial<T>,
): SpyObj<T> {
  const target: Record<PropertyKey, unknown> = { ...(properties ?? {}) };
  for (const method of methods) {
    target[method] = vi.fn();
  }
  return target as SpyObj<T>;
}

/** Flush queued Promises and macrotasks in Zoneless / Vitest unit tests. */
export async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
