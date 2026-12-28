from playwright.sync_api import sync_playwright
import os, subprocess, re
base='http://127.0.0.1:3105'
n=0
def ok(x,m):
    global n
    assert x,m
    n+=1
    print('PASS',m,flush=True)
def kp(pg,pin):
    for digit in pin: pg.locator('.keypad button',has_text=re.compile('^'+digit+'$')).first.click()
def fixture(mode): subprocess.run(['node','scripts/dev/pay-estimate-fixture.mjs',mode],check=True)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE','/usr/bin/chromium'),args=['--no-sandbox'])
    def page(who):
        c=b.new_context(viewport={'width':390,'height':844},timezone_id='Asia/Tokyo')
        c.add_cookies([{'name':'kt_session','value':'fake-session-'+who,'url':base}])
        pg=c.new_page();pg.goto(base+'/me/payslips');return pg
    a=page('a'); a.wait_for_selector('.keypad')
    ok('概算給与(仮)' not in a.inner_text('body'),'PIN前に表示しない')
    kp(a,'3691');a.wait_for_selector('[role=alert]')
    ok('概算給与(仮)' not in a.inner_text('body'),'誤PINでも非表示')
    kp(a,'2580');a.wait_for_selector('[aria-label="当月の概算給与"]',timeout=30000)
    ok('¥3,600' in a.inner_text('body'),'本人の実働3時間×1200円')
    ok('3時間00分' in a.inner_text('body'),'実働時間')
    ok('未集計' in a.inner_text('body'),'過去の打刻漏れ')
    ok('正式な支給額・手取り額ではありません' in a.inner_text('body'),'仮の表示')
    fixture('update');a.evaluate("window.dispatchEvent(new Event('focus'))");a.get_by_text('¥4,200',exact=True).wait_for(timeout=30000)
    ok(True,'フォーカスで最新打刻反映')
    for w in (390,320):
        a.set_viewport_size({'width':w,'height':844})
        ok(a.evaluate('document.documentElement.scrollWidth <= innerWidth'),f'幅{w}px')
    a.set_viewport_size({'width':390,'height':844});a.screenshot(path='/tmp/carp-pay-estimate-deploy-preview.png')
    bpg=page('b');bpg.wait_for_selector('.keypad')
    cookie=next(c for c in a.context.cookies() if c['name']=='kt_slip')
    bpg.context.add_cookies([cookie]);bpg.reload();bpg.wait_for_selector('.keypad')
    ok('¥4,200' not in bpg.inner_text('body'),'他者PIN鍵は無効')
    kp(bpg,'2580');bpg.get_by_text('¥2,000',exact=True).wait_for(timeout=30000)
    ok('¥4,200' not in bpg.inner_text('body'),'B本人のみ')
    c=page('c');kp(c,'2580');c.get_by_text('明細を閉じる',exact=True).wait_for(timeout=30000)
    ok('概算給与(仮)' not in c.inner_text('body'),'月給者除外')
    fixture('expire');a.reload();a.wait_for_selector('.keypad')
    ok('¥4,200' not in a.inner_text('body'),'期限切れで非表示')
    bpg.get_by_text('明細を閉じる',exact=True).click();bpg.wait_for_selector('.keypad')
    ok('¥2,000' not in bpg.inner_text('body'),'閉じると非表示')
    b.close()
print('RESULT',n)
