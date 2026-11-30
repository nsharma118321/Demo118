import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
const parts=[];
for(const name of ['signals','search','checker','checker-view','historical','historical-view','workbook','archives','data-view','validation','validation-view','paper','paper-view','index']){
  const src=(await readFile('worker/'+name+'.js','utf8')).replace(/^\uFEFF/,'');
  parts.push(src.replace(/^import .* from '\.\/[^']+';\r?$/gm,'').replace(/^export \{[^}]*\};\r?$/gm,''));
}
await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js',parts.join('\n'));
await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
