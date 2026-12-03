const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, '.test-build');

let compiled = false;

function compileTestModules() {
  if (compiled) {
    return OUT_DIR;
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  esbuild.buildSync({
    entryPoints: [
      path.join(ROOT, 'src/constants.ts'),
      path.join(ROOT, 'src/core/tokenGenerator.ts'),
      path.join(ROOT, 'src/core/textChunker.ts'),
      path.join(ROOT, 'src/core/translationCache.ts'),
      path.join(ROOT, 'src/core/googleFreeProvider.ts'),
      path.join(ROOT, 'src/core/translatorService.ts'),
      path.join(ROOT, 'src/parsers/markdownMasker.ts')
    ],
    outdir: OUT_DIR,
    outbase: path.join(ROOT, 'src'),
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    bundle: false,
    sourcemap: false
  });
  compiled = true;
  return OUT_DIR;
}

function loadModule(relPath) {
  const dir = compileTestModules();
  return require(path.join(dir, relPath));
}

module.exports = { loadModule };
