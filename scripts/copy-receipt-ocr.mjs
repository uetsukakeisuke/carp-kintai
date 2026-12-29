// Receipt image recognition runs within the browser. All worker, WASM and model assets are same-origin.
import {mkdirSync,copyFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const root=path.resolve('public/receipt-ocr/v1');
const tjs=path.dirname(require.resolve('tesseract.js/package.json'));
const core=path.dirname(require.resolve('tesseract.js-core/package.json'));
for(const dir of [root,path.join(root,'core'),path.join(root,'lang')])mkdirSync(dir,{recursive:true});
for(const f of ['worker.min.js','worker.min.js.LICENSE.txt'])copyFileSync(path.join(tjs,'dist',f),path.join(root,f));
copyFileSync(path.join(tjs,'LICENSE.md'),path.join(root,'LICENSE-tesseract.js.txt'));
for(const v of ['relaxedsimd-lstm','simd-lstm','lstm']){const f=`tesseract-core-${v}.wasm.js`;copyFileSync(path.join(core,f),path.join(root,'core',f));}
copyFileSync(path.join(core,'LICENSE'),path.join(root,'core','LICENSE-tesseract.js-core.txt'));
for(const lang of ['jpn','eng']){
 const data=path.dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`));
 copyFileSync(path.join(data,'4.0.0_best_int',`${lang}.traineddata.gz`),path.join(root,'lang',`${lang}.traineddata.gz`));
 copyFileSync(path.join(data,'README.md'),path.join(root,'lang',`README-${lang}.md`));
}
writeFileSync(path.join(root,'NOTICE.txt'),'Receipt OCR: Tesseract.js 7.0.0 and Tesseract.js-core 7.0.0 (Apache-2.0), Japanese and English training data from @tesseract.js-data 1.0.0 (tessdata_best upstream Apache-2.0; npm wrappers MIT). https://github.com/naptha/tesseract.js and https://github.com/tesseract-ocr/tessdata_best\n');
console.log('Receipt OCR assets copied (same origin)');
