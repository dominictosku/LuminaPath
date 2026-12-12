const runtimeConfig = (globalThis as {
  __LUMINAPATH_CONFIG__?: {
    apiEndpoint?: string;
  };
}).__LUMINAPATH_CONFIG__;

function resolveRuntimeEndpoint(): string {
  // The container writes env.js after the build. Its last endpoint is needed
  // to find the same account's cache if env.js is unreachable on an offline launch.
  const configured = runtimeConfig?.apiEndpoint?.trim();
  const key = 'luminapath.runtimeApiEndpoint';
  const defaultEndpoint = 'https://luminapath.luminakeep.com/api';
  try {
    if (configured) {
      globalThis.localStorage?.setItem(key, configured);
      return configured;
    }
    return globalThis.localStorage?.getItem(key) || defaultEndpoint;
  } catch {
    return configured || defaultEndpoint;
  }
}

export const environment = {
  production: true,
  endpoint: resolveRuntimeEndpoint(),
};
