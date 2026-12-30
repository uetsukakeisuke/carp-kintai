import {describe,it,expect} from 'vitest';
import {parseReceiptText} from './receipt-ocr-fields';
const today='2026-12-29';
const r=(s:string)=>parseReceiptText(s,today);
describe('領収書自動入力候補',()=>{
 it('店名・発行日・合計だけを選び、税・預り金・お釣りから金額を推定しない',()=>expect(r('架空商店\n領収書\n発行日 2026年12月28日\n小計 1,000円\n消費税 100円\n合計 ¥1,100\nお預り 2,000\nお釣り 900')).toMatchObject({payee:'架空商店',date:'2026-12-28',amount:1100,warnings:[]}));
 it('全角・文字間空白・次行にある税込総額を受け付ける',()=>expect(r('架 空 ホ テ ル\n領 収 書\n令和８年１２月２８日\n税込合計\n￥８，８００')).toMatchObject({payee:'架空ホテル',date:'2026-12-28',amount:8800}));
 it('同額の合計と領収金額は一件として扱う',()=>expect(r('合計 1,200円\n領収金額 ¥1,200')).toMatchObject({amount:1200}));
 it('日本語OCRが円記号をバックスラッシュと認識しても合計金額だけ読める',()=>expect(r('合計 \\8,800').amount).toBe(8800));
 it('異なる合計が複数ある場合は候補を出さない',()=>expect(r('合計 1200円\nお支払金額 1000円').amount).toBeUndefined());
 it('合計のない領収書は品目・税額・預り金などから推定しない',()=>expect(r('架空商店\n商品 450円\n消費税 45円\nお預り 500円\n小計 450円').amount).toBeUndefined());
 it('海外の通貨と円への自動換算を禁止',()=>{expect(r('Sample Hotel\nTOTAL USD 10.50').amount).toBeUndefined();expect(r('TOTAL $ 100\n税込合計 100円').amount).toBeUndefined();expect(r('TOTAL 100').amount).toBeUndefined()});
 it('英語領収書は明確な円の合計のみ候補',()=>expect(r('Sample Hotel\n2026/12/28\nTOTAL JPY 8,800')).toMatchObject({amount:8800,payee:'Sample Hotel',date:'2026-12-28'}));
 it('誤った桁区切り・点数・小数は拒否',()=>{for(const a of ['合計 12,34円','合計 1,200 150円','合計 11.20円','合計 0円','合計点数 5'])expect(r(a).amount).toBeUndefined()});
 it('有効期限や将来の日付、存在しない日付は候補にしない',()=>{expect(r('期限 2026/12/28\n発行日 2026/12/30').date).toBeUndefined();expect(r('2026/02/31').date).toBeUndefined()});
 it('発行者と発行日を明示した行を優先',()=>expect(r('架空別店舗\n発行者: 架空商店\n2026/12/27\n発行日 2026/12/28')).toMatchObject({payee:'架空商店',date:'2026-12-28'}));
 it('曖昧な日付と店名は手入力',()=>{const x=r('架空商店\n架空ホテル\n2026/12/27\n2026/12/28');expect(x.date).toBeUndefined();expect(x.payee).toBeUndefined()});
 it('登録番号・住所・電話を店名や金額にしない',()=>{const x=r('領収書\n〒600-0000\n登録番号 T1234567890123\nTEL 075-123-4567');expect(x.payee).toBeUndefined();expect(x.amount).toBeUndefined()});
});

describe('罫線つき領収証',()=>{
 const layout=(text:string,x0:number,y0:number,x1:number,y1:number)=>({text,confidence:90,bbox:{x0,y0,x1,y1}});
 it('領収額と和暦発行日、医療機関名を拾い点数を除外',()=>expect(r('診療費請求書兼領収証\n架空みらいクリニック\n患者番号 12345\n発行日 令和 8 年 6 月 15 日\n保険点数合計 700点\n請求金額 5,600円\n領 収 金 額 5,600 円')).toMatchObject({date:'2026-06-15',amount:5600,payee:'架空みらいクリニック'}));
 it('薬局発行と処方元を区別し支払額を優先',()=>expect(r('領収証\n調剤日 令和8年9月6日\n保険医療機関名 架空ほしクリニック\n保険点数合計 789点\n請求額計 9,999円\n入 金 額 2,370円\n薬局 架空メディカル四条店')).toMatchObject({date:'2026-09-06',amount:2370,payee:'薬局架空メディカル四条店'}));
 it('別セルの領収額を座標で拾う',()=>expect(parseReceiptText('診療費領収証\n架空病院\n発行日 令和8年8月9日\n領収金額\n今回未収金\n1,130円\n9,999円',today,[layout('領収金額',700,800,800,828),layout('1,130円',710,848,798,876),layout('9,999円',290,848,399,876),layout('今回未収金',285,800,400,828)])).toMatchObject({amount:1130,date:'2026-08-09',payee:'架空病院'}));
 it('請求額のみで領収扱いしない',()=>expect(r('診療費\n架空医院\n請求金額 4,000円\n今回未収金 4,000円\n保険点数 400点').amount).toBeUndefined());
 it('前回入金・診療点数は支払額にしない',()=>expect(r('診療費\n前回入金額 4,000円\n保険点数合計 400点').amount).toBeUndefined());
 it('同じ領収欄で候補が矛盾するなら保留',()=>expect(r('診療費\n領収額 2,000円\n入金額 3,000円').amount).toBeUndefined());
 it('患者の生年月日を発行日と混同しない',()=>expect(r('診療費\n生年月日 平成14年6月15日\n診療日 令和8年6月9日\n領収額 1,500円').date).toBe('2026-06-09'));
});

it('実OCR由来の単語間空白がある架空帳票から抽出できる',()=>expect(parseReceiptText('診療 費 請求 書 兼 領収 証\n架空 青空 クリ ニッ ク\n患者 番号 999999\n発行 日 令 和 8 年 6 月 15 日\n保険 点数 合計 700 点\n領収 金額\n5,600 円',today,[{text:'領収 金額',confidence:96,bbox:{x0:1051,y0:791,x1:1181,y1:822}},{text:'5,600 円',confidence:96,bbox:{x0:1071,y0:868,x1:1194,y1:902}}])).toMatchObject({date:'2026-06-15',payee:'架空青空クリニック',amount:5600}));

it('医療帳票で円の3桁区切りだけを補正し、2桁小数は拒否',()=>{expect(r('調剤日 令和8年9月6日\n入金額 2.370 円').amount).toBe(2370);expect(r('調剤日 令和8年9月6日\n入金額 2.37 円').amount).toBeUndefined();});

it('離れた領収額セルも同じ行で通貨を明記、間に別ラベルがあれば拒否',()=>{const l=(text:string,x0:number,x1:number)=>({text,confidence:90,bbox:{x0,y0:300,x1,y1:335}});const text='調剤日 令和8年9月6日\n入金額\n2.370 円';expect(parseReceiptText(text,today,[l('入金額',90,200),l('2.370 円',460,560)]).amount).toBe(2370);expect(parseReceiptText(text,today,[l('入金額',90,200),l('患者番号',240,330),l('2.370 円',460,560)]).amount).toBeUndefined()});
