import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Pages allowed by the Angular offline route guard need code on the first offline launch.
const offlineEntries = new Set([
  'src/app/core/auth/pages/login/login.page.ts',
  'src/app/shared/components/tabs/tabs.routes.ts',
  'src/app/features/dashboard/pages/home.page.ts',
  'src/app/features/library/pages/library.page.ts',
  'src/app/features/statistic/pages/statistic.page.ts',
]);

/** Prefetch the shell and offline pages. Other dynamic routes stay on demand. */
export function finalizePwaCache(output) {
  const manifestPath = resolve(output, 'browser/ngsw.json');
  if (!existsSync(manifestPath)) return;

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const { outputs } = JSON.parse(readFileSync(resolve(output, 'stats.json'), 'utf8'));
  const shell = manifest.assetGroups.find((group) => group.name === 'app');
  const code = manifest.assetGroups.find((group) => group.name === 'code');
  const index = readFileSync(resolve(output, 'browser/index.html'), 'utf8');
  const javascript = [...code.urls, ...shell.urls.filter((url) => url.endsWith('.js'))];
  const byFile = new Map(javascript.map((url) => [url.slice(url.lastIndexOf('/') + 1), url]));
  const startup = new Set();

  function collect(file) {
    if (startup.has(file) || !byFile.has(file)) return;
    const bundle = outputs[file];
    if (!bundle) throw new Error(`Missing production build stats for ${file}.`);
    startup.add(file);
    for (const dependency of bundle.imports) {
      const entryPoint = outputs[dependency.path]?.entryPoint ?? '';
      // Ionic loads some shell dependencies through dynamic Stencil imports.
      const ionicComponent = /(?:^|\/)node_modules\/(?:@ionic\/core|ionicons)\/components\//.test(entryPoint);
      if (!dependency.external && (dependency.kind === 'import-statement' || ionicComponent)) {
        collect(dependency.path);
      }
    }
  }

  for (const match of index.matchAll(/<script\b[^>]*\bsrc="([^"]+\.js)"/g)) {
    const file = match[1].split('/').pop();
    collect(file);
  }
  if (startup.size === 0) throw new Error('The PWA shell has no JavaScript entry point.');
  for (const [file, bundle] of Object.entries(outputs)) {
    if (offlineEntries.has(bundle.entryPoint)) collect(file);
  }

  const startupUrls = new Set([...startup].map((file) => byFile.get(file)));
  shell.urls = [...new Set([...shell.urls, ...startupUrls])].sort();
  code.urls = code.urls.filter((url) => !startupUrls.has(url));
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}
