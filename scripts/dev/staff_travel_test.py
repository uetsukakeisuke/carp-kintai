from playwright.sync_api import sync_playwright
from PIL import Image,ImageDraw
import datetime,zoneinfo,openpyxl,io,os,re
base='http://127.0.0.1:3117'
today=datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Tokyo')).date().isoformat(); month=today[:7]
n=0
def ok(x,msg):
 global n
 assert x,msg
 n+=1;print('PASS',msg,flush=True)
def image(i):
 p=f'/tmp/carp-travel-fictional-{i}.png'; im=Image.new('RGB',(500,280),'white');d=ImageDraw.Draw(im);d.text((30,30),f'FICTIONAL TEST ONLY\nReceipt No {i}  {today}\nJPY 1160',fill='black');im.save(p);return p
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE','/usr/bin/chromium'),args=['--no-sandbox'])
 def page(who,path):
  ctx=b.new_context(viewport={'width':390,'height':844},timezone_id='Asia/Tokyo');ctx.add_cookies([{'name':'kt_session','value':'dummy-'+who,'url':base}]);pg=ctx.new_page();pg.goto(base+path);return pg
 def unlock(pg):
  pg.wait_for_selector('.keypad');ok(pg.get_by_role('heading',name='新しい申請').count()==0,'PIN前は申請フォーム非表示')
  for digit in '2580':pg.locator('.keypad button',has_text=re.compile('^'+digit+'$')).first.click()
  pg.get_by_role('heading',name='新しい申請').wait_for(timeout=30000)
 def submit(pg,num,kind,transport,payee,amount):
  pg.get_by_role('button',name='旅費・交通費',exact=True).click();pg.locator('[name=travel_kind]').select_option(transport)
  if transport=='鉄道':
   pg.locator('[name=travel_from]').fill('京都駅');pg.locator('[name=travel_to]').fill('新大阪駅');pg.locator('[name=travel_direction]').select_option('往復')
  else:pg.locator('[name=travel_detail]').fill('架空ホテル 1泊')
  pg.locator('[name=payee]').fill(payee);pg.locator('[name=amount]').fill(str(amount));pg.locator('[name=purpose]').fill('架空の客先訪問')
  pg.locator('input[aria-label="領収書の画像を選ぶ"]').set_input_files(image(num))
  pg.locator(f'[name=payment_kind][value={kind}]').check()
  pg.get_by_role('button',name='申請する').click()
 a=page('a','/me/expenses');unlock(a)
 a.get_by_role('button',name='旅費・交通費',exact=True).click();a.locator('[name=travel_kind]').select_option('鉄道')
 ok(a.locator('[name=travel_from]').is_visible() and a.locator('[name=travel_direction]').is_visible(),'鉄道の区間・片道往復入力')
 for w in (320,390,430):
  a.set_viewport_size({'width':w,'height':844});ok(a.evaluate('document.documentElement.scrollWidth<=innerWidth'),f'{w}pxモバイル表示')
 a.set_viewport_size({'width':390,'height':844});a.locator('[name=travel_from]').fill('京都駅');a.locator('[name=travel_to]').fill('新大阪駅');a.locator('[name=travel_direction]').select_option('往復');a.locator('[name=payee]').fill('架空鉄道');a.locator('[name=amount]').fill('1160');a.locator('[name=purpose]').fill('架空の客先訪問');a.locator('input[aria-label="領収書の画像を選ぶ"]').set_input_files(image(1));a.locator('[name=payment_kind][value=personal]').check();a.evaluate('window.scrollTo(0,0)');a.wait_for_timeout(400);a.screenshot(path='/tmp/carp-travel-preview.png',full_page=True)
 a.get_by_role('button',name='申請する').click();a.get_by_role('status').filter(has_text='申請しました').wait_for(timeout=30000)
 ok('京都駅 → 新大阪駅（往復）' in a.inner_text('body'),'旅費の区間を本人履歴へ保存')
 submit(a,2,'company','宿泊','架空ホテル',8800);a.get_by_role('status').filter(has_text='申請しました').wait_for(timeout=30000)
 ok('法人カード・会社払い（精算0円）' in a.inner_text('body'),'宿泊の会社払いは精算0円')
 submit(a,1,'personal','鉄道','架空鉄道',1160);a.get_by_role('alert').filter(has_text='同じ領収書画像').wait_for(timeout=30000);ok(True,'同一画像の二重申請拒否')
 o=page('b','/me/expenses');unlock(o);ok('架空鉄道' not in o.inner_text('body'),'他スタッフの旅費履歴は非表示')
 links=a.locator('a[href^="/api/staff-receipts/"]').evaluate_all('(els)=>els.map(e=>e.getAttribute("href"))');ok(o.evaluate('(u)=>fetch(u).then(r=>r.status)',links[0])==404,'他人の画像URL拒否')
 ad=page('admin','/manage/staff-expenses?ym='+month)
 for payee,company in [('架空鉄道',False),('架空ホテル',True)]:
  card=ad.locator('article').filter(has_text=payee);card.get_by_role('checkbox').check();card.get_by_role('button',name=re.compile('記録承認' if company else '精算承認')).click();card.get_by_text('承認済み',exact=True).wait_for(timeout=30000)
 ok('京都駅 → 新大阪駅（往復）' in ad.inner_text('body'),'管理者の承認画面に移動区間を記録')
 ad.wait_for_load_state('networkidle');ad.wait_for_timeout(1000)
 for attempt in range(3):
  response=ad.request.get(base+'/api/report?ym='+month)
  if response.status==200:break
  ad.wait_for_timeout(2000)
 ok(response.status==200,'管理者の給与報告Excel出力'); book=openpyxl.load_workbook(io.BytesIO(response.body()),data_only=True);sh=book['スタッフ立替経費'];ok(sh['B5'].value==1160 and sh['C5'].value==8800,'個人旅行立替1160円／会社払い8800円を分離');rows=list(sh.values);ok(any('京都駅 → 新大阪駅' in str(r[5]) for r in rows if len(r)>5),'給与報告に旅費目的・区間');ok(any(r[7]=='法人カード・会社払い' and r[8]==0 for r in rows if len(r)>8),'会社払いのExcel精算額0円');open('/tmp/carp-travel-test.xlsx','wb').write(response.body())
 a.reload();ok('旅費交通費 ¥1,160' in a.inner_text('body'),'本人の承認済み旅費内訳')
 b.close()
print('RESULT',n,flush=True)
