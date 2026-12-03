const esbuild = require('esbuild');
const fs = require('fs');

const isWatch = process.argv.includes('--watch');
const isMinify = process.argv.includes('--minify');

if (!fs.existsSync('dist')) {
  fs.mkdirSync('dist', { recursive: true });
}

async function runBuild() {
  const ctx = await esbuild.context({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    outfile: 'dist/extension.js',
    external: ['vscode'],
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    sourcemap: !isMinify,
    minify: isMinify
  });

  if (isWatch) {
    await ctx.watch();
    console.log('Watching for changes...');
  } else {
    await ctx.rebuild();
    await ctx.dispose();
    console.log('Build completed successfully!');
  }
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
