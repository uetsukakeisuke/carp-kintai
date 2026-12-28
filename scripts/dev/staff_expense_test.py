from playwright.sync_api import sync_playwright
from PIL import Image,ImageDraw
import os,re,datetime,zoneinfo,openpyxl,io
base='http://127.0.0.1:3115'
today=datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Tokyo')).date().isoformat()
month=today[:7]
n=0
def ok(x,msg):
 global n
 assert x,msg
 n+=1;print('PASS',msg,flush=True)
def sample(i):
 path=f'/tmp/carp-fictional-receipt-{i}.jpg'
 im=Image.new('RGB',(500,650),'white');d=ImageDraw.Draw(im);d.text((35,30),f'SAMPLE - NOT A REAL RECEIPT\nTransaction {i}\n{today}\nAmount: JPY 1200',fill='black');im.save(path);return path
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE','/tmp/chromium'),args=['--no-sandbox'])
 def page(who,path):
  c=b.new_context(viewport={'width':390,'height':844},timezone_id='Asia/Tokyo')
  c.add_cookies([{'name':'kt_session','value':'dummy-'+who,'url':base}])
  pg=c.new_page();pg.goto(base+path);return pg
 def unlock(pg):
  for digit in '2580':pg.locator('.keypad button',has_text=re.compile('^'+digit+'$')).first.click()
  pg.get_by_role('heading',name='領収書を申請').wait_for(timeout=30000)
 def submit(pg,num,kind,payee,amount=1200):
  pg.locator('input[type=file]').set_input_files(sample(num))
  pg.locator('[name=payee]').fill(payee);pg.locator('[name=amount]').fill(str(amount))
  pg.locator('[name=category]').select_option('消耗品費');pg.locator('[name=purpose]').fill('架空テスト備品')
  pg.locator(f'[name=payment_kind][value={kind}]').check()
  pg.get_by_role('button',name='申請する').click()
 a=page('a','/me/expenses');a.wait_for_selector('.keypad')
 ok(a.get_by_role('heading',name='領収書を申請').count()==0,'PIN前に経費非表示')
 unlock(a)
 submit(a,1,'personal','架空文具店');a.get_by_role('status').filter(has_text='申請しました').wait_for(timeout=30000)
 ok(True,'立替申請成功')
 submit(a,2,'company','架空工具店',2000);a.get_by_role('status').filter(has_text='申請しました').wait_for(timeout=30000)
 ok('法人カード・会社払い（精算0円）' in a.inner_text('body'),'会社払いの精算ゼロ表示')
 submit(a,1,'personal','架空文具店');a.get_by_role('alert').filter(has_text='同じ領収書画像').wait_for(timeout=30000)
 ok(True,'同一画像の重複申請拒否')
 links=a.locator('a[href^="/api/staff-receipts/"]').evaluate_all('(els)=>els.map(e=>e.getAttribute("href"))')
 ok(len(links)==2,'本人の領収書2件')
 o=page('b','/me/expenses');unlock(o)
 ok('架空文具店' not in o.inner_text('body'),'別スタッフの申請非表示')
 status=o.evaluate('(u)=>fetch(u).then(r=>r.status)',links[0]);print('other status',status,flush=True);ok(status==404,'他人の画像URL拒否')
 status=a.evaluate('(u)=>fetch(u).then(r=>r.status)',links[0]);print('own status',status,flush=True);ok(status==200,'本人画像参照可')
 # manager admin review
 ad=page('admin','/manage/staff-expenses?ym='+month)
 ad.get_by_text('架空文具店',exact=False).first.wait_for(timeout=30000)
 def approve(payee,company=False):
  card=ad.locator('article').filter(has_text=payee)
  card.get_by_role('checkbox').check()
  card.get_by_role('button',name=re.compile('記録承認' if company else '精算承認')).click()
  card.get_by_text('承認済み',exact=True).wait_for(timeout=30000)
 approve('架空文具店');approve('架空工具店',True)
 ok('¥1,200' in ad.inner_text('body') and '¥2,000' in ad.inner_text('body'),'承認済み立替1200円・会社払い2000円')
 # duplicate with different photo (same date/vendor/amount)
 submit(o,3,'personal','架空文具店');o.get_by_role('status').filter(has_text='申請しました').wait_for(timeout=30000)
 ad.reload();d=ad.locator('article').filter(has_text='架空スタッフB').filter(has_text='架空文具店')
 d.get_by_role('checkbox').check()
 ok(d.get_by_role('button',name=re.compile('精算承認')).is_disabled(),'承認済み重複のUIブロック')
 d.get_by_label('差戻し理由').fill('同一の支払先・日付・金額を確認');d.get_by_role('button',name='差戻し').click();d.get_by_text('差戻し',exact=True).wait_for(timeout=30000)
 ok(True,'差戻し記録')
 # Excel actual output including company zero, no pending/rejected
 ad.wait_for_load_state('networkidle');ad.wait_for_timeout(1500)
 for attempt in range(3):
  response=ad.request.get(base+'/api/report?ym='+month);print('report status',response.status,flush=True)
  if response.status==200:break
  ad.wait_for_timeout(2000)
 ok(response.status==200,'Excel管理者出力成功')
 book=openpyxl.load_workbook(io.BytesIO(response.body()),data_only=True)
 ok(book.sheetnames==['給与報告','現金経費精算','旅費精算','スタッフ立替経費'],'既存3シートと追加1シート')
 sh=book['スタッフ立替経費'];ok(sh['B5'].value==1200 and sh['C5'].value==2000,'個人立替と会社払い別集計')
 detail=list(sh.values);ok(any(r[7]=='法人カード・会社払い' and r[8]==0 for r in detail if len(r)>8),'会社払いのExcel精算額0円')
 ok(not any('架空スタッフB' in str(r) for r in detail),'差戻しはExcel非掲載')
 response2=ad.request.get(base+'/api/report?ym='+month)
 book2=openpyxl.load_workbook(io.BytesIO(response2.body()),data_only=True)
 ok(list(book2['スタッフ立替経費'].values)==detail,'Excel再出力で重複なし')
 a.reload();a.get_by_text('承認済み・給与と同時精算予定').wait_for(timeout=30000)
 ok('¥1,200' in a.inner_text('body'),'本人に承認済み額表示')
 for w in (320,390):
  a.set_viewport_size({'width':w,'height':844});ok(a.evaluate('document.documentElement.scrollWidth<=innerWidth'),f'{w}pxスマホ表示')
 a.screenshot(path='/tmp/carp-staff-expense-preview.png',full_page=True)
 ad.screenshot(path='/tmp/carp-staff-expense-admin.png',full_page=True)
 open('/tmp/carp-staff-expense-demo.xlsx','wb').write(response.body())
 personal=ad.locator('article').filter(has_text='架空文具店').filter(has_text='架空スタッフA')
 personal.locator('summary').click();personal.get_by_role('checkbox').check();personal.get_by_label('支払照合メモ').fill('架空テスト：振込済み照合')
 personal.get_by_role('button',name='支払確認済みにする').click();personal.get_by_text('支払確認済み',exact=True).wait_for(timeout=30000)
 ok(True,'実際の支払確認後のみ精算済み')
 ad.wait_for_load_state('networkidle');ad.wait_for_timeout(1500)
 for attempt in range(3):
  paid=ad.request.get(base+'/api/report?ym='+month)
  if paid.status==200:break
  ad.wait_for_timeout(2000)
 paidbook=openpyxl.load_workbook(io.BytesIO(paid.body()),data_only=True)['スタッフ立替経費']
 ok(paidbook['B5'].value==0 and paidbook['E5'].value==1200,'精算済みは再出力で未精算0円・支払済1200円')
 b.close()
print('RESULT',n)
