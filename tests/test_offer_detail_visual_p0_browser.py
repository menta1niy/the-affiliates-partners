"""Visual P0: matching offer detail glyphs and inset milestone hint.

Synthetic API responses only; no production users, offers or payments.
"""
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

from tests.test_admin_participant_browser import BrowserHandler
from tests.test_participant_redesign_browser import FIXTURE


DETAILED_FIXTURE = FIXTURE.replace(
    "target_action:'Активировать карту'",
    "target_action:'Любая покупка на 1 ₽+, физической картой',"
    "lead_stages:['application_sent','meeting_scheduled','product_received']",
)


class OfferDetailVisualP0(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), BrowserHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}/partners/#tgWebAppData=p0-detail"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=3)

    def test_modal_header_is_aligned_with_close_control(self):
        """The section kicker and X must occupy one compact, centred row."""
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430, 768, 1280):
                    with self.subTest(width=width):
                        page = browser.new_page(viewport={"width":width,"height":844},
                                                reduced_motion="reduce")
                        errors = []
                        page.on("pageerror", lambda e: errors.append(str(e)))
                        page.add_init_script(FIXTURE)
                        page.goto(self.url)
                        page.wait_for_function("document.querySelector('#kpi-total')?.textContent === '4'")
                        page.locator('#participant-nav [data-view="offers"]').click()
                        page.locator('#offers .offer-item .participant-offer-detail-button').first.click()
                        dialog = page.locator('#participant-offer-dialog')
                        dialog.wait_for(state='visible')
                        geometry = page.evaluate("""() => {
                          const d=document.querySelector('#participant-offer-dialog');
                          const head=d.querySelector('.participant-offer-dialog-head');
                          const label=head.querySelector('.section-kicker');
                          const close=d.querySelector('#participant-offer-close');
                          const category=d.querySelector('.participant-offer-category');
                          const name=d.querySelector('#participant-offer-dialog-title');
                          const box=el=>{const r=el.getBoundingClientRect();return {
                            left:r.left,right:r.right,top:r.top,bottom:r.bottom,
                            centerY:(r.top+r.bottom)/2,height:r.height
                          }};
                          const range=document.createRange();range.selectNodeContents(label);
                          return {head:box(head),label:box(label),close:box(close),
                            category:box(category),name:box(name),
                            rows:[...range.getClientRects()].length,
                            display:getComputedStyle(head).display,
                            labelText:label.textContent.trim(),
                            pageOverflow:document.documentElement.scrollWidth-innerWidth,
                            dialogOverflow:d.scrollWidth-d.clientWidth
                          };
                        }""")
                        self.assertEqual(geometry['display'],'grid',geometry)
                        self.assertEqual(geometry['labelText'],'ПОДРОБНОСТИ ПРЕДЛОЖЕНИЯ')
                        self.assertEqual(geometry['rows'],1,geometry)
                        self.assertLessEqual(abs(geometry['label']['centerY']-geometry['close']['centerY']),2,geometry)
                        self.assertLessEqual(abs(geometry['label']['left']-geometry['category']['left']),1,geometry)
                        self.assertLessEqual(geometry['label']['right']+8,geometry['close']['left'],geometry)
                        self.assertLessEqual(geometry['close']['right'],geometry['head']['right']+1,geometry)
                        self.assertGreaterEqual(geometry['close']['height'],44,geometry)
                        self.assertGreaterEqual(geometry['category']['top']-geometry['head']['bottom'],0,geometry)
                        self.assertLessEqual(geometry['category']['top']-geometry['head']['bottom'],35,geometry)
                        self.assertLessEqual(geometry['pageOverflow'],1,geometry)
                        self.assertLessEqual(geometry['dialogOverflow'],1,geometry)
                        if width in (320,390):
                            page.screenshot(path=str(Path(__file__).parent /
                                f'_p0_offer_header_{width}.png'))
                        dialog.locator('#participant-offer-close').click()
                        self.assertFalse(dialog.is_visible())
                        self.assertFalse(errors,errors)
                        page.close()
            finally:
                browser.close()

    def test_mobile_offer_details_stage_hint_and_category_art(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430):
                    with self.subTest(width=width):
                        page = browser.new_page(viewport={"width": width, "height": 844},
                                                reduced_motion="reduce")
                        errors = []
                        page.on("pageerror", lambda e: errors.append(str(e)))
                        page.add_init_script(DETAILED_FIXTURE)
                        page.goto(self.url)
                        page.wait_for_function("document.querySelector('#kpi-total')?.textContent === '4'")
                        art = page.locator("[data-home-category=rko] .participant-category-art")
                        self.assertEqual(art.locator("svg").count(), 1)
                        art_css = art.evaluate("""el => ({
                          opacity:getComputedStyle(el).opacity,
                          glow:getComputedStyle(el,'::before').backgroundImage,
                          sharp:getComputedStyle(el.querySelector('svg')).filter
                        })""")
                        self.assertEqual(art_css["opacity"], "1")
                        self.assertIn("radial-gradient", art_css["glow"])
                        self.assertIn("drop-shadow", art_css["sharp"])
                        if width == 390:
                            page.locator(".participant-category-grid").screenshot(
                                path=str(Path(__file__).parent / "_p0_category_glow_390.png")
                            )
                        page.locator('#participant-nav [data-view="offers"]').click()
                        page.locator("#offers .offer-item .participant-offer-detail-button").first.click()
                        dialog = page.locator("#participant-offer-dialog")
                        dialog.wait_for(state="visible")
                        stages = dialog.locator(".participant-offer-stages-details")
                        stages.locator("summary").click()
                        self.assertEqual(stages.locator("li").count(), 3)
                        self.assertEqual(dialog.locator(".participant-offer-target strong").inner_text(),
                                         "Любая покупка на 1 ₽+, физической картой")

                        measures = page.evaluate("""() => {
                          const d=document.querySelector('#participant-offer-dialog');
                          const outer=document.querySelector('#participant-offer-dialog .participant-offer-stages-details');
                          const hint=outer.querySelector('.participant-offer-stage-hint');
                          const summary=outer.querySelector('summary');
                          const strong=[...d.querySelectorAll('.participant-offer-details strong')];
                          const action=d.querySelector('.participant-offer-target strong');
                          const range=document.createRange();range.selectNodeContents(hint);
                          const lines=[...range.getClientRects()];
                          const b=outer.getBoundingClientRect();
                          const p=getComputedStyle(hint), s=getComputedStyle(summary);
                          const cards=[...d.querySelectorAll('.participant-offer-details .participant-offer-detail')];
                          return {
                            fonts:strong.map(el=>getComputedStyle(el).fontFamily),
                            weights:strong.map(el=>getComputedStyle(el).fontWeight),
                            variants:strong.map(el=>getComputedStyle(el).fontVariantNumeric),
                            actionOverflow:action.scrollWidth-action.clientWidth,
                            cardOverflow:cards.map(el=>el.scrollWidth-el.clientWidth),
                            hintInsetLeft:parseFloat(p.paddingLeft),
                            hintInsetRight:parseFloat(p.paddingRight),
                            summaryInsetLeft:parseFloat(s.paddingLeft),
                            textLeft:Math.min(...lines.map(r=>r.left))-b.left,
                            textRight:b.right-Math.max(...lines.map(r=>r.right)),
                            textBottom:b.bottom-Math.max(...lines.map(r=>r.bottom)),
                            dialogOverflow:d.scrollWidth-d.clientWidth,
                            pageOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth
                          };
                        }""")
                        self.assertTrue(all("Unbounded" in f for f in measures["fonts"]), measures)
                        self.assertEqual(len(set(measures["fonts"])), 1, measures)
                        self.assertEqual(measures["weights"], ["650", "650", "650"], measures)
                        self.assertTrue(all("proportional-nums" in v for v in measures["variants"]), measures)
                        self.assertGreaterEqual(measures["hintInsetLeft"], 15, measures)
                        self.assertEqual(measures["hintInsetLeft"], measures["hintInsetRight"], measures)
                        self.assertLessEqual(abs(measures["summaryInsetLeft"]-measures["hintInsetLeft"]), 2, measures)
                        self.assertGreaterEqual(measures["textLeft"], 14, measures)
                        self.assertGreaterEqual(measures["textRight"], 12, measures)
                        self.assertGreaterEqual(measures["textBottom"], 15, measures)
                        self.assertLessEqual(measures["actionOverflow"], 1, measures)
                        self.assertTrue(all(v<=1 for v in measures["cardOverflow"]), measures)
                        self.assertLessEqual(measures["dialogOverflow"], 1, measures)
                        self.assertLessEqual(measures["pageOverflow"], 1, measures)
                        if width in (320, 390):
                            dialog.screenshot(path=str(
                                Path(__file__).parent / f"_p0_offer_detail_{width}.png"
                            ))
                            dialog.locator("#participant-offer-dialog-content").evaluate(
                                "node=>node.scrollTop=node.scrollHeight"
                            )
                            scroll=page.evaluate("""() => {
                              const d=document.getElementById('participant-offer-dialog');
                              const body=d.querySelector('#participant-offer-dialog-content');
                              const h=d.querySelector('.participant-offer-stage-hint');
                              const box=body.getBoundingClientRect();const line=h.getBoundingClientRect();
                              return {scrollTop:body.scrollTop, top:line.top, bottom:line.bottom,
                                visibleTop:box.top,visibleBottom:box.bottom};
                            }""")
                            self.assertGreater(scroll["scrollTop"],20,scroll)
                            self.assertGreaterEqual(scroll["top"],scroll["visibleTop"]-1,scroll)
                            self.assertLessEqual(scroll["bottom"],scroll["visibleBottom"]+1,scroll)
                            page.screenshot(path=str(
                                Path(__file__).parent / f"_p0_offer_stages_{width}.png"
                            ))
                        self.assertFalse(errors, errors)
                        page.close()
            finally:
                browser.close()


if __name__ == "__main__":
    unittest.main()
