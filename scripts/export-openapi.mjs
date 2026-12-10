import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const openApiPath = resolve(root, 'src/LuminaPath.MobileApp/openapi/openapi.json');

console.log(`Exporting OpenAPI specification to ${openApiPath}...`);
execFileSync(
  'dotnet',
  [
    'test',
    'src/LuminaPath.Tests/LuminaPath.Tests.csproj',
    '--no-restore',
    '--filter',
    'FullyQualifiedName~OpenApiSchemaTests',
  ],
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      LUMINAPATH_EXPORT_OPENAPI_PATH: openApiPath,
    },
  },
);

console.log('Generating TypeScript definitions via openapi-typescript...');
execFileSync('npm', ['run', 'api:types'], {
  cwd: resolve(root, 'src/LuminaPath.MobileApp'),
  stdio: 'inherit',
});
