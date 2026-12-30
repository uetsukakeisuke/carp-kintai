/** Conservative receipt suggestions. Never infer tax, payment type, or foreign-currency yen amounts. */
export type ReceiptSuggestions={date?:string;payee?:string;amount?:number;cardPaymentHint?:boolean;rotation?:number;warnings:string[]};
const normalize=(s:string)=>s.normalize('NFKC').replace(/([\u3005\u3040-\u30ff\u31f0-\u31ff\u3400-\u9fff\uf900-\ufaff])\s+(?=[\u3005\u3040-\u30ff\u31f0-\u31ff\u3400-\u9fff\uf900-\ufaff])/gu,'$1').trim();
const makeDate=(y:number,m:number,d:number,today:string)=>{
 if(y<2000||y>Number(today.slice(0,4))||m<1||m>12||d<1||d>31)return undefined;
 const date=`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
 return date<=today&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date?date:undefined;
};
const uniq=<T>(values:T[])=>[...new Set(values)];
function dateValues(line:string,today:string){
 const a:string[]=[];
 for(const m of line.matchAll(/(?:^|[^\d])(20\d{2})\s*[年\/.-]\s*(\d{1,2})\s*[月\/.-]\s*(\d{1,2})(?:日|(?=\D|$))/g)){
  const d=makeDate(+m[1],+m[2],+m[3],today);if(d)a.push(d);
 }
 for(const m of line.matchAll(/(令和|平成)\s*(元|\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)){
  const d=makeDate((m[1]==='令和'?2018:1988)+(m[2]==='元'?1:+m[2]),+m[3],+m[4],today);if(d)a.push(d);
 }
 return a;
}
const skipTotal=/(小計|税額|消費税|内税|外税|税抜|税率|お預|預り|釣銭|お釣|残高|ポイント|点数|値引|割引|送料|subtotal|tax\b|change\b|balance\b|cash tendered|discount)/i;
const totalLabel=/(?:領収(?:金額|額)|お支払(?:い)?(?:金額|額)|支払(?:い)?金額|請求金額|税込合計|総合計|合計金額|合計|GRAND\s*TOTAL|AMOUNT\s*PAID|TOTAL\s*PAID|TOTAL)/i;
const foreign=/\b(?:USD|EUR|GBP|CNY|HKD|TWD|KRW|AUD|CAD|SGD|THB|RMB)\b|[$€£₩]/i;
function numberAfter(s:string):number|undefined{
 // The remainder must be just one amount. Multiple values, cents and malformed groupings are not guessed.
 const m=s.trim().match(/^(?:[:：=\s]*)(?:JPY\s*|[¥￥Y\\]\s*)?(\d{1,3}(?:,\s*\d{3})+|\d+)(?:\s*(?:円|JPY))?\s*[-ー]?\s*$/i);
 if(!m)return;const n=Number(m[1].replace(/[,\s]/g,''));return Number.isSafeInteger(n)&&n>0&&n<=99_999_999?n:undefined;
}
const cardEvidence=/(クレジット(?:カード|決済)|カード(?:番号|決済|払い|支払|利用|売上|No\.?)|信用販売|CREDIT\s*CARD|CARD\s*(?:NO\.?|NUMBER|PAYMENT|SALE)|(?:VISA|MASTERCARD|MASTER CARD|JCB|AMEX|AMERICAN EXPRESS|DINERS)(?:\s|$)|(?:[*＊Xx•●]{4,}[-\s]*)+\d{4})/i;
const excludedName=/(領収書|領収証|請求書|レシート|receipt|invoice|領収金額|合計|税|登録番号|電話|\bTEL\b|住所|〒|^\d|様$|お客様|お買|お支払|ありがとうございます|ご利用|明細|発行日|取引日|^店名$)/i;
const merchantHint=/(株式会社|有限会社|合同会社|商店|酒店|食堂|本店|支店|(?:^|[^地点])店$|ホテル|旅館|鉄道|交通|タクシー|JR\b|JR[東西]|セブン.?イレブン|ローソン|ファミリーマート|イオン|コンビニ|Hotel|Restaurant|Store|Mart|Railway|Taxi)/i;

export type ReceiptLayoutLine={text:string;confidence:number;bbox:{x0:number;y0:number;x1:number;y1:number}};
const medicalMarker=/(診療費|調剤(?:明細|日|技術料)|保険(?:点数|外負担|適用)|患者番号|領収印|診療日)/;
const medicalIssuer=/(?:医療法人|病院|医院|診療所|クリニック|薬局|調剤薬店)/;
const medicalReferral=/(?:保険医療機関名|処方元|処方医|医療機関名\s*[:：]|患者|保険者|診療科|担当医|様$|住所|〒|TEL|電話|FAX|登録番号)/i;
const paidLabel=/(?:今回(?:入金|領収)(?:金額|額)|領収(?:金額|額)|入金(?:金額|額)|支払(?:い)?(?:金額|額)|お支払(?:い)?(?:金額|額))/;
const billedLabel=/(?:合計請求(?:金額|額)|今回請求(?:金額|額)|請求(?:金額|額計|額合計)|請求額)/;
function medicalNumber(text:string){
 let clean=text.trim().replace(/^円\s*/,'').replace(/(?<=\d)\s+(?=\d{3}(?:\s|円|$))/g,',');
 // OCR sometimes reads the thousands comma as a dot; allow only an exact grouped integer with explicit yen on a paid/billed field.
 if(/^\d{1,3}(?:\.\d{3})+\s*円$/.test(clean))clean=clean.replace(/\./g,',');
 return numberAfter(clean);
}
function medicalAmounts(lines:string[],label:RegExp,layout:ReceiptLayoutLine[]){
 const a:number[]=[];
 for(const l of lines){if(/未収|前回|点数|保険点|消費税|税額|預り|釣銭/.test(l))continue;
  const m=label.exec(l);if(!m)continue;
  const tail=l.slice(m.index+m[0].length);
  const n=medicalNumber(tail);if(n!==undefined)a.push(n);
 }
 const clean=layout.filter(l=>l.confidence>=60).map(l=>({...l,text:normalize(l.text)}));
 for(const l of clean){
  if(/未収|前回|点数|保険点|消費税|税額/.test(l.text))continue;
  const m=label.exec(l.text);if(!m||l.text.replace(m[0],'').trim().replace(/[:：]/g,''))continue;
  const b=l.bbox,h=Math.max(12,b.y1-b.y0),w=Math.max(20,b.x1-b.x0);
  const candidates=clean.flatMap(v=>{
   if(v===l||v.confidence<65||/点|%|未収/.test(v.text))return [];
   const n=medicalNumber(v.text);if(n===undefined)return [];
   const q=v.bbox,overlap=Math.min(b.x1,q.x1)-Math.max(b.x0,q.x0);
   const vertical=q.y0>=b.y1-h*.25&&q.y0-b.y1<=h*3&&overlap>=Math.min(w,q.x1-q.x0)*.25;
   const rightGap=q.x0-b.x1;
   const sameRow=Math.abs((q.y0+q.y1-b.y0-b.y1)/2)<=h*.7;
   const blocked=clean.some(k=>k!==l&&k!==v&&k.bbox.x0>=b.x1-h*.1&&k.bbox.x1<=q.x0+h*.1&&Math.abs((k.bbox.y0+k.bbox.y1-b.y0-b.y1)/2)<=h*.7&&/[^\d,.\s円]/.test(k.text));
   const right=rightGap>=-h*.3&&rightGap<=h*12&&sameRow&&!blocked&&(rightGap<=h*5||/円$/.test(v.text));
   if(!vertical&&!right)return [];
   return [{n,d:vertical?Math.max(0,q.y0-b.y1)+Math.abs((q.x0+q.x1-b.x0-b.x1)/2)*.5:Math.max(0,q.x0-b.x1)+h*.5}];
  }).sort((x,y)=>x.d-y.d);
  if(candidates.length&&(!candidates[1]||candidates[0].n===candidates[1].n||candidates[1].d-candidates[0].d>h))a.push(candidates[0].n);
 }
 return uniq(a);
}
function medicalFields(lines:string[],today:string,layout:ReceiptLayoutLine[]):ReceiptSuggestions{
 const warnings:string[]=[];
 const dateTag=/(発行日|診療日|調剤日|領収日|交付日|取引日)/;
 const valid=lines.filter(l=>!/生年月日|生れ|誕生日|昭和|期限|有効|予約|給付期限/.test(l));
 let dates=uniq(valid.filter(l=>dateTag.test(l)).flatMap(l=>dateValues(l,today)));
 if(!dates.length){
  // Only immediately following the date label; not a patient number or a birth date.
  dates=uniq(valid.flatMap((l,i)=>dateTag.test(l)&&/^\s*(?:令和|平成|20\d{2})/.test(valid[i+1]??'')?dateValues(valid[i+1],today):[]));
 }
 if(!dates.length)dates=uniq(valid.flatMap(l=>dateValues(l,today)));
 const date=dates.length===1?dates[0]:undefined;
 if(!date)warnings.push('日付は手入力してください');
 const paid=medicalAmounts(lines,paidLabel,layout),billed=medicalAmounts(lines,billedLabel,layout);
 // No inference from point totals, balances or an unverified billed amount.
 const amount=!foreign.test(lines.join('\n'))&&paid.length===1?paid[0]:undefined;
 if(amount&&lines.some(l=>/\d{1,3}(?:\.\d{3})+\s*円/.test(l)))warnings.push('桁区切りの認識を補正した候補です。原本の金額を確認してください');
 if(!amount)warnings.push(billed.length===1?'請求額は読み取れましたが、領収・入金額の確認が必要です':'領収金額を確認できないため手入力してください');
 const names=uniq(lines.filter(l=>l.length>=3&&l.length<=100&&medicalIssuer.test(l)&&!medicalReferral.test(l)&&!excludedName.test(l)&&!/[0-9]{3,}/.test(l)));
 // A pharmacy receipt can mention the prescribing clinic. Prefer the explicit issuing pharmacy.
 const pharmacies=names.filter(l=>/薬局|調剤薬店/.test(l));
 const candidates=pharmacies.length?pharmacies:names;
 const payee=candidates.length===1?candidates[0]:undefined;
 if(!payee)warnings.push('支払先は手入力してください');
 return {date,payee,amount,cardPaymentHint:lines.some(l=>cardEvidence.test(l)),warnings};
}

export function parseReceiptText(input:string,today:string,layout:ReceiptLayoutLine[]=[]):ReceiptSuggestions{
 const lines=input.split(/\r?\n/).map(normalize).filter(Boolean).slice(0,300);
 if(medicalMarker.test(lines.join('')))return medicalFields(lines,today,layout);
 const warnings:string[]=[];
 const taggedDates=uniq(lines.filter(l=>/発行日|取引日|利用日|購入日|日時|receipt date|transaction date/i.test(l)&&!/期限|予約|有効/.test(l)).flatMap(l=>dateValues(l,today)));
 const dates=uniq(lines.filter(l=>!/期限|有効|予約|expiry|valid until/i.test(l)).flatMap(l=>dateValues(l,today)));
 const selectedDates=taggedDates.length?taggedDates:dates;
 const date=selectedDates.length===1?selectedDates[0]:undefined;
 if(!date)warnings.push('日付は手入力してください');
 const totals:number[]=[];
 const japanese=/[\u3005\u3040-\u30ff\u31f0-\u31ff\u3400-\u9fff\uf900-\ufaff]/u.test(lines.join(''));
 if(!foreign.test(lines.join('\n'))){
  for(let i=0;i<lines.length;i++){
   const l=lines[i];if(skipTotal.test(l))continue;
   const m=totalLabel.exec(l);if(!m)continue;
   const tail=l.slice(m.index+m[0].length).trim().replace(/^\(\s*税込\s*\)\s*/,'');
   // English-only receipts must explicitly confirm JPY; don't treat arbitrary totals as yen.
   if(!japanese&&!/(JPY|[¥￥]|円)/i.test(l+' '+(lines[i+1]??'')))continue;
   const n=numberAfter(tail||lines[i+1]||'');if(n!==undefined)totals.push(n);
  }
 }
 const amounts=uniq(totals),amount=amounts.length===1?amounts[0]:undefined;
 if(!amount)warnings.push(foreign.test(lines.join('\n'))?'外貨の記載あり：実際の円支払額を入力してください':'合計金額を確認できないため手入力してください');
 const explicit=lines.map(l=>l.match(/^(?:店名|発行者|支払先|店舗名)\s*[:：]\s*(.+)$/)).filter((x):x is RegExpMatchArray=>!!x).map(x=>x[1].trim()).filter(v=>v.length>=2&&v.length<=100&&!excludedName.test(v)&&!cardEvidence.test(v));
 const top=lines.slice(0,10).filter(l=>l.length>=2&&l.length<=80&&!excludedName.test(l)&&!cardEvidence.test(l)&&merchantHint.test(l));
 const names=uniq(explicit.length?explicit:top);
 const payee=names.length===1?names[0]:undefined;
 if(!payee)warnings.push('支払先は手入力してください');
 return {date,payee,amount,cardPaymentHint:lines.some(l=>cardEvidence.test(l)),warnings};
}

