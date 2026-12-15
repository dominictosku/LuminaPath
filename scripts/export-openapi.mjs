import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mobile = resolve(root, 'src/LuminaPath.MobileApp');
const schema = resolve(mobile, 'openapi/openapi.json');
const types = resolve(mobile, 'src/app/shared/api/openapi.generated.d.ts');
const check = process.argv.includes('--check');
const temporary = check ? mkdtempSync(resolve(tmpdir(), 'luminapath-openapi-')) : undefined;

function contents(path) {
  return readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
}

try {
  const openApiPath = check ? resolve(temporary, 'openapi.json') : schema;
  const typesPath = check ? resolve(temporary, 'openapi.generated.d.ts') : types;
  execFileSync('dotnet', [
    'test', 'src/LuminaPath.Tests/LuminaPath.Tests.csproj',
    '--configuration', 'Release', '--no-restore', '--filter', 'FullyQualifiedName~OpenApiSchemaTests',
  ], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, LUMINAPATH_EXPORT_OPENAPI_PATH: openApiPath },
  });
  execFileSync('npm', ['exec', '--offline', '--', 'openapi-typescript', openApiPath, '-o', typesPath], {
    cwd: mobile,
    stdio: 'inherit',
  });

  if (check) {
    for (const [actual, expected] of [[openApiPath, schema], [typesPath, types]]) {
      if (contents(actual) !== contents(expected)) {
        console.error(`Outdated ${expected}. Run node scripts/export-openapi.mjs and commit both generated files.`);
        process.exitCode = 1;
      }
    }
  }
} finally {
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}
