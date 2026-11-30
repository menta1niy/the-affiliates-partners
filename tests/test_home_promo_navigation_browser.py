"""Isolated Chromium regression for the 2026-11 Home promo and navigation.

Uses a local static server and synthetic fetch responses; no production traffic.
"""
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

from tests.test_admin_participant_browser import BrowserHandler
from tests.test_participant_redesign_browser import FIXTURE


ROOT = Path(__file__).resolve().parents[1]
SUPPORT_URL = "https://t.me/AffiliatesAdmin"
CATEGORIES = {
    "rko": ("РКО", "Расчётный счёт для бизнеса"),
    "mfo": ("МФО", "Микрозайм для клиентов"),
    "hr": ("HR", "Курьерская вакансия"),
    "cards": ("КАРТЫ", "Дебетовая карта Альфа"),
}


class PromoBrowserHandler(BrowserHandler):
    """Extend the existing browser fixture server for the new bundled SVG."""

    def do_GET(self):
        if self.path == "/partners/courier-affiliates.svg":
            data = (ROOT / "web" / "courier-affiliates.svg").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "image/svg+xml")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        return super().do_GET()


def promo_fixture():
    """Reuse the known signed session fixture; vary four offer categories."""
    fixture = FIXTURE
    fixture = fixture.replace("category:'Дебетовая карта'", "category:'РКО',is_assigned:false")
    fixture = fixture.replace("category:'Карты'", "category:'МФО',is_assigned:false")
    fixture = fixture.replace("category:'Банк'", "category:'HR',is_assigned:false")
    fixture = fixture.replace("category:'Карта'", "category:'Дебетовые карты',is_assigned:false")
    fixture = fixture.replace("name:'Альфа Банк — очень длинное название банковского предложения'",
                              "name:'Расчётный счёт для бизнеса'")
    fixture = fixture.replace("name:'Вторая карта'", "name:'Микрозайм для клиентов'")
    fixture = fixture.replace("name:'Третье предложение'", "name:'Курьерская вакансия'")
    fixture = fixture.replace("name:'Завершённое'", "name:'Дебетовая карта Альфа'")
    # Explicit zero-balance response tests support fallback without withdrawal.
    fixture = fixture.replace("      '/mvp/overview': {", """      '/finance/overview': {
        balances:{available_rub:0,reserved_rub:0,paid_rub:0,accrued_rub:0},
        withdrawals:[],accruals:[],referral:{invited_count:0,earned_kopeks:0}
      },
      '/mvp/my-events': {events:[]},
      '/statistics/overview': {
        assigned_count:0,stages:{assigned:0,in_progress:0,submitted:0,completed:0,rejected:0},
        potential:{not_started_rub:0,in_work_rub:0,hold_rub:0},
        verified:{available_rub:0,reserved_rub:0,paid_rub:0,accrued_rub:0}
      },
      '/mvp/overview': {""")
    return fixture


class HomePromoNavigationBrowserTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), PromoBrowserHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def open_page(self, browser, width):
        page = browser.new_page(viewport={"width": width, "height": 844})
        page.add_init_script(promo_fixture())
        page.goto(self.base + "/partners/#tgWebAppData=promo-fixture&state=active")
        page.locator('#participant-home [data-home-category="rko"]').wait_for(state="visible")
        page.locator("#offers .offer-item").first.wait_for(state="attached")
        return page

    def assert_no_overflow(self, page, width):
        sizes = page.evaluate("""() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
          body: document.body.scrollWidth
        })""")
        self.assertEqual(sizes["viewport"], width, sizes)
        self.assertLessEqual(sizes["document"], width + 1, sizes)
        self.assertLessEqual(sizes["body"], width + 1, sizes)

    def assert_support_link(self, element):
        self.assertEqual(element.get_attribute("href"), SUPPORT_URL)
        self.assertEqual(element.get_attribute("target"), "_blank")
        rel = (element.get_attribute("rel") or "").split()
        self.assertIn("noopener", rel)
        self.assertIn("noreferrer", rel)

    def test_mobile_bank_cta_four_categories_and_courier(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430):
                    with self.subTest(width=width):
                        page = self.open_page(browser, width)
                        errors = []
                        page.on("pageerror", lambda exc: errors.append(str(exc)))
                        self.assertFalse(page.locator(".participant-support").is_visible())
                        self.assertFalse(page.locator("#stats-section").is_visible())
                        self.assertEqual(page.locator("[data-home-category]").count(), 4)
                        self.assert_support_link(page.locator("#participant-header-support"))
                        courier = page.locator("#participant-courier-promo")
                        self.assertTrue(courier.is_visible())
                        self.assertIn("15 000", courier.inner_text())
                        self.assert_support_link(courier.locator(".participant-courier-cta"))
                        self.assertTrue(courier.locator("img").evaluate("img => img.complete && img.naturalWidth > 0"))
                        self.assert_no_overflow(page, width)
                        if width in (320, 390):
                            page.screenshot(path=str(ROOT / "tests" / f"_preview_home_{width}.png"),
                                            full_page=True)

                        page.locator("#participant-next-action").click()
                        self.assertTrue(page.locator("#participant-offers-view").is_visible())
                        self.assertFalse(page.locator("#participant-offer-dialog").evaluate("e => e.open"))
                        self.assertEqual(page.locator("#offers .offer-item").count(), 4)
                        page.locator('#participant-nav [data-view="home"]').click()

                        for category, (label, expected_name) in CATEGORIES.items():
                            with self.subTest(width=width, category=category):
                                page.locator(f'[data-home-category="{category}"]').click()
                                self.assertTrue(page.locator("#participant-offers-view").is_visible())
                                self.assertTrue(page.locator("#participant-category-active").is_visible())
                                self.assertEqual(page.locator("#participant-category-active-name").inner_text(), label)
                                self.assertEqual(page.locator("#offers .offer-item").count(), 1)
                                self.assertIn(expected_name, page.locator("#offers .offer-item").inner_text())
                                self.assertFalse(page.locator("#participant-offer-dialog").evaluate("e => e.open"))
                                page.locator("#participant-category-clear").click()
                                self.assertFalse(page.locator("#participant-category-active").is_visible())
                                self.assertEqual(page.locator("#offers .offer-item").count(), 4)
                                page.locator('#participant-nav [data-view="home"]').click()
                                self.assert_no_overflow(page, width)
                        self.assertEqual(errors, [], errors)
                        page.close()
            finally:
                browser.close()

    def test_activity_payout_focus_and_zero_balance_support(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430):
                    with self.subTest(width=width):
                        page = self.open_page(browser, width)
                        page.locator('#participant-nav [data-view="statistics"]').click()
                        cta = page.locator("#activity-finance-cta")
                        self.assertTrue(cta.is_visible())
                        self.assertEqual(cta.get_attribute("data-focus-payout"), "")
                        cta.click()
                        self.assertTrue(page.locator("#participant-profile-view").is_visible())
                        self.assertTrue(page.locator("#participant-finance-panel").is_visible())
                        self.assertTrue(page.locator("#participant-finance-entry").is_visible())
                        self.assert_support_link(page.locator("#participant-profile-support [data-support-link]"))
                        self.assert_support_link(page.locator("#participant-finance-entry [data-support-link]"))
                        self.assertTrue(page.locator("#finance-request-open").is_disabled())
                        self.assertTrue(page.locator("#finance-request-submit").is_disabled())
                        self.assertFalse(page.locator("#finance-request-support").is_visible())
                        page.wait_for_function("document.activeElement?.id === 'participant-finance-heading'")
                        self.assert_no_overflow(page, width)
                        page.close()
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
