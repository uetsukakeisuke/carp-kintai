/** Runs only on the user's browser. Receipt bytes are never sent to a recognition API. */
import {parseReceiptText,type ReceiptSuggestions} from './receipt-ocr-fields';
export async function recognizeReceipt(file:File,today:string,signal:AbortSignal,onProgress:(s:string)=>void):Promise<ReceiptSuggestions>{
 const {createWorker,OEM}=await import('tesseract.js');
 if(signal.aborted)throw new DOMException('Aborted','AbortError');
 const root='/receipt-ocr/v1';
 const worker=await createWorker(['jpn','eng'],OEM.LSTM_ONLY,{
  workerPath:root+'/worker.min.js',workerBlobURL:false,corePath:root+'/core',langPath:root+'/lang',gzip:true,cacheMethod:'none',
  logger:m=>{if(!signal.aborted)onProgress(m.status==='recognizing text'?`領収書を読み取り中 ${Math.round(m.progress*100)}%`:'読み取りの準備中…');},
  errorHandler:()=>undefined,
 });
 const abort=()=>{void worker.terminate().catch(()=>undefined)};
 signal.addEventListener('abort',abort,{once:true});
 try{
  if(signal.aborted)throw new DOMException('Aborted','AbortError');
  const {data}=await worker.recognize(file,{}, {text:true,blocks:true});
  if(signal.aborted)throw new DOMException('Aborted','AbortError');
  // Very unclear scans should never appear as confidently read values.
  if(data.confidence<45)return {warnings:['画像が不鮮明です。手入力するか撮り直してください。']};
  // Keep unreadable rows as boundaries so a total label cannot accidentally pick a different next row.
  const lines=(data.blocks??[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines));
  const text=lines.length?lines.map(l=>l.confidence>=65?l.text.trim():'〔判読不明〕').join('\n'):data.confidence>=70?data.text:'';
  return parseReceiptText(text,today);
 }finally{signal.removeEventListener('abort',abort);await worker.terminate().catch(()=>undefined)}
}
