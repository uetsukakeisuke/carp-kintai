from playwright.sync_api import sync_playwright
import datetime,zoneinfo,os
base='http://127.0.0.1:3119';today=datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Tokyo')).date()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 def pg(w=1500,who='admin',mobile=False):
  c=b.new_context(viewport={'width':w,'height':930},timezone_id='Asia/Tokyo',has_touch=mobile,is_mobile=mobile)
  c.add_cookies([{'name':'kt_session','value':'dummy-'+who,'url':base}]);x=c.new_page();x.set_default_timeout(60000);x.goto(base+'/manage/attendance/month?store=8001');return x
 def cell(x,who,d,available=True):return x.get_by_role('button',name=f'架空スタッフ{who} {d}日 '+('選択' if available else '登録対象外'),exact=True)
 def check(v,msg):assert v,msg;print('PASS',msg,flush=True)
 def fill(x):
  x.get_by_role('button',name='まとめて入力').click();x.locator('#att-start').fill('09:00');x.locator('#att-end').fill('17:00');x.locator('#att-break').select_option('actual');x.locator('#att-bs').fill('12:00');x.locator('#att-be').fill('13:00');x.locator('#att-reason').fill('架空確認済みの実績');x.get_by_role('button',name='入力内容を確認').click()
 def confirm(x):x.get_by_role('checkbox').check()
 x=pg();orig=x.get_by_role('link',name='架空スタッフA 1日 個別編集')
 orig.wait_for();orig.click();x.wait_for_url('**/manage/attendance?*');check('/manage/attendance?' in x.url,'通常クリックで個別日次画面');x.go_back();orig=x.get_by_role('link',name='架空スタッフA 1日 個別編集');orig.click(modifiers=['Control']);cell(x,'A',5,False)
 # 6日の空白までの範囲には既存実績があり、前の1件だけ残す。
 cell(x,'A',6).click(modifiers=['Shift']);check('1件選択' in x.inner_text('body') and '今回の範囲は選択していません' in x.inner_text('body'),'対象外混在は範囲全体を拒否');x.keyboard.press('Escape')
 orig=x.get_by_role('link',name='架空スタッフA 1日 個別編集');orig.click(modifiers=['Control']);cell(x,'B',2).click(modifiers=['Shift'])
 check('4件選択' in x.inner_text('body'),'Ctrl/Shiftでモード事前切替なしに範囲選択')
 for d in (3,4,5,today.day):check(cell(x,'A',d,False).is_disabled(),f'{d}日既存・申請・今日を保護')
 x.keyboard.press('Escape');check(x.get_by_role('button',name='まとめて入力').count()==0,'Escapeで解除')
 start=x.get_by_role('link',name='架空スタッフA 1日 個別編集');end=x.get_by_role('link',name='架空スタッフB 2日 個別編集')
 start.scroll_into_view_if_needed();table_y=x.locator('.amg-wrap').bounding_box()['y'];a=start.bounding_box();z=end.bounding_box();x.mouse.move(a['x']+a['width']/2,a['y']+a['height']/2);x.mouse.down();x.mouse.move(z['x']+z['width']/2,z['y']+z['height']/2,steps=12);x.mouse.up()
 check('4件選択' in x.inner_text('body'),'PCの直接ドラッグ範囲・遷移なし');check(abs(x.locator('.amg-wrap').bounding_box()['y']-table_y)<2,'ドラッグ中に表がずれない')
 x.screenshot(path='/tmp/carp-att-bulk-selected.png')
 fill(x);check(x.get_by_role('button',name='4件を登録する').is_disabled(),'事実確認が必須');check('実働 7.00時間 × 4件' in x.inner_text('body'),'実働時間を確定前に表示')
 confirm(x);x.screenshot(path='/tmp/carp-att-bulk-modal.png');x.get_by_role('button',name='4件を登録する').click();x.get_by_text('4件の勤怠実績を一括登録しました',exact=False).wait_for(timeout=60000);check(True,'架空4件のPC一括実績登録')
 mob=pg(390,mobile=True);mob.get_by_role('button',name='タップで日付を選択').click();cell(mob,'B',6).click();cell(mob,'B',7).click();check('2件選択' in mob.inner_text('body'),'スマホタップ選択');mob.screenshot(path='/tmp/carp-att-bulk-mobile.png',full_page=False)
 fill(mob);confirm(mob);mob.get_by_role('button',name='2件を登録する').click();mob.get_by_text('2件の勤怠実績を一括登録しました',exact=False).wait_for(timeout=60000);check(True,'架空2件のスマホ一括実績登録')
 x.reload();x.get_by_role('link',name='架空スタッフB 8日 個別編集').click(modifiers=['Control']);check(cell(x,'A',1,False).is_disabled() and cell(x,'B',2,False).is_disabled(),'登録後の再読み込み・再選択防止')
 limited=pg(390,'a');limited.wait_for_url(lambda url:'/manage/attendance/month' not in url,timeout=30000);check('/manage/attendance/month' not in limited.url and limited.get_by_text('まとめて入力',exact=True).count()==0,'一般スタッフは管理画面を拒否')
 b.close()
