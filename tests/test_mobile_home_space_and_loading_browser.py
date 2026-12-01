"""iPhone Telegram Home: no stacked bottom spacers; fast local-font boot."""

import threading
import unittest
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright

from tests.test_admin_participant_browser import BrowserHandler
from tests.test_referral_summary_mobile_browser import REFERRAL_FIXTURE


class MobileHomeSpaceAndLoadingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), BrowserHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=3)

    def test_mobile_home_last_card_near_dock_and_fonts_local(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width, height in ((320, 568), (375, 667), (390, 844), (430, 932)):
                    with self.subTest(width=width, height=height):
                        page = browser.new_page(
                            viewport={"width": width, "height": height},
                            is_mobile=True,
                            has_touch=True,
                            reduced_motion="reduce",
                        )
                        # The fixture authenticates via URL initData, and the
                        # remote Telegram SDK isn't part of this layout test.
                        page.route(
                            "https://telegram.org/js/telegram-web-app.js",
                            lambda route: route.fulfill(
                                status=200, content_type="text/javascript", body=""
                            ),
                        )
                        requests = []
                        errors = []
                        page.on("request", lambda request: requests.append(request.url))
                        page.on("pageerror", lambda exc: errors.append(str(exc)))
                        page.add_init_script(REFERRAL_FIXTURE)
                        page.goto(self.base + "/partners/#tgWebAppData=mobile-space")
                        page.wait_for_function(
                            "document.querySelector('#kpi-total')?.textContent === '1'"
                        )
                        self.assertTrue(
                            page.locator("body").evaluate(
                                "element => element.classList.contains('participant-tabs-enabled')"
                            )
                        )
                        self.assertFalse(any("fonts.googleapis.com" in url or
                                             "fonts.gstatic.com" in url for url in requests), requests)
                        self.assertFalse(any("/mvp/my-events" in url for url in requests),
                                         "Activity history must be lazy on Home")
                        page.evaluate("""() => {
                          const root=document.documentElement;
                          root.classList.add('tg-webapp','tg-fullscreen');
                          root.style.setProperty('--tg-overlay-clearance','116px');
                          root.style.setProperty('--tg-safe-bottom','14px');
                          root.style.setProperty('--tg-content-bottom','14px');
                        }""")
                        page.evaluate("window.scrollTo(0,document.documentElement.scrollHeight)")
                        geo = page.evaluate("""() => {
                          const rect=(selector)=>document.querySelector(selector).getBoundingClientRect();
                          const promo=rect('#participant-courier-promo');
                          const dock=rect('#participant-nav');
                          const footer=document.querySelector('footer');
                          return {
                            gap:dock.top-promo.bottom,
                            promoBottom:promo.bottom,dockTop:dock.top,
                            footerVisible:getComputedStyle(footer).display !== 'none',
                            mainPadding:getComputedStyle(document.querySelector('main')).paddingBottom,
                            homePadding:getComputedStyle(document.querySelector('#participant-home')).paddingBottom,
                            overflow:document.documentElement.scrollWidth-innerWidth,
                          };
                        }""")
                        self.assertFalse(geo["footerVisible"], geo)
                        self.assertEqual(geo["mainPadding"], "0px", geo)
                        self.assertEqual(geo["homePadding"], "0px", geo)
                        self.assertGreaterEqual(geo["gap"], 10, geo)
                        self.assertLessEqual(geo["gap"], 85, geo)
                        self.assertLessEqual(geo["overflow"], 1, geo)
                        page.locator('#participant-nav [data-view="statistics"]').click()
                        page.wait_for_function("""() => performance.getEntriesByType('resource')
                          .some(entry=>entry.name.includes('/mvp/my-events'))""")
                        self.assertFalse(errors, errors)
                        print(f"MOBILE_HOME_GEOMETRY {width}x{height}: {geo}")
                        page.close()
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
