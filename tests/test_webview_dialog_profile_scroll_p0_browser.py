"""P0 regression: usable offer modal and complete profile on short Telegram iPhones.

Synthetic browser fixtures only: does not contact production or submit payments.
"""

import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

from tests.test_admin_participant_browser import BrowserHandler
from tests.test_participant_redesign_browser import FIXTURE as OFFER_FIXTURE
from tests.test_referral_summary_mobile_browser import REFERRAL_FIXTURE


class WebviewScrollP0BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), BrowserHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f'http://127.0.0.1:{cls.server.server_port}/partners/#tgWebAppData=p0-scroll'

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=3)

    @staticmethod
    def emulate_fullscreen(page):
        page.evaluate("""() => {
          const html=document.documentElement;
          html.classList.add('tg-webapp','tg-fullscreen');
          html.style.setProperty('--tg-overlay-clearance','116px');
          html.style.setProperty('--tg-safe-bottom','14px');
          html.style.setProperty('--tg-content-bottom','14px');
        }""")

    def test_offer_modal_fills_available_viewport_and_scrolls_to_final_action(self):
        fixture = OFFER_FIXTURE.replace(
            "stage:'assigned',", "stage:'assigned',is_assigned:false,can_apply:true,"
        )
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width, height, fullscreen in (
                    (320, 568, False), (375, 667, False), (390, 844, True),
                    (430, 932, True), (390, 664, True)
                ):
                    with self.subTest(width=width, height=height, fullscreen=fullscreen):
                        page = browser.new_page(viewport={'width': width, 'height': height},
                                                is_mobile=True, has_touch=True,
                                                device_scale_factor=2,
                                                reduced_motion='reduce')
                        errors = []
                        page.on('pageerror', lambda e: errors.append(str(e)))
                        page.add_init_script(fixture)
                        page.goto(self.url)
                        page.wait_for_function("document.querySelector('#kpi-total')?.textContent === '4'")
                        if fullscreen:
                            self.emulate_fullscreen(page)
                        page.locator('#participant-nav [data-view="offers"]').click()
                        page.locator('#offers .offer-item').filter(has_text='Альфа Банк').locator(
                            '.participant-offer-detail-button').click()
                        dialog = page.locator('#participant-offer-dialog')
                        dialog.wait_for(state='visible')
                        action = dialog.locator('.participant-offer-start')
                        action.wait_for(state='visible')
                        # The long body is intentional: verify the last real CTA,
                        # not only the first screen of the modal.
                        before = page.evaluate("""() => {
                          const d=document.getElementById('participant-offer-dialog');
                          const h=d.querySelector('.participant-offer-dialog-head');
                          const b=d.querySelector('#participant-offer-dialog-content');
                          const r=d.getBoundingClientRect();return {
                            dialog:r.toJSON(),head:h.getBoundingClientRect().toJSON(),
                            scrollHeight:b.scrollHeight,clientHeight:b.clientHeight,
                            overflow:getComputedStyle(b).overflowY,
                            pageOverflow:document.documentElement.scrollWidth-innerWidth,
                            screenHeight:innerHeight
                          };
                        }""")
                        self.assertEqual(before['overflow'], 'auto', before)
                        self.assertGreater(before['scrollHeight'], before['clientHeight']+20, before)
                        self.assertLessEqual(before['dialog']['bottom'], height-12, before)
                        self.assertGreaterEqual(before['dialog']['top'], 115 if fullscreen else 12, before)
                        self.assertLessEqual(before['pageOverflow'], 1, before)
                        action.scroll_into_view_if_needed()
                        after = page.evaluate("""() => {
                          const d=document.getElementById('participant-offer-dialog');
                          const h=d.querySelector('.participant-offer-dialog-head');
                          const b=d.querySelector('#participant-offer-dialog-content');
                          const a=d.querySelector('.participant-offer-start');
                          const r=a.getBoundingClientRect();
                          const bb=b.getBoundingClientRect();
                          const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                          return {
                            headerTop:h.getBoundingClientRect().top,
                            scroll:b.scrollTop,body:bb.toJSON(),action:r.toJSON(),
                            hit:hit===a||a.contains(hit),
                            modalOverflow:d.scrollWidth-d.clientWidth
                          };
                        }""")
                        self.assertGreater(after['scroll'], 10, after)
                        self.assertAlmostEqual(after['headerTop'], before['head']['top'], delta=1)
                        self.assertGreaterEqual(after['action']['top'], after['body']['top']-1, after)
                        self.assertLessEqual(after['action']['bottom'], after['body']['bottom']+1, after)
                        self.assertTrue(after['hit'], after)
                        self.assertLessEqual(after['modalOverflow'], 1, after)
                        if width == 390 and fullscreen:
                            page.screenshot(path=str(Path(__file__).parent /
                                '_p0_webview_modal_scrolled_390.png'))
                        dialog.locator('#participant-offer-close').click()
                        self.assertFalse(dialog.is_visible())
                        self.assertFalse(errors, errors)
                        page.close()
            finally:
                browser.close()

    def test_profile_disclosure_referral_label_and_last_card_clear_dock(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width, height in ((320, 568), (375, 667), (390, 844), (430, 932)):
                    with self.subTest(width=width, height=height):
                        page = browser.new_page(viewport={'width': width, 'height': height},
                                                is_mobile=True, has_touch=True,
                                                reduced_motion='reduce')
                        errors = []
                        page.on('pageerror', lambda e: errors.append(str(e)))
                        page.add_init_script(REFERRAL_FIXTURE)
                        page.goto(self.url)
                        page.wait_for_function("document.querySelector('#kpi-total')?.textContent === '1'")
                        self.emulate_fullscreen(page)
                        page.locator('#participant-nav [data-view="profile"]').click()
                        page.locator('#participant-referral-summary').wait_for(state='visible')
                        labels = page.locator('#participant-referral-summary span').all_inner_texts()
                        self.assertEqual(labels, ['ПРИГЛАШЕНО','НАЧИСЛЕНО'])
                        if width == 390:
                            page.locator('#participant-referral-summary').screenshot(
                                path=str(Path(__file__).parent / '_p0_referral_label_390.png')
                            )
                        disclosure = page.locator('#profile-section .participant-technical')
                        summary = disclosure.locator('summary')
                        initial = summary.evaluate("""e => ({
                          content:getComputedStyle(e,'::after').content,
                          transform:getComputedStyle(e,'::after').transform,
                          marker:getComputedStyle(e).listStyleType,
                          height:e.getBoundingClientRect().height
                        })""")
                        self.assertEqual(initial['content'],'""',initial)
                        self.assertGreaterEqual(initial['height'],44,initial)
                        self.assertNotEqual(initial['transform'],'none',initial)
                        summary.click()
                        self.assertTrue(disclosure.evaluate('el=>el.open'))
                        expanded = summary.evaluate("e=>getComputedStyle(e,'::after').transform")
                        self.assertNotEqual(initial['transform'],expanded)
                        self.assertTrue(page.locator('#profile-internal-id').is_visible())
                        if width == 390:
                            disclosure.screenshot(path=str(
                                Path(__file__).parent / '_p0_technical_chevron_390.png'
                            ))
                        summary.click()
                        self.assertFalse(disclosure.evaluate('el=>el.open'))
                        page.evaluate('window.scrollTo(0,document.documentElement.scrollHeight)')
                        page.wait_for_timeout(80)
                        geometry = page.evaluate("""() => {
                          const d=document.querySelector('#participant-nav').getBoundingClientRect();
                          const f=document.querySelector('#participant-finance-panel').getBoundingClientRect();
                          return {dockTop:d.top,financeBottom:f.bottom,
                            scrollY:window.scrollY,full:document.documentElement.scrollHeight,
                            overflow:document.documentElement.scrollWidth-innerWidth};
                        }""")
                        self.assertGreater(geometry['scrollY'],100,geometry)
                        self.assertLessEqual(geometry['financeBottom'],geometry['dockTop']-8,geometry)
                        self.assertLessEqual(geometry['overflow'],1,geometry)
                        if width==390:
                            page.screenshot(path=str(Path(__file__).parent /
                                '_p0_webview_profile_bottom_390.png'))
                        self.assertFalse(errors, errors)
                        page.close()
            finally:
                browser.close()


if __name__ == '__main__':
    unittest.main()
