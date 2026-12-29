import { rspack } from '@rspack/core';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
const root = import.meta.dirname;
const deps = JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).devDependencies;
const toolchain = 'TanStack Router ' + deps['@tanstack/react-router'] + ' / Rspack ' + deps['@rspack/core'];
const outputs = ['original-A', 'original-B', 'patched-A', 'patched-B'];
for (const tag of outputs) {
  const [patch, release] = tag.split('-');
  const config = {
    context: root, mode: 'production', devtool: false,
    entry: './src/main.js',
    output: {path: path.join(root,'builds',tag), filename:'assets/main.[contenthash:12].js', chunkFilename:'assets/[name].[contenthash:12].js', publicPath:'/', clean:true},
    optimization: { minimize:false },
    plugins:[new rspack.DefinePlugin({ __RELEASE__:JSON.stringify(release), __TOOLCHAIN__:JSON.stringify(toolchain) }), new rspack.HtmlRspackPlugin({template:'./src/index.html'})],
    module: { rules: patch === 'patched' ? [{test:/[\\/]@tanstack[\\/]router-core[\\/]dist[\\/]esm[\\/]utils\.js$/, use:path.join(root,'proposed-classifier-loader.cjs')}] : [] }
  };
  const compiler = rspack(config);
  const stats = await new Promise((resolve, reject) => compiler.run((err, stats) => err ? reject(err) : resolve(stats)));
  await new Promise((resolve, reject) => compiler.close(err => err ? reject(err) : resolve()));
  if(stats.hasErrors()) throw new Error(stats.toString({all:false,errors:true}));
  console.log(tag,stats.toString({all:false,assets:true,colors:false}));
}
