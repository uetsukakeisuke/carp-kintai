/** Conservative receipt suggestions. Never infer tax, payment type, or foreign-currency yen amounts. */
export type ReceiptSuggestions={date?:string;payee?:string;amount?:number;cardPaymentHint?:boolean;warnings:string[]};
const normalize=(s:string)=>s.normalize('NFKC').replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu,'$1').trim();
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
export function parseReceiptText(input:string,today:string):ReceiptSuggestions{
 const lines=input.split(/\r?\n/).map(normalize).filter(Boolean).slice(0,300);
 const warnings:string[]=[];
 const taggedDates=uniq(lines.filter(l=>/発行日|取引日|利用日|購入日|日時|receipt date|transaction date/i.test(l)&&!/期限|予約|有効/.test(l)).flatMap(l=>dateValues(l,today)));
 const dates=uniq(lines.filter(l=>!/期限|有効|予約|expiry|valid until/i.test(l)).flatMap(l=>dateValues(l,today)));
 const selectedDates=taggedDates.length?taggedDates:dates;
 const date=selectedDates.length===1?selectedDates[0]:undefined;
 if(!date)warnings.push('日付は手入力してください');
 const totals:number[]=[];
 const japanese=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(lines.join(''));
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
