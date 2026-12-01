"""Phase-2 participant Home contracts against isolated real-browser fixtures.

No live Telegram, CRM, database, or production endpoints are called.  The
category figures must follow the mocked *server response*, not template text.
"""

import threading
import unittest
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright

from tests.test_home_promo_navigation_browser import (
    CATEGORIES, PromoBrowserHandler, promo_fixture,
)


def phase2_fixture(*, empty_hr=False):
    fixture = promo_fixture()
    fixture = fixture.replace(
        "category:'РКО',is_assigned:false,payout_rub:",
        "category:'РКО',is_assigned:false,can_apply:true,payout_rub:",
    )
    # One response with no HR offer must change its tile count to zero.  The
    # same client code and Home HTML are loaded in both scenarios.
    if empty_hr:
        fixture = fixture.replace("category:'HR',is_assigned:false", "category:'Другое',is_assigned:false")
        fixture = fixture.replace("name:'Курьерская вакансия'", "name:'Другое предложение'")
    return fixture.replace(
        "if (endpoint === '/invitations/referral') return Promise.resolve(new Response(",
        "if (false && endpoint === '/invitations/referral') return Promise.resolve(new Response(",
    ).replace(
        "      '/finance/overview': {",
        """      '/invitations/referral': {code:'AB12CD'},
      '/finance/overview': {""",
    )


class HomeBrandPhase2BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), PromoBrowserHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def open_page(self, browser, width, *, empty_hr=False):
        page = browser.new_page(viewport={"width": width, "height": 844}, reduced_motion="reduce")
        page.add_init_script(phase2_fixture(empty_hr=empty_hr))
        page.goto(self.base + "/partners/#tgWebAppData=phase2-fixture&state=active")
        page.locator("#participant-next-action").wait_for(state="visible")
        page.locator("#offers .offer-item").first.wait_for(state="attached")
        return page

    def test_home_phase2_geometry_counts_and_navigation(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430, 768):
                    with self.subTest(width=width):
                        page = self.open_page(browser, width)
                        self.assertEqual(page.locator("#participant-home .participant-home-activity-item").count(), 0)
                        self.assertEqual(page.locator(".participant-category-tile").count(), 4)
                        for category, (label, _) in CATEGORIES.items():
                            tile = page.locator(f'[data-home-category="{category}"]')
                            self.assertTrue(tile.is_visible(), category)
                            self.assertEqual(tile.locator(".participant-category-art").count(), 1,
                                             f"{category} should have a dedicated thematic backdrop")
                            self.assertRegex(tile.locator(f'[data-home-category-count="{category}"]').inner_text(), r"(?<!\d)1(?!\d)",
                                             f"{category} must show one offer from API fixture")
                            self.assertGreaterEqual(tile.evaluate("e => e.getBoundingClientRect().height"), 44)

                        geometry = page.evaluate("""() => {
                          const r=s=>[...document.querySelectorAll(s)].filter(e=>e.getClientRects().length)
                            .map(e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}});
                          const tiles=r('#participant-home .participant-category-tile');
                          const cta=r('#participant-next-action')[0];
                          const courier=r('#participant-courier-promo .participant-courier-cta')[0];
                          return {client:document.documentElement.clientWidth,
                            doc:document.documentElement.scrollWidth,body:document.body.scrollWidth,
                            tiles,cta,courier};
                        }""")
                        self.assertEqual(geometry["client"], width, geometry)
                        self.assertLessEqual(geometry["doc"], width + 1, geometry)
                        self.assertLessEqual(geometry["body"], width + 1, geometry)
                        for rect in [*geometry["tiles"], geometry["cta"], geometry["courier"]]:
                            self.assertGreaterEqual(rect["x"], -1, rect)
                            self.assertLessEqual(rect["x"] + rect["w"], width + 1, rect)
                        for i, first in enumerate(geometry["tiles"]):
                            for second in geometry["tiles"][i + 1:]:
                                overlap_w = min(first["x"] + first["w"], second["x"] + second["w"]) - max(first["x"], second["x"])
                                overlap_h = min(first["y"] + first["h"], second["y"] + second["h"]) - max(first["y"], second["y"])
                                self.assertFalse(overlap_w > 2 and overlap_h > 2,
                                                 f"Category tiles physically overlap: {first} {second}")

                        # The courier button has its own tappable rectangle, not
                        # an overlay encompassing the entire promo/card.
                        self.assertLess(geometry["courier"]["h"], 100)
                        page.locator("#participant-courier-promo .participant-courier-cta").scroll_into_view_if_needed()
                        hit = page.locator("#participant-courier-promo .participant-courier-cta").evaluate("""e => {
                          const r=e.getBoundingClientRect();const top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
                          return top===e || e.contains(top);
                        }""")
                        self.assertTrue(hit, "Courier CTA is covered by the dock or another overlay")
                        self.assertFalse(page.locator("#participant-home-activity").is_visible(),
                                         "The old Home timeline must no longer appear")

                        # Keyboard activation must follow a real offer navigation.
                        cta = page.locator("#participant-next-action")
                        cta.focus()
                        self.assertEqual(page.evaluate("document.activeElement?.id"), "participant-next-action")
                        cta.press("Enter")
                        self.assertTrue(page.locator("#participant-offers-view").is_visible())
                        self.assertFalse(page.locator("#participant-offer-dialog").evaluate("e => e.open"))
                        page.close()
            finally:
                browser.close()

    def test_zero_category_is_based_on_api_response_not_static_copy(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                page = self.open_page(browser, 390, empty_hr=True)
                self.assertEqual(page.locator('[data-home-category-count="hr"]').inner_text(), "Узнать о работе")
                self.assertEqual(page.locator('[data-home-category-count="rko"]').inner_text(), "Доступно 1")
                page.locator('[data-home-category="hr"]').focus()
                page.keyboard.press("Enter")
                self.assertTrue(page.locator("#participant-offers-view").is_visible())
                self.assertTrue(page.locator("#participant-category-active").is_visible())
                self.assertEqual(page.locator("#offers .participant-direction-guide").count(), 1)
                self.assertIn("работе курьером",page.locator("#offers .participant-direction-guide").inner_text())
                self.assertEqual(page.locator("#offers .participant-offer-detail-button").count(), 0)
                self.assertEqual(page.locator("#offers .participant-direction-action").get_attribute("href"),
                                 "https://t.me/AffiliatesAdmin")
                page.locator("#participant-category-clear").click()
                self.assertEqual(page.locator("#offers .offer-item").count(), 4)
                # Public (not personally started) offers have one action:
                # take the offer first, not an immediately enabled stage report.
                page.locator("#offers .offer-item").first.locator(".participant-offer-detail-button").click()
                self.assertEqual(page.locator("#participant-offer-dialog .participant-offer-start").count(), 1)
                self.assertEqual(page.locator("#participant-offer-dialog .participant-offer-report-form").count(), 0)
                page.close()
            finally:
                browser.close()

    def test_referral_15_percent_and_support_payout_remain_distinct(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for width in (320, 390, 430):
                    with self.subTest(width=width):
                        page = self.open_page(browser, width)
                        promo = page.locator("#participant-home [data-focus-referral]")
                        self.assertEqual(promo.count(), 1, "Home 15% referral banner needs a dedicated focus action")
                        self.assertIn("15%", promo.inner_text())
                        promo.focus()
                        promo.press("Enter")
                        self.assertTrue(page.locator("#participant-profile-view").is_visible())
                        self.assertTrue(page.locator("#referral-panel").is_visible())
                        page.wait_for_function("""() => {
                          const panel=document.querySelector('#referral-panel');
                          return panel && panel.contains(document.activeElement);
                        }""")
                        page.locator("#referral-link").wait_for(state="visible")
                        self.assertIn("AB12CD", page.locator("#referral-link").input_value())
                        self.assertEqual(page.locator("#participant-header-support").get_attribute("href"),
                                         "https://t.me/AffiliatesAdmin")
                        # The new payout workflow has one contact CTA in Finance;
                        # the superseded profile support block was removed.
                        self.assertTrue(page.locator("#finance-contact-admin").is_visible())
                        page.locator('#participant-nav [data-view="statistics"]').click()
                        page.locator("#activity-finance-cta").click()
                        self.assertTrue(page.locator("#participant-finance-panel").is_visible())
                        self.assertEqual(page.locator("#finance-request-open").count(),0)
                        self.assertTrue(page.locator("#finance-contact-admin").is_visible())
                        page.wait_for_function("document.activeElement?.id === 'participant-finance-heading'")
                        page.close()
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
