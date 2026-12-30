/** Recognition is local in the browser. Original receipt bytes remain unchanged. */
import {parseReceiptText,type ReceiptSuggestions,type ReceiptLayoutLine} from './receipt-ocr-fields';
type Trial={result:ReceiptSuggestions;confidence:number;angle:number;score:number};
const fieldCount=(r:ReceiptSuggestions)=>Number(!!r.date)+Number(!!r.payee)+Number(r.amount!==undefined);
function confirmAbort(signal:AbortSignal){if(signal.aborted)throw new DOMException('Aborted','AbortError')}
async function imageSource(file:File){
 const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();return img;}finally{URL.revokeObjectURL(url)}
}
function rotate(img:HTMLImageElement,angle:number,contrast=false){
 const ratio=Math.min(1,2000/Math.max(img.naturalWidth,img.naturalHeight)),w=Math.round(img.naturalWidth*ratio),h=Math.round(img.naturalHeight*ratio);
 const c=document.createElement('canvas');const turn=angle===90||angle===270;c.width=turn?h:w;c.height=turn?w:h;const ctx=c.getContext('2d');if(!ctx)throw new Error('画像を開けません');
 ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.translate(c.width/2,c.height/2);ctx.rotate(angle*Math.PI/180);
 if(contrast)ctx.filter='grayscale(1) contrast(1.35)';ctx.drawImage(img,-w/2,-h/2,w,h);return c;
}
export function chooseReceiptTrial(trials:Trial[]):ReceiptSuggestions{
 if(!trials.length)return {warnings:['画像が判読できません。向きを調整するか手入力してください。']};
 const sorted=[...trials].sort((a,b)=>b.score-a.score),best=sorted[0];
 const r={...best.result,rotation:best.angle,warnings:[...best.result.warnings]};
 const comparable=sorted.filter(t=>t!==best&&t.score>=best.score-9&&t.confidence>=55);
 for(const key of ['date','payee','amount'] as const){
  if(r[key]!==undefined&&comparable.some(t=>t.result[key]!==undefined&&t.result[key]!==r[key])){delete r[key];r.warnings.push(key==='amount'?'異なる金額候補があり、原本確認が必要です':key==='date'?'異なる日付候補があり、原本確認が必要です':'異なる支払先候補があり、原本確認が必要です');}
 }
 r.cardPaymentHint=sorted.some(t=>t.confidence>=55&&t.result.cardPaymentHint);
 return r;
}
export async function recognizeReceipt(file:File,today:string,signal:AbortSignal,onProgress:(s:string)=>void,preferredRotation?:number):Promise<ReceiptSuggestions>{
 const image=await imageSource(file);confirmAbort(signal);
 const {createWorker,OEM,PSM}=await import('tesseract.js');confirmAbort(signal);
 const root='/receipt-ocr/v1';
 let phase='読み取りの準備中…';
 const worker=await createWorker(['jpn','eng'],OEM.LSTM_ONLY,{
  workerPath:root+'/worker.min.js',workerBlobURL:false,corePath:root+'/core',langPath:root+'/lang',gzip:true,cacheMethod:'none',
  logger:m=>{if(!signal.aborted)onProgress(m.status==='recognizing text'?`${phase} ${Math.round(m.progress*100)}%`:phase);},errorHandler:()=>undefined,
 });
 const abort=()=>{void worker.terminate().catch(()=>undefined)};signal.addEventListener('abort',abort,{once:true});const trials:Trial[]=[];
 const started=performance.now();
 try{
  confirmAbort(signal);
  const portrait=image.naturalHeight>image.naturalWidth;
  const slender=image.naturalHeight>1.75*image.naturalWidth;
  const requested=preferredRotation===undefined?undefined:((preferredRotation%360)+360)%360;
  const angles=requested!==undefined?[requested]:portrait&&!slender?[90,270,0,180]:[0,180,90,270];
  // Try likely orientations first, and retry sparse text on table-style receipts if necessary.
  const run=async(angle:number,sparse=false)=>{
   confirmAbort(signal);phase=`画像の向き・表を確認中（${angle}°${sparse?'・再読取':''}）`;onProgress(phase);
   const canvas=rotate(image,angle,sparse);await worker.setParameters({tessedit_pageseg_mode:sparse?PSM.SPARSE_TEXT:PSM.AUTO});
   try{
    const {data}=await worker.recognize(canvas,{rotateAuto:true},{text:true,blocks:true});confirmAbort(signal);
    if(data.confidence<45)return undefined;
    const layout:ReceiptLayoutLine[]=(data.blocks??[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines.map(l=>({text:l.text.trim(),confidence:l.confidence,bbox:l.bbox}))));
    const significant=layout.filter(l=>l.confidence>=60&&l.text.replace(/\s/g,'').length>=4);
    const widths=significant.map(l=>({n:l.text.replace(/\s/g,'').length,horizontal:l.bbox.x1-l.bbox.x0>=1.3*(l.bbox.y1-l.bbox.y0)}));
    const charCount=widths.reduce((n,l)=>n+l.n,0),horizontalCount=widths.reduce((n,l)=>n+(l.horizontal?l.n:0),0);
    // Auto page segmentation can recognize sideways Japanese with vertical boxes; do not choose that orientation.
    if(charCount>=15&&horizontalCount/charCount<.55)return undefined;
    const text=layout.length?layout.map(l=>l.confidence>=60?l.text:'〔判読不明〕').join('\n'):data.confidence>=70?data.text:'';
    const result=parseReceiptText(text,today,layout);
    const score=fieldCount(result)*30+data.confidence+(result.amount!==undefined?10:0);
    const trial={result,confidence:data.confidence,angle,score};trials.push(trial);return trial;
   }finally{canvas.width=canvas.height=0}
  };
  for(const angle of angles){
   const t=await run(angle);
   if(t&&fieldCount(t.result)===3&&t.confidence>=70)break;
   if(performance.now()-started>75_000)break;
  }
  const best=[...trials].sort((a,b)=>b.score-a.score)[0];
  if((!best||fieldCount(best.result)<3)&&performance.now()-started<75_000)await run(best?.angle??angles[0],true);
  const result=chooseReceiptTrial(trials);
  if(result.rotation)result.warnings.push('画像の向きを自動補正して読み取りました');
  if(!fieldCount(result))result.warnings.push('向きを調整して再読取するか手入力してください');
  return result;
 }finally{signal.removeEventListener('abort',abort);await worker.terminate().catch(()=>undefined)}
}
