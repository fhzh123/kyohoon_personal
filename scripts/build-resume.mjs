// Builds the public Resume from resume/ into public/resume/.
//
//   resume/index.html   page template (copied as is)
//   resume/main.jsx     React entry, bundled with webpack into resume.js
//   resume/src/         React app, content data, Tailwind styles and fonts
//   resume/public/      static files served under /resume/ (photo, project images, ...)
//
// public/resume/ is generated output and is not committed.
import webpack from 'webpack';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';

const project = fileURLToPath(new URL('../', import.meta.url));
const source = path.join(project, 'resume');
const output = path.join(project, 'public', 'resume');
const require = createRequire(import.meta.url);
const tailwindConfig = require(path.join(source, 'tailwind.config.cjs'));
const browsers = ['>0.2%', 'not dead', 'not op_mini all'];

await fs.rm(output, {recursive: true, force: true});
await fs.mkdir(output, {recursive: true});
await fs.cp(path.join(source, 'public'), output, {recursive: true});
await fs.cp(path.join(source, 'src', 'fonts'), path.join(output, 'fonts'), {recursive: true});
await fs.copyFile(path.join(source, 'index.html'), path.join(output, 'index.html'));

const stylesheet = path.join(source, 'src', 'index.css');
const css = await postcss([
  tailwindcss({
    ...tailwindConfig,
    content: [path.join(source, 'src', '**', '*.{js,jsx,ts,tsx}').replaceAll('\\', '/')],
  }),
  autoprefixer({overrideBrowserslist: browsers}),
]).process(await fs.readFile(stylesheet, 'utf8'), {
  from: stylesheet,
  to: path.join(output, 'resume.css'),
  map: false,
});
await fs.writeFile(path.join(output, 'resume.css'), css.css);

await new Promise((resolve, reject) => {
  const compiler = webpack({
    mode: 'production',
    context: project,
    entry: path.join(source, 'main.jsx'),
    target: 'web',
    output: {path: output, filename: 'resume.js', publicPath: '/resume/'},
    resolve: {extensions: ['.js', '.jsx', '.json']},
    module: {
      rules: [
        {
          test: /\.[jt]sx?$/,
          include: source,
          // The Resume imports its modules without file extensions.
          resolve: {fullySpecified: false},
          use: {
            loader: require.resolve('babel-loader'),
            options: {
              babelrc: false,
              configFile: false,
              cacheDirectory: false,
              presets: [
                [require.resolve('@babel/preset-env'), {targets: browsers}],
                [require.resolve('@babel/preset-react'), {runtime: 'automatic'}],
              ],
            },
          },
        },
      ],
    },
    devtool: false,
    performance: false,
  });
  compiler.run((error, stats) => {
    compiler.close(closeError => {
      if (error || closeError) return reject(error || closeError);
      if (!stats || stats.hasErrors())
        return reject(
          new Error(stats?.toString({all: false, errors: true}) || 'Resume build failed'),
        );
      console.log(stats.toString({all: false, assets: true, timings: true, warnings: true}));
      resolve();
    });
  });
});

console.log('Resume built into public/resume.');
