"""P0 browser acceptance for the colleague's HR/MFO voice feedback.

No live Telegram, databases, financial actions or production endpoints.
"""
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

from tests.test_home_brand_phase2_browser import phase2_fixture
from tests.test_home_promo_navigation_browser import PromoBrowserHandler


class P0VoiceCategoriesBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), PromoBrowserHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}/partners/#tgWebAppData=p0-voice&state=active"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=3)

    def open_page(self, browser, width, fixture=None):
        page = browser.new_page(viewport={"width": width, "height": 844}, reduced_motion="reduce")
        page.add_init_script(fixture or phase2_fixture(empty_hr=True))
        page.goto(self.url)
        page.wait_for_function("""() => [...document.querySelectorAll('[data-home-category-count]')]
          .every(e=>e.textContent && !e.textContent.includes('Загружаем'))""")
        return page

    @staticmethod
    def geometry(page):
        return page.evaluate("""() => {
          const r=e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height};};
          const e=s=>document.querySelector(s);
          return {
            viewport:document.documentElement.clientWidth,
            content:document.documentElement.scrollWidth,
            body:document.body.scrollWidth,
            nav:r(e('#participant-nav')),
            referral:r(e('#participant-home-referral')),
            courier:r(e('#participant-courier-promo')),
            title:r(e('#participant-courier-title')),
            text:r(e('#participant-courier-promo .participant-courier-content p')),
            button:r(e('#participant-courier-promo .participant-courier-cta'))
          };
        }""")

    @staticmethod
    def overlap(first, second):
        return (min(first["x"] + first["w"], second["x"] + second["w"]) - max(first["x"], second["x"]) > 1
                and min(first["y"] + first["h"], second["y"] + second["h"]) - max(first["y"], second["y"]) > 1)

    def test_hr_zero_is_actionable_without_fake_paid_offer(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430):
                    with self.subTest(width=width):
                        page = self.open_page(browser, width)
                        counts = page.locator("[data-home-category-count]").all_inner_texts()
                        self.assertNotIn("Нет предложений", " ".join(counts))
                        self.assertEqual(counts, ["Доступно 1", "Доступно 1", "Узнать о работе", "Доступно 1"])
                        self.assertEqual(page.locator("#kpi-total").inner_text(), "4")
                        if width == 390:
                            page.screenshot(path=str(Path(__file__).parent / "_p0_home_390.png"),full_page=True)
                        page.locator('[data-home-category="hr"]').click()
                        self.assertTrue(page.locator("#participant-offers-view").is_visible())
                        self.assertIn("Направление HR",page.locator("#offers-heading").inner_text())
                        self.assertFalse(page.locator("#offer-controls").is_visible())
                        self.assertEqual(page.locator("#offers .participant-direction-guide").count(), 1)
                        self.assertEqual(page.locator("#offers .participant-offer-detail-button").count(), 0)
                        guide = page.locator("#offers .participant-direction-guide")
                        self.assertIn("работе курьером",guide.inner_text())
                        self.assertIn("в вашем городе",guide.inner_text())
                        self.assertEqual(guide.locator(".participant-offer-payment").count(), 0)
                        self.assertEqual(guide.locator(".participant-offer-start").count(), 0)
                        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth-innerWidth"), 1)
                        if width == 390:
                            page.screenshot(path=str(Path(__file__).parent / "_p0_hr_390.png"),full_page=True)
                        page.close()
            finally:
                browser.close()

    def test_mfo_keeps_real_offer_and_adds_admin_guidance(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                page = self.open_page(browser, 390)
                page.locator('[data-home-category="mfo"]').click()
                self.assertIn("Направление МФО",page.locator("#offers-heading").inner_text())
                self.assertFalse(page.locator("#offer-controls").is_visible())
                self.assertEqual(page.locator("#offers .participant-direction-guide").count(), 1)
                self.assertEqual(page.locator("#offers .participant-offer-detail-button").count(), 1)
                guide = page.locator("#offers .participant-direction-guide")
                self.assertIn("актуальные ставки",guide.inner_text())
                self.assertIn("согласования",guide.inner_text())
                self.assertIn("Микрозайм",page.locator("#offers .offer-editorial-dark").inner_text())
                page.screenshot(path=str(Path(__file__).parent / "_p0_mfo_390.png"),full_page=True)
                page.locator("#participant-category-clear").click()
                self.assertIn("Все офферы",page.locator("#offers-heading").inner_text())
                self.assertTrue(page.locator("#offer-controls").is_visible())
                self.assertEqual(page.locator("#offers .participant-direction-guide").count(), 0)
                self.assertEqual(page.locator("#offers .offer-editorial-dark").count(), 4)
                page.close()
            finally:
                browser.close()

    def test_mfo_zero_and_completely_empty_catalog_are_not_dead_ends(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                no_mfo = phase2_fixture(empty_hr=True).replace(
                    "category:'МФО',is_assigned:false", "category:'Другое',is_assigned:false"
                ).replace("name:'Микрозайм для клиентов'", "name:'Другое банковское предложение'")
                page = self.open_page(browser, 390, no_mfo)
                self.assertEqual(page.locator('[data-home-category-count="mfo"]').inner_text(),"Уточнить ставки")
                page.locator('[data-home-category="mfo"]').click()
                self.assertEqual(page.locator("#offers .participant-direction-guide").count(),1)
                self.assertEqual(page.locator("#offers .offer-editorial-dark").count(),0)
                self.assertIn("администратору",page.locator("#offers .participant-direction-guide").inner_text())
                page.close()

                empty = browser.new_page(viewport={"width":320,"height":700},reduced_motion="reduce")
                empty.add_init_script(phase2_fixture())
                empty.goto(self.url+"&overview=empty")
                empty.wait_for_function("document.querySelector('[data-home-category-count=hr]')?.textContent === 'Узнать о работе'")
                self.assertEqual(empty.locator('[data-home-category-count="cards"]').inner_text(),"Уточнить наличие")
                self.assertEqual(empty.locator('[data-home-category-count="rko"]').inner_text(),"Уточнить наличие")
                self.assertNotIn("Нет предложений"," ".join(empty.locator("[data-home-category-count]").all_inner_texts()))
                empty.locator('[data-home-category="hr"]').click()
                self.assertEqual(empty.locator("#offers .participant-direction-guide").count(),1)
                self.assertEqual(empty.locator("#offers .offer-editorial-dark").count(),0)
                for category in ("rko","cards"):
                    empty.locator('#participant-nav [data-view="home"]').click()
                    empty.locator(f'[data-home-category="{category}"]').click()
                    self.assertEqual(empty.locator("#offers .participant-direction-guide").count(),1)
                    self.assertEqual(empty.locator("#offers .offer-editorial-dark").count(),0)
                    self.assertIn("Уточнить наличие офферов",empty.locator("#offers .participant-direction-action").inner_text())
                    self.assertEqual(empty.locator("#offers .participant-offer-payment").count(),0)
                self.assertLessEqual(empty.evaluate("document.documentElement.scrollWidth-innerWidth"),1)
                empty.close()
            finally:
                browser.close()

    def test_support_deep_links_have_context_and_do_not_auto_send(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                page = self.open_page(browser, 390)
                page.evaluate("""() => {
                  window.__opened = [];
                  window.open=(...args)=>{window.__opened.push(args)};
                  if(window.Telegram?.WebApp)window.Telegram.WebApp.openTelegramLink=(url)=>{
                    window.__opened.push([url]);
                  };
                }""")
                page.locator('[data-home-category="hr"]').click()
                page.locator("#offers .participant-direction-action").click()
                opened = page.evaluate("window.__opened")
                self.assertEqual(len(opened), 1)
                url = urlparse(opened[0][0])
                self.assertEqual((url.hostname, url.path), ("t.me", "/AffiliatesAdmin"))
                self.assertIn("работе курьером",parse_qs(url.query)["text"][0])
                page.locator('#participant-nav [data-view="home"]').click()
                page.locator('[data-home-category="mfo"]').click()
                page.locator("#offers .participant-direction-action").click()
                opened = page.evaluate("window.__opened")
                self.assertEqual(len(opened), 2)
                self.assertIn("ставки",parse_qs(urlparse(opened[1][0]).query)["text"][0])
                page.locator('#participant-nav [data-view="home"]').click()
                page.locator("#participant-courier-promo .participant-courier-cta").click()
                opened = page.evaluate("window.__opened")
                self.assertEqual(len(opened), 3)
                self.assertIn("работе курьером",parse_qs(urlparse(opened[2][0]).query)["text"][0])
                page.close()
            finally:
                browser.close()

    def test_draft_copy_and_referral_copy_gracefully_handle_denied_clipboard(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                page = self.open_page(browser, 320)
                page.evaluate("""() => {
                  window.__copied=[];
                  Object.defineProperty(navigator,'clipboard',{
                    configurable:true,
                    value:{writeText:async text=>{window.__copied.push(text)}}
                  });
                }""")
                page.locator('[data-home-category="hr"]').click()
                page.locator("#offers .participant-direction-draft summary").click()
                page.locator("#offers .participant-direction-copy").click()
                page.wait_for_function("window.__copied.length === 1")
                self.assertIn("работе курьером",page.evaluate("window.__copied[0]"))
                self.assertIn("скопирован",page.locator(".participant-direction-copy-feedback").inner_text())
                page.evaluate("""() => Object.defineProperty(navigator,'clipboard',{
                  configurable:true,
                  value:{writeText:async()=>{throw new Error('permission denied')}}
                })""")
                page.locator("#offers .participant-direction-copy").click()
                page.wait_for_function("document.querySelector('.participant-direction-copy-feedback').textContent.includes('выделен')")
                self.assertIn("работе курьером",page.evaluate("window.getSelection().toString()"))
                page.screenshot(path=str(Path(__file__).parent / "_p0_hr_copy_320.png"),full_page=True)
                page.locator('#participant-nav [data-view="home"]').click()
                page.locator("#participant-home-referral").click()
                page.locator("#referral-link").wait_for(state="visible")
                page.locator("#copy-referral").click()
                self.assertIn("выделена",page.locator("#referral-message").inner_text())
                selection=page.locator("#referral-link").evaluate("""e => ({
                  from:e.selectionStart,to:e.selectionEnd,length:e.value.length
                })""")
                self.assertEqual(selection["from"],0)
                self.assertEqual(selection["to"],selection["length"])
                page.close()
            finally:
                browser.close()

    def test_courier_referral_and_dock_are_tappable_without_overflow(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430):
                    with self.subTest(width=width):
                        page = self.open_page(browser, width)
                        rect = self.geometry(page)
                        self.assertEqual(rect["viewport"],width,rect)
                        self.assertLessEqual(rect["content"],width+1,rect)
                        self.assertLessEqual(rect["body"],width+1,rect)
                        self.assertFalse(self.overlap(rect["title"],rect["button"]),rect)
                        self.assertFalse(self.overlap(rect["text"],rect["button"]),rect)
                        referral = page.locator("#participant-home-referral")
                        referral.scroll_into_view_if_needed()
                        referral.click()
                        self.assertTrue(page.locator("#referral-panel").is_visible())
                        self.assertIn("AB12CD",page.locator("#referral-link").input_value())
                        page.locator('#participant-nav [data-view="home"]').click()
                        courier = page.locator("#participant-courier-promo .participant-courier-cta")
                        courier.scroll_into_view_if_needed()
                        hit = courier.evaluate("""e => {
                          const b=e.getBoundingClientRect();const top=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
                          return top===e || e.contains(top);
                        }""")
                        self.assertTrue(hit,"Courier CTA covered by navigation")
                        page.close()
            finally:
                browser.close()

    def test_short_mobile_viewports_and_telegram_bottom_inset(self):
        """Fixed dock must not make the real offer/HR CTA unreachable on short screens."""
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width,height in ((320,568),(375,667),(390,664),(430,932)):
                    with self.subTest(width=width,height=height):
                        page=browser.new_page(viewport={"width":width,"height":height},
                                              is_mobile=True,has_touch=True,
                                              device_scale_factor=3,reduced_motion="reduce")
                        page.add_init_script(phase2_fixture(empty_hr=True))
                        page.goto(self.url)
                        page.wait_for_function("document.querySelector('[data-home-category-count=hr]')?.textContent === 'Узнать о работе'")
                        page.add_style_tag(content="html{--tg-safe-bottom:24px;--tg-content-bottom:24px}")
                        page.locator('[data-home-category="hr"]').click()
                        link=page.locator("#offers .participant-direction-action")
                        link.scroll_into_view_if_needed()
                        rect=link.evaluate("""el => {
                          const b=el.getBoundingClientRect();const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
                          const dock=document.querySelector('#participant-nav').getBoundingClientRect();
                          return {tap:hit===el||el.contains(hit),x:b.x,right:b.right,
                            bottom:b.bottom,dockTop:dock.top,screenWidth:innerWidth,
                            overflow:document.documentElement.scrollWidth-innerWidth};
                        }""")
                        self.assertTrue(rect["tap"],rect)
                        self.assertLessEqual(rect["overflow"],1,rect)
                        self.assertGreaterEqual(rect["x"],0,rect)
                        self.assertLessEqual(rect["right"],width+1,rect)
                        page.close()
            finally:
                browser.close()

    def test_direction_typography_matches_amber_brand(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width in (320,390,430):
                    with self.subTest(width=width):
                        page=self.open_page(browser,width)
                        home_title=page.locator("#participant-next-title").evaluate("e=>getComputedStyle(e).fontFamily")
                        tile_title=page.locator("[data-home-category=hr] .participant-category-title").evaluate("e=>getComputedStyle(e).fontFamily")
                        page.locator('[data-home-category="hr"]').click()
                        style=page.evaluate("""() => {
                          const get=s=>getComputedStyle(document.querySelector(s));
                          return {
                            title:get('#offers .participant-direction-guide h2').fontFamily,
                            paragraph:get('#offers .participant-direction-guide p').fontFamily,
                            button:get('#offers .participant-direction-action').fontFamily,
                            eyebrow:get('#offers .participant-direction-eyebrow').fontFamily,
                            minTap:parseFloat(get('#offers .participant-direction-action').minHeight),
                            left:get('#offers .participant-direction-guide').paddingLeft,
                            right:get('#offers .participant-direction-guide').paddingRight,
                          };
                        }""")
                        self.assertIn("Unbounded",home_title)
                        self.assertEqual(style["title"],tile_title)
                        self.assertIn("Plus Jakarta Sans",style["paragraph"])
                        self.assertEqual(style["paragraph"],style["button"])
                        self.assertEqual(style["paragraph"],style["eyebrow"])
                        self.assertGreaterEqual(style["minTap"],44)
                        self.assertEqual(style["left"],style["right"])
                        page.close()
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
