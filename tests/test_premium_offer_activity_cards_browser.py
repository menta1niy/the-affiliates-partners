"""Visual and interaction QA for real Amber Edition offer/activity cards.

Uses local synthetic HTTP fixtures only; does not touch production users or money.
"""

import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

from tests.test_admin_participant_browser import BrowserHandler
from tests.test_participant_redesign_browser import FIXTURE


CARDS_FIXTURE = (FIXTURE
    .replace("name:'Вторая карта',category:'Карты'", "name:'ВТБ',category:'РКО'")
    .replace("name:'Третье предложение',category:'Банк'", "name:'МФО — проверка',category:'МФО'")
    .replace("stage:'assigned',", "stage:'assigned',is_assigned:true,status_updated_at:1796120000,")
    .replace("stage:'in_progress',", "stage:'in_progress',is_assigned:true,status_updated_at:1796120100,")
    .replace("stage:'submitted',", "stage:'submitted',is_assigned:true,status_updated_at:1796120200,")
    .replace("stage:'completed',", "stage:'completed',is_assigned:true,status_updated_at:1796120300,"))


class PremiumCardsBrowserTests(unittest.TestCase):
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

    def test_mobile_offer_and_activity_cards_have_no_overlap_and_real_actions(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width, height in ((320, 568), (375, 667), (390, 844),
                                      (430, 932), (768, 920)):
                    with self.subTest(width=width, height=height):
                        page = browser.new_page(viewport={"width": width, "height": height},
                                                reduced_motion="reduce")
                        errors = []
                        page.on("pageerror", lambda e: errors.append(str(e)))
                        page.add_init_script(CARDS_FIXTURE)
                        page.goto(self.base + "/partners/#tgWebAppData=premium-card-test")
                        page.wait_for_function("document.querySelector('#kpi-total')?.textContent === '4'")
                        if width in (390, 430):
                            page.evaluate("""() => {
                              const html=document.documentElement;
                              html.classList.add('tg-webapp','tg-fullscreen');
                              html.style.setProperty('--tg-overlay-clearance','116px');
                              html.style.setProperty('--tg-safe-bottom','14px');
                              html.style.setProperty('--tg-content-bottom','14px');
                            }""")
                        page.locator('#participant-nav [data-view="offers"]').click()
                        offers = page.locator('#offers .offer-item.offer-editorial-dark')
                        self.assertEqual(offers.count(), 4)
                        self.assertEqual(offers.locator('.participant-card-art svg').count(), 4)
                        self.assertEqual(set(offers.evaluate_all(
                            "nodes => nodes.map(n => n.dataset.visualCategory)")),
                            {'cards', 'rko', 'mfo'})
                        uniqueness = offers.evaluate_all("""nodes => {
                          const ids=nodes.flatMap(n=>[...n.querySelectorAll('.participant-card-art svg [id]')]
                            .map(el=>el.id));
                          return ids.length===new Set(ids).size;
                        }""")
                        self.assertTrue(uniqueness, 'Gradient IDs must be unique for every inline SVG')
                        for item in offers.all():
                            metrics = item.evaluate("""node => {
                              const box=node.getBoundingClientRect();
                              const action=node.querySelector('.participant-offer-detail-button').getBoundingClientRect();
                              const rate=node.querySelector('.participant-offer-payment').getBoundingClientRect();
                              const art=node.querySelector('.participant-card-art');
                              const headline=node.querySelector('.participant-offer-heading').getBoundingClientRect();
                              const artRect=art.getBoundingClientRect();
                              const style=getComputedStyle(node);
                              return {box:box.toJSON(),button:action.toJSON(),rate:rate.toJSON(),
                                border:style.borderTopColor,background:style.backgroundImage,
                                artPosition:getComputedStyle(art).position,
                                headlineRight:headline.right,artLeft:artRect.left,
                                contentOverflow:node.scrollWidth-node.clientWidth};
                            }""")
                            self.assertIn('radial-gradient', metrics['background'], metrics)
                            self.assertEqual(metrics['artPosition'], 'absolute', metrics)
                            self.assertGreaterEqual(metrics['button']['top'], metrics['rate']['bottom']+8, metrics)
                            self.assertGreaterEqual(metrics['button']['left'], metrics['box']['left']+8, metrics)
                            self.assertLessEqual(metrics['button']['right'], metrics['box']['right']-8, metrics)
                            self.assertLessEqual(metrics['button']['bottom'], metrics['box']['bottom']-8, metrics)
                            self.assertLessEqual(metrics['contentOverflow'], 1, metrics)
                            if width <= 430:
                                self.assertLessEqual(metrics['headlineRight'],metrics['artLeft']+1,metrics)
                        if width in (320, 390):
                            page.locator('#offers-section').screenshot(path=str(
                                Path(__file__).parent / f'_premium_offers_{width}.png'))
                        page.locator('#participant-nav [data-view="statistics"]').click()
                        activity = page.locator('#participant-activity-timeline .participant-activity-card')
                        activity.first.wait_for(state='visible')
                        self.assertGreaterEqual(activity.count(), 3)
                        for card in activity.all():
                            metrics = card.evaluate("""node => {
                              const box=node.getBoundingClientRect();
                              const date=node.querySelector('time').getBoundingClientRect();
                              const button=node.querySelector('.participant-activity-open');
                              const target=button?.getBoundingClientRect();
                              const text=node.querySelector('.participant-activity-card-content');
                              return {box:box.toJSON(),date:date.toJSON(),
                                button:target?.toJSON(),buttonCount:node.querySelectorAll('.participant-activity-open').length,
                                content:!!text,overflow:node.scrollWidth-node.clientWidth,
                                background:getComputedStyle(node).backgroundImage};
                            }""")
                            self.assertTrue(metrics['content'], metrics)
                            self.assertIn('radial-gradient', metrics['background'], metrics)
                            self.assertLessEqual(metrics['overflow'], 1, metrics)
                            if metrics['button']:
                                self.assertEqual(metrics['buttonCount'], 1, metrics)
                                self.assertGreaterEqual(metrics['button']['top'], metrics['date']['bottom']+8, metrics)
                                self.assertGreaterEqual(metrics['button']['left'], metrics['box']['left']+8, metrics)
                                self.assertLessEqual(metrics['button']['right'], metrics['box']['right']-8, metrics)
                                self.assertLessEqual(metrics['button']['bottom'], metrics['box']['bottom']-8, metrics)
                        self.assertLessEqual(page.evaluate(
                            'document.documentElement.scrollWidth-document.documentElement.clientWidth'),1)
                        if width <= 430:
                            page.evaluate('window.scrollTo(0,document.documentElement.scrollHeight)')
                            dock = page.evaluate("""() => {
                              const nav=document.querySelector('#participant-nav').getBoundingClientRect();
                              const last=document.querySelector('#participant-activity-timeline .participant-activity-card:last-child .participant-activity-open').getBoundingClientRect();
                              return {lastBottom:last.bottom,dockTop:nav.top,bodyBottom:document.documentElement.scrollHeight};
                            }""")
                            self.assertLessEqual(dock['lastBottom'],dock['dockTop']-8,dock)
                        if width in (320, 390):
                            activity.first.screenshot(path=str(
                                Path(__file__).parent / f'_premium_activity_card_{width}.png'))
                            if width == 390:
                                page.locator('#participant-statistics-view').screenshot(path=str(
                                    Path(__file__).parent / '_premium_activity_390.png'))
                        # The CTA still navigates to the actual offer dialog,
                        # never changes its stage or payment by itself.
                        activity.first.locator('.participant-activity-open').click()
                        dialog = page.locator('#participant-offer-dialog')
                        dialog.wait_for(state='visible')
                        self.assertTrue(page.locator('#participant-offers-view').is_visible())
                        self.assertIn('ставка за действие', dialog.inner_text().lower())
                        dialog.locator('#participant-offer-close').click()
                        self.assertFalse(errors, errors)
                        page.close()
            finally:
                browser.close()


if __name__ == '__main__':
    unittest.main()
