"""Mobile regressions for the public offer catalogue and contact gate."""

import threading
import unittest
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright

from tests.test_admin_participant_browser import BrowserHandler
from tests.test_participant_redesign_browser import FIXTURE


# Four published offers: two available to start, one in progress, one submitted.
# Unassigned offers must be visible without inflating personal progress counters.
PUBLIC_FIXTURE = (
    FIXTURE
    .replace("stage:'assigned',\n           target_action:",
             "stage:'assigned',is_assigned:false,can_apply:true,\n           target_action:")
    .replace("stage:'completed',target_action:",
             "stage:'assigned',is_assigned:false,can_apply:true,target_action:")
)


class PublicCatalogMobileRegression(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), BrowserHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}/partners/#tgWebAppData=fixture"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def test_public_catalog_and_personal_progress_are_distinct(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430):
                    with self.subTest(width=width):
                        page = browser.new_page(viewport={"width": width, "height": 844})
                        page.add_init_script(PUBLIC_FIXTURE)
                        page.goto(self.url)
                        page.locator("#participant-nav").wait_for(state="visible")
                        page.wait_for_function("document.querySelector('#kpi-total').textContent.trim()==='4'")
                        self.assertFalse(page.locator("#stats-section").is_visible())
                        self.assertIn("Выбери свой оффер",page.locator("#participant-next-title").inner_text())
                        self.assertFalse(page.locator("#participant-home-activity").is_visible())
                        self.assertEqual(page.locator(".participant-category-tile").count(),4)
                        self.assertEqual(page.locator(".participant-category-tile .participant-category-art svg").count(),4)
                        self.assertEqual(page.locator("[data-home-category-count]").count(),4)
                        self.assertTrue(page.locator("#participant-home-referral").is_visible())
                        self.assertTrue(page.locator("#participant-courier-promo").is_visible())
                        self.assertEqual(page.locator(".participant-courier-cta").get_attribute("href"),
                                         "https://t.me/AffiliatesAdmin")
                        self.assertEqual(page.locator("#participant-kpis .metric span").first.inner_text(), "ДОСТУПНО")
                        self.assertEqual(page.locator("#kpi-in-progress").inner_text(), "1")
                        self.assertEqual(page.locator("#kpi-submitted").inner_text(), "1")
                        self.assertEqual(page.locator("#kpi-completed").inner_text(), "0")
                        page.locator('#participant-nav [data-view="offers"]').click()
                        cards = page.locator("#offers .offer-item")
                        self.assertEqual(cards.count(), 4)
                        self.assertEqual(cards.locator('.participant-offer-status', has_text='Доступен').count(), 2)
                        self.assertEqual(cards.locator('.participant-offer-status', has_text='Не начато').count(), 0)
                        cards.first.locator(".participant-offer-detail-button").click()
                        detail = page.locator("#participant-offer-dialog")
                        self.assertIn("Доступен", detail.inner_text())
                        self.assertIn("СРОК ПРОВЕРКИ", detail.inner_text())
                        self.assertIn("Вознаграждение начисляется только после проверки условий",
                                      detail.locator(".participant-offer-warning").inner_text())
                        self.assertEqual(detail.locator(".participant-offer-workflow summary").inner_text(),
                                         "Как выполнить предложение")
                        self.assertNotIn("Порядок выполнения",detail.inner_text())
                        self.assertEqual(detail.locator(".participant-offer-start").count(),1)
                        self.assertTrue(page.locator(".participant-offer-start").is_visible())
                        self.assertLessEqual(
                            page.evaluate("document.documentElement.scrollWidth-document.documentElement.clientWidth"), 1
                        )
                        page.close()
            finally:
                browser.close()

    def test_contact_gate_clears_previous_account_navigation(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                page = browser.new_page(viewport={"width": 390, "height": 844})
                page.add_init_script(PUBLIC_FIXTURE)
                page.goto(self.url)
                page.locator("#participant-nav").wait_for(state="visible")
                page.locator('#participant-nav [data-view="profile"]').click()
                page.evaluate("""() => {
                    const original = window.fetch;
                    window.fetch = (url, options) => String(url).endsWith('/partners/api/session')
                      ? Promise.resolve(new Response(JSON.stringify({
                          user:{id:881031,role:'lead',status:'active'},
                          role:'lead',status:'active',source:'telegram',contact_required:true
                        }),{status:200,headers:{'Content-Type':'application/json'}}))
                      : original(url, options);
                    // A stale session is re-checked after contact authorization changes.
                    document.getElementById('refresh').click();
                }""")
                page.locator("#connect").wait_for(state="visible")
                self.assertFalse(page.locator("#participant-nav").is_visible())
                self.assertFalse(page.locator("#account").is_visible())
                self.assertFalse(page.locator("#pending-panel").is_visible())
                self.assertFalse(page.locator("#rejected-panel").is_visible())
                self.assertIn("«Кабинет»", page.locator("#connect-description").inner_text())
                page.close()
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
