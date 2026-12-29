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
