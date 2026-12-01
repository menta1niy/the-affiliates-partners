"""Final integrated lead UI: one finance entry point, safe short iPhone layout."""

import threading
import unittest
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright

from tests.test_admin_participant_browser import BrowserHandler
from tests.test_referral_summary_mobile_browser import REFERRAL_FIXTURE


class IntegratedParticipantBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), BrowserHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f'http://127.0.0.1:{cls.server.server_port}/partners/#tgWebAppData=stage3-integrated'

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=3)

    def test_one_finance_panel_without_bank_inputs_and_last_card_clear_of_dock(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width, height in ((320, 568), (375, 667), (390, 664), (390, 844), (430, 932)):
                    with self.subTest(width=width, height=height):
                        page = browser.new_page(viewport={'width': width, 'height': height},
                                                is_mobile=True, has_touch=True,
                                                reduced_motion='reduce')
                        errors = []
                        page.on('pageerror', lambda error: errors.append(str(error)))
                        page.add_init_script(REFERRAL_FIXTURE)
                        page.goto(self.url)
                        page.wait_for_function("document.querySelector('#kpi-total')?.textContent === '1'")
                        page.evaluate("""() => {
                          document.documentElement.classList.add('tg-webapp','tg-fullscreen');
                          document.documentElement.style.setProperty('--tg-overlay-clearance','116px');
                          document.documentElement.style.setProperty('--tg-safe-bottom','14px');
                          document.documentElement.style.setProperty('--tg-content-bottom','14px');
                        }""")
                        page.locator('#participant-nav [data-view="profile"]').click()
                        self.assertEqual(page.locator('#participant-finance-panel').count(),1)
                        self.assertEqual(page.locator('#participant-finance-entry').inner_text().strip(),'')
                        self.assertEqual(page.locator('#finance-payout-phone, #finance-payout-bank').count(),0)
                        contact = page.locator('#finance-contact-admin')
                        self.assertTrue(contact.is_visible())
                        self.assertIn('t.me/',contact.get_attribute('href'))
                        page.evaluate('window.scrollTo(0,document.documentElement.scrollHeight)')
                        geometry = page.evaluate("""() => {
                          const d=document.querySelector('#participant-nav').getBoundingClientRect();
                          const p=document.querySelector('#participant-finance-panel').getBoundingClientRect();
                          return {dockTop:d.top, financeBottom:p.bottom,
                                  overflow:document.documentElement.scrollWidth-innerWidth};
                        }""")
                        self.assertLessEqual(geometry['financeBottom'],geometry['dockTop']-8,geometry)
                        self.assertLessEqual(geometry['overflow'],1,geometry)
                        self.assertFalse(errors,errors)
                        page.close()
            finally:
                browser.close()


if __name__ == '__main__':
    unittest.main()
