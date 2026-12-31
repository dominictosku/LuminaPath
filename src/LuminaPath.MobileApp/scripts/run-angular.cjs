// Angular 21 can leave the esbuild service open after a one-shot command.
// Wait for the CLI's result, then close its worker without modifying node_modules.
const { default: run } = require('@angular/cli');
const { stop } = require('esbuild');

async function main() {
  try {
    process.exitCode = await run({ cliArgs: process.argv.slice(2) });
  } finally {
    await stop();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
