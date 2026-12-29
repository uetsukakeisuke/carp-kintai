import PDFDocument from 'pdfkit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CalendarPDFModel, Day } from './shift-calendar-pdf-model';
const fontDir=join(process.cwd(),'node_modules','@fontsource','biz-udpgothic');
type Subset={file:string;ranges:number[][]};
let subsets:Subset[]|undefined;
const buffers=new Map<string,Buffer>();
function fontFor(cp:number){
 subsets??=[...readFileSync(join(fontDir,'400.css'),'utf8').matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].flatMap(m=>{
  const file=m[1].match(/url\(\.\/files\/([^)]*\.woff)\)/)?.[1], ranges=m[1].match(/unicode-range:\s*([^;]+)/)?.[1];
  return file&&ranges?[{file,ranges:ranges.split(',').map(x=>x.trim().slice(2).split('-').map(s=>parseInt(s,16)))}]:[];
 });
 return subsets.find(k=>k.ranges.some(([a,z=a])=>a<=cp&&z>=cp))?.file;
}
export class CalendarOverflowError extends Error {}
export async function renderShiftCalendarPDF(m:CalendarPDFModel):Promise<Buffer>{
 const doc=new PDFDocument({size:'A4',layout:'landscape',margin:0,autoFirstPage:true,info:{Title:m.ym+' シフト表'}});
 const chunks:Buffer[]=[];const done=new Promise<Buffer>((resolve,reject)=>{doc.on('data',x=>chunks.push(Buffer.from(x)));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
 const registered=new Set<string>(),navy='#12334B',dark='#193749',muted='#66808E',red='#AA302C',pink='#FDE9E5';
 const W=doc.page.width,H=doc.page.height,x0=23,cw=(W-46)/7,top=105,rh=(H-top-21)/m.weeks;
 function runs(s:string,strict=true){
  const result:{file:string;text:string}[]=[];
  for(let c of s){
   let file=fontFor(c.codePointAt(0)!);
   if(!file){if(strict)throw new CalendarOverflowError('PDF用日本語フォントに未対応の文字があります。'); c='□';file=fontFor(c.codePointAt(0)!);}
   if(!file)throw new Error('font missing');
   if(!registered.has(file)){if(!buffers.has(file))buffers.set(file,readFileSync(join(fontDir,'files',file)));doc.registerFont(file,buffers.get(file)!);registered.add(file);}
   if(result.at(-1)?.file===file)result.at(-1)!.text+=c;else result.push({file,text:c});
  }
  return result;
 }
 function measure(s:string,size:number,strict=true){return runs(s,strict).reduce((n,r)=>n+doc.font(r.file).fontSize(size).widthOfString(r.text),0);}
 function text(s:string,x:number,y:number,size:number,color=dark,align:'left'|'right'|'center'='left',strict=true){
  const r=runs(s,strict),w=r.reduce((n,v)=>n+doc.font(v.file).fontSize(size).widthOfString(v.text),0);
  let xx=x-(align==='right'?w:align==='center'?w/2:0);
  for(const v of r){doc.font(v.file).fontSize(size).fillColor(color).text(v.text,xx,y,{lineBreak:false});xx+=doc.widthOfString(v.text);}
 }
 function fit(s:string,size:number,max:number,strict=true){if(measure(s,size,strict)<=max)return s;let result='';for(const c of s){if(measure(result+c+'…',size,strict)>max)break;result+=c;}return result+'…';}
 function dayRows(d:Day,size:number){
  const rows:{name:string;time:string;whole?:boolean}[]=[];
  for(const s of d.staff){
    if(measure(s.name,size)+measure(s.times[0],size)+6<=cw-12)rows.push({name:s.name,time:s.times[0]});
    else {
      if(measure(s.name,size)>cw-12)throw new CalendarOverflowError(d.date+'：氏名が長いため1枚に収まりません。');
      rows.push({name:s.name,time:'',whole:true},{name:'',time:s.times[0]});
    }
    for(const time of s.times.slice(1))rows.push({name:'',time});
  }
  return rows;
 }
 try{
  const [y,mo]=m.ym.split('-').map(Number);
  doc.rect(0,0,W,8).fill(navy);
  text(y+'年'+mo+'月 シフト表',x0,15,24,navy);
  text(fit(m.store+' ｜ '+(m.changed?'公開済み版（未公開変更除外）':'確定・公開済み'),11,360),W-x0,17,11,navy,'right');
  text(m.asOf+' 時点（日本時間）',W-x0,34,8,muted,'right');
  text('勤務予定 '+m.people+'名 ・ 勤務日 '+m.dates+'日 ・ 延べ '+m.staffDays+'人日 ・ 月計 '+(m.minutes/60).toFixed(2).replace(/0+$/,'').replace(/\.$/,'')+'時間',x0,48,11);
  text('勤務枠の不足：'+m.missingSlots+'枠・延べ'+m.missingPeople+'名不足',x0,65,11,red);
  text('赤枠＝不足 ／ 空欄＝対象月外 ／ 予定なし＝勤務登録なし',W-x0,66,8,muted,'right');
  for(let col=0;col<7;col++){const xx=x0+cw*col;doc.roundedRect(xx+1,83,cw-2,20,3).fill(col===6?'#9E4241':col===5?'#385F86':navy);text('月火水木金土日'[col],xx+cw/2,86,10,'#FFFFFF','center');}
  for(const d of m.days){
    const idx=m.offset+d.day-1,col=idx%7,week=Math.floor(idx/7),xx=x0+cw*col,yy=top+week*rh;
    doc.roundedRect(xx+1,yy+1,cw-2,rh-3,4).fillAndStroke(d.shortages.length?pink:d.staff.length?'#FFFFFF':'#F2F6F7',d.shortages.length?'#CF635B':'#CDD9DF');
    text(String(d.day),xx+6,yy+3,12,d.shortages.length||col===6?red:col===5?'#385F86':navy);
    if(d.staff.length||d.tasks.length)text((d.staff.length?d.staff.length+'名':'')+(d.tasks.length?' 業務'+d.tasks.length+'件':''),xx+cw-6,yy+5,7.5,muted,'right');
    let size=8.4,rows=dayRows(d,size),line=size+2;
    const contentRows=()=>Math.max(1,rows.length)+d.shortages.length;
    while(contentRows()*line>rh-19&&size>5.6){size-=0.4;line=size+1.8;rows=dayRows(d,size);}
    if(contentRows()*line>rh-19)throw new CalendarOverflowError(d.date+'：勤務者・不足枠の全件をA4 1枚に収められません。');
    let cy=yy+17;
    if(!rows.length){text('予定なし',xx+cw/2,cy,size,muted,'center');cy+=line;}
    for(const r of rows){if(r.name)text(r.name,xx+6,cy,size);if(r.time)text(r.time,xx+cw-6,cy,size,navy,'right');cy+=line;}
    // 不足を優先し、業務予定で押し出さない。
    for(const s of d.shortages){
      const label='不足 '+s.time+' '+s.missing+'名';
      if(measure(label,size)>cw-12)throw new CalendarOverflowError(d.date+'の不足枠が長すぎます。');
      doc.roundedRect(xx+4,cy,cw-8,line-0.8,2).fill('#C8453A');text(label,xx+cw/2,cy,size,'#FFFFFF','center');cy+=line;
    }
    if(d.tasks.length){
      const taskSize=7,taskLine=9,available=Math.max(0,Math.floor((yy+rh-3-cy)/taskLine));
      const shown=Math.min(2,d.tasks.length,Math.max(0,available-(d.tasks.length>1?1:0)));
      for(let i=0;i<shown;i++){text(fit('業務 '+d.tasks[i],taskSize,cw-12,false),xx+6,cy,taskSize,navy,'left',false);cy+=taskLine;}
      if(d.tasks.length>shown&&cy+taskLine<=yy+rh-3)text('他'+(d.tasks.length-shown)+'件：予定表',xx+6,cy,taskSize,muted);

    }
  }
  text('公開済みシフトのみ・月計は予定実働（アプリの計算と同じ）／ 全体向け業務：省略・続きは予定表へ（個人別指示・メモ・添付なし）',x0,H-15,7,muted);
  doc.end();return await done;
 } catch(e){doc.end(); await done.catch(()=>{});throw e;}
}
