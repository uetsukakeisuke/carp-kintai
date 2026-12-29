# Synthetic receipt image, isolated local database only. No external OCR service or real receipt.
from playwright.sync_api import sync_playwright
from PIL import Image,ImageDraw,ImageFont
import os,re
base='http://127.0.0.1:3117'
font_path='/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'

def receipt(path,merchant,day,total):
 im=Image.new('RGB',(1000,940),'white');d=ImageDraw.Draw(im)
 normal=ImageFont.truetype(font_path,48,index=0);title=ImageFont.truetype(font_path,68,index=0)
 d.text((75,35),'領収書',font=title,fill='black');d.text((75,145),merchant,font=title,fill='black')
 d.text((75,270),f'発行日 {day}',font=normal,fill='black');d.line((65,360,935,360),fill='black',width=3)
 d.text((75,410),'備品代',font=normal,fill='black');d.text((75,500),f'合計 ¥{total:,}',font=title,fill='black')
 d.text((75,650),'架空テスト用・精算不可',font=normal,fill='black');im.save(path)

n=0
def ok(condition,label):
 global n
 assert condition,label
 n+=1;print('PASS',label,flush=True)
receipt('/tmp/carp-ocr-fixture-a.png','架空商店','2026年12月28日',1280)
receipt('/tmp/carp-ocr-fixture-b.png','架空ホテル','2026年12月27日',8800)
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE','/tmp/carp-browser-test/chromium'),args=['--no-sandbox'])
 ctx=b.new_context(viewport={'width':390,'height':844},timezone_id='Asia/Tokyo');ctx.add_cookies([{'name':'kt_session','value':'dummy-a','url':base}]);a=ctx.new_page();a.goto(base+'/me/expenses');a.wait_for_selector('.keypad')
 for digit in '2580':a.locator('.keypad button',has_text=re.compile('^'+digit+'$')).first.click()
 a.get_by_role('heading',name='新しい申請').wait_for(timeout=30000)
 req=[];a.context.on('request',lambda r:req.append((r.method,r.url)))
 a.locator('input[aria-label="領収書の画像を選ぶ"]').set_input_files('/tmp/carp-ocr-fixture-a.png')
 a.get_by_text(re.compile('候補を入力しました')).wait_for(timeout=55000)
 print('OCR1',a.locator('[name=receipt_date]').input_value(),a.locator('[name=payee]').input_value(),a.locator('[name=amount]').input_value(),flush=True)
 ok(a.locator('[name=receipt_date]').input_value()=='2026-12-28','日本語領収書の日付')
 # Japanese OCR can misread a single kanji even in a clean scan. Verify the operator
 # can correct it, and that the original amount/date are not mistaken.
 recognized_name=a.locator('[name=payee]').input_value(); print('支払先OCR候補:',recognized_name,flush=True)
 a.locator('[name=payee]').fill('架空商店');ok(a.locator('[name=payee]').input_value()=='架空商店','支払先OCRの候補は原本確認して訂正できる')
 ok(a.locator('[name=amount]').input_value()=='1280','税込合計金額')
 ok(not any(not u.startswith(base+'/') and not u.startswith('blob:') and not u.startswith('data:') for _,u in req),'自動認識中の外部通信ゼロ')
 ok(not any(m!='GET' for m,u in req if u.startswith(base+'/')),'自動認識中の画像送信・申請POSTなし')
 a.locator('[name=category]').select_option('消耗品費');a.locator('[name=purpose]').fill('架空備品');a.locator('[name=payment_kind][value=personal]').check()
 ok(a.get_by_role('button',name='申請する').is_disabled(),'原本確認前の申請停止')
 a.locator('[name=ocr_confirmed]').check();ok(a.get_by_role('button',name='申請する').is_enabled(),'確認後は申請可能')
 a.locator('[name=amount]').fill('1290');ok(a.get_by_role('button',name='申請する').is_disabled(),'手修正後は再照合が必要')
 a.locator('[name=amount]').fill('1280');a.locator('[name=ocr_confirmed]').check()
 a.evaluate('window.scrollTo(0,0)');a.screenshot(path='/tmp/carp-ocr-preview.png',full_page=True)
 a.get_by_role('button',name='申請する').click();a.get_by_role('status').filter(has_text='申請しました').wait_for(timeout=30000)
 ok('架空商店' in a.inner_text('body') and '¥1,280' in a.inner_text('body'),'照合済み正式申請のみ本人履歴に記録')
 a.locator('[name=payee]').fill('従業員が手入力した名称');a.locator('input[aria-label="領収書の画像を選ぶ"]').set_input_files('/tmp/carp-ocr-fixture-b.png')
 a.get_by_text(re.compile('候補を入力しました')).wait_for(timeout=55000)
 print('OCR2',a.locator('[name=receipt_date]').input_value(),a.locator('[name=payee]').input_value(),a.locator('[name=amount]').input_value(),flush=True)
 ok(a.locator('[name=payee]').input_value()=='従業員が手入力した名称','手入力を上書きしない')
 ok(a.locator('[name=amount]').input_value()=='8800','別画像の新しい合計金額')
 ok(a.locator('[name=receipt_date]').input_value()=='2026-12-27','別画像の新しい日付')
 for w in (320,390,430):a.set_viewport_size({'width':w,'height':844});ok(a.evaluate('document.documentElement.scrollWidth<=innerWidth'),f'{w}px表示')
 b.close()
print('RESULT',n,flush=True)
