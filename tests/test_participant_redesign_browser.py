"""Stage 4: participant visual layout with synthetic frontend-only API payloads."""

import threading
import unittest
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright

from tests.test_admin_participant_browser import BrowserHandler


FIXTURE = r"""(() => {
  const params = new URLSearchParams(location.hash.slice(1));
  const state = params.get('state') || 'active';
  const overviewMode = params.get('overview') || 'normal';
  let overviewAttempts = 0;
  const initial = window.fetch.bind(window);
  window.fetch = (url, options) => {
    const endpoint = String(url).replace('/partners/api', '');
    if(endpoint === '/mvp/overview') {
      overviewAttempts++;
      if(overviewMode === 'error-once' && overviewAttempts === 1) {
        return Promise.resolve(new Response(JSON.stringify({error:'Temporary error'}),{
          status:503,headers:{'Content-Type':'application/json'}
        }));
      }
      if(overviewMode === 'empty') {
        return Promise.resolve(new Response(JSON.stringify({statistics:{total:0},offers:[]}),{
          status:200,headers:{'Content-Type':'application/json'}
        }));
      }
    }
    const user = {
      id: 881031, internal_id: 123, first_name: 'Александр',
      username: 'long_telegram_username_for_testing', role: 'lead', status: state
    };
    const data = {
      '/session': {
        source:'telegram',user,role:'lead',status:state,
        registered:state !== 'unregistered',open_registration:true
      },
      '/mvp/overview': {
        statistics:{total:4,in_progress:2,completed:1},
        offers:[
          {id:'manual_a',name:'Альфа Банк — очень длинное название банковского предложения',
           category:'Дебетовая карта',payout_rub:900,hold_days:10,stage:'assigned',
           target_action:'Активировать карту',instructions:'Шаг 1. Откройте предложение\nШаг 2. Пройдите условия',
           note:'Проверить документы',referral_url:'https://example.org/offer'},
          {id:'manual_b',name:'Вторая карта',category:'Карты',payout_rub:3000,hold_days:14,
           stage:'in_progress',target_action:'Покупка',instructions:'Условия участия'},
          {id:'manual_c',name:'Третье предложение',category:'Банк',payout_rub:1200,hold_days:5,
           stage:'submitted',target_action:'Оформление'},
          {id:'manual_d',name:'Завершённое',category:'Карта',payout_rub:500,hold_days:7,
           stage:'completed',target_action:'Получение карты'}
        ]
      }
    }[endpoint];
    if (data !== undefined) return Promise.resolve(new Response(
      JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}}
    ));
    if (endpoint === '/invitations/referral') return Promise.resolve(new Response(
      JSON.stringify({code:'AB12CD'}),{status:200,headers:{'Content-Type':'application/json'}}
    ));
    return initial(url,options);
  };
})()"""


class ParticipantRedesignBrowserTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), BrowserHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_home_compact_offer_hero_and_category_navigation(self):
        data = (FIXTURE
            .replace("stage:'assigned',", "stage:'assigned',status_updated_at:1763850000,")
            .replace("stage:'in_progress',", "stage:'in_progress',status_updated_at:1763900000,")
            .replace("stage:'submitted',", "stage:'submitted',status_updated_at:1763800000,")
            .replace("stage:'completed',", "stage:'completed',status_updated_at:1763750000,"))
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for width in (320, 390, 1440):
                    with self.subTest(width=width):
                        page = browser.new_page(viewport={"width":width,"height":844})
                        errors = []
                        page.on("pageerror",lambda error: errors.append(str(error)))
                        page.add_init_script(data)
                        page.goto(self.base+"/partners/#tgWebAppData=ui-fixture&state=active")
                        page.locator("#participant-nav").wait_for(state="visible")
                        self.assertIn("Выбери свой оффер",
                                      page.locator("#participant-next-title").inner_text())
                        self.assertEqual(page.locator(".participant-category-tile").count(), 4)
                        self.assertEqual(
                            page.locator(".participant-category-tile").evaluate_all(
                                "items=>items.map(item=>item.dataset.homeCategory)"),
                            ["rko", "mfo", "hr", "cards"])
                        self.assertEqual(page.locator(".participant-category-tile .participant-category-art svg").count(),4)
                        self.assertEqual(page.locator("[data-home-category-count]").count(),4)
                        page.wait_for_function("""() => [...document.querySelectorAll('[data-home-category-count]')]
                          .every(node=>!node.textContent.includes('Загружаем'))""")
                        self.assertTrue(page.locator("#participant-home-referral").is_visible())
                        self.assertIn("15%",page.locator("#participant-home-referral").inner_text())
                        self.assertFalse(page.locator("#participant-current-offer").is_visible())
                        self.assertFalse(page.locator("#participant-home-activity").is_visible())
                        self.assertTrue(page.locator("#participant-courier-promo").is_visible())
                        self.assertIn("15 000 ₽",page.locator("#participant-courier-promo").inner_text())
                        self.assertEqual(page.locator(".participant-courier-cta").get_attribute("href"),
                                         "https://t.me/AffiliatesAdmin")
                        self.assertIn("Узнать условия",page.locator(".participant-courier-cta").inner_text())
                        self.assertNotEqual(page.locator(".participant-courier-cta").get_attribute("href"),
                                            page.locator("#participant-next-action").get_attribute("href"))
                        self.assertFalse(page.locator("#stats-section").is_visible())
                        self.assertFalse(page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth + 1"))
                        page.locator("#participant-next-action").click()
                        self.assertTrue(page.locator("#participant-offers-view").is_visible())
                        self.assertFalse(page.locator("#participant-offer-dialog").is_visible())
                        page.locator("#offers .offer-item").first.wait_for()
                        self.assertEqual(page.locator("#offers .offer-item").count(),4)
                        page.locator('#participant-nav [data-view="home"]').click()
                        page.locator('[data-home-category="cards"]').click()
                        self.assertTrue(page.locator("#participant-offers-view").is_visible())
                        self.assertFalse(page.locator("#participant-offer-dialog").is_visible())
                        page.locator('#participant-nav [data-view="home"]').click()
                        page.locator("#participant-home-referral").click()
                        self.assertTrue(page.locator("#participant-profile-view").is_visible())
                        page.locator('#participant-nav [data-view="home"]').click()
                        self.assertFalse(errors,errors)
                        page.close()
            finally:
                browser.close()

    def test_home_empty_and_failed_overview_do_not_invent_activity(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for mode in ("empty","error-once"):
                    with self.subTest(mode=mode):
                        page = browser.new_page(viewport={"width":390,"height":844})
                        page.add_init_script(FIXTURE)
                        page.goto(self.base+f"/partners/#tgWebAppData=ui-fixture&state=active&overview={mode}")
                        if mode=="empty":
                            page.locator("#kpi-total").evaluate(
                                "el=>{if(el.textContent!=='0')throw Error('KPI not populated')}")
                            self.assertFalse(page.locator("#participant-home-activity").is_visible())
                            self.assertFalse(page.locator("#stats-section").is_visible())
                            self.assertTrue(page.locator("#participant-next-action").is_visible())
                        else:
                            page.locator(".participant-offer-state-error").wait_for(state="attached")
                            self.assertFalse(page.locator("#participant-home-activity").is_visible())
                            self.assertFalse(page.locator("#participant-current-offer").is_visible())
                        page.close()
            finally:
                browser.close()

    def test_offer_card_action_for_rejected_and_unavailable_states(self):
        fixture = (FIXTURE
            .replace("stage:'assigned',", "stage:'rejected',")
            .replace("stage:'in_progress',target_action:", "stage:'in_progress',can_apply:false,unavailable_reason:'identity',target_action:"))
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                page = browser.new_page(viewport={"width": 390, "height": 844})
                page.add_init_script(fixture)
                page.goto(self.base + "/partners/#tgWebAppData=ui-fixture&state=active")
                page.locator('#participant-nav [data-view="offers"]').click()
                cards = page.locator("#offers .offer-item")
                cards.first.wait_for()
                self.assertEqual(cards.nth(0).locator(".participant-offer-detail-button").inner_text(), "Уточнить причину →")
                self.assertEqual(cards.nth(1).locator(".participant-offer-detail-button").inner_text(), "Посмотреть условия →")
                self.assertIn("Недоступно", cards.nth(1).inner_text())
                cards.nth(1).locator(".participant-offer-detail-button").click()
                self.assertTrue(page.locator("#participant-offer-dialog").is_visible())
                guide=page.locator("#participant-offer-dialog .participant-offer-workflow")
                self.assertEqual(guide.locator("summary").inner_text(),"Как выполнить предложение")
                self.assertFalse(guide.evaluate("element=>element.open"))
                guide.locator("summary").click()
                self.assertIn("Устраните ограничение",guide.inner_text())
                self.assertNotIn("Порядок выполнения",page.locator("#participant-offer-dialog").inner_text())
                self.assertFalse(page.locator("#participant-offer-dialog .participant-offer-link").count())
                page.close()
            finally:
                browser.close()

    def test_stage_submission_accepts_optional_evidence(self):
        """Manual start is mandatory; only an intermediate stage can be reported without a file."""
        fixture = (FIXTURE
            .replace("  const initial = window.fetch.bind(window);",
                     "  let started=false;\n  const initial = window.fetch.bind(window);")
            .replace("stage:'assigned',\n           target_action:",
                     "stage:started?'in_progress':'assigned',can_apply:true,is_assigned:started,"
                     "lead_stages:['application_sent','meeting_scheduled'],"
                     "next_stage:'application_sent',\n           target_action:")
            .replace("    return initial(url,options);", """
    if(endpoint === '/mvp/start') {
      window.__startedOffer = JSON.parse(options.body);
      started=true;
      return Promise.resolve(new Response(JSON.stringify({started:true,stage:'in_progress'}),{
        status:200,headers:{'Content-Type':'application/json'}
      }));
    }
    if(endpoint === '/mvp/submit') {
      window.__submittedStage = JSON.parse(options.body);
      return Promise.resolve(new Response(JSON.stringify({ok:true}),{
        status:200,headers:{'Content-Type':'application/json'}
      }));
    }
    return initial(url,options);"""))
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for width in (320,375,390,430):
                    with self.subTest(width=width):
                        page = browser.new_page(viewport={"width":width,"height":844})
                        page.add_init_script(fixture)
                        page.goto(self.base+"/partners/#tgWebAppData=ui-fixture&state=active")
                        page.locator('#participant-nav [data-view="offers"]').click()
                        first = page.locator("#offers .offer-item").first
                        first.wait_for(state="visible")
                        first.locator(".participant-offer-detail-button").click()
                        dialog = page.locator("#participant-offer-dialog")
                        self.assertTrue(dialog.is_visible())
                        self.assertEqual(dialog.locator(".participant-offer-report-form").count(),0)
                        self.assertTrue(dialog.locator(".participant-offer-start").is_visible())
                        dialog.locator(".participant-offer-start").click()
                        dialog.wait_for(state="hidden")
                        page.wait_for_function("Boolean(window.__startedOffer)")
                        self.assertEqual(page.evaluate("window.__startedOffer.offer_id"),"manual_a")
                        first.locator(".participant-offer-detail-button").click()
                        self.assertTrue(dialog.is_visible())
                        self.assertEqual(dialog.locator(".participant-offer-start").count(),0)
                        form = dialog.locator(".participant-offer-report-form")
                        self.assertTrue(form.is_visible())
                        self.assertEqual(form.locator("select option").evaluate_all(
                            "items=>items.map(item=>item.value)"),["application_sent"])
                        self.assertEqual(form.locator('input[type="file"]').count(),1)
                        self.assertFalse(form.locator('input[type="file"]').get_attribute("required"))
                        form.locator("select").select_option("application_sent")
                        form.locator('button[type="submit"]').click()
                        page.wait_for_function("Boolean(window.__submittedStage)")
                        submitted = page.evaluate("window.__submittedStage")
                        self.assertEqual(submitted["kind"],"stage")
                        self.assertEqual(submitted["offer_id"],"manual_a")
                        self.assertEqual(submitted["lead_stage"],"application_sent")
                        self.assertNotIn("file",submitted)
                        page.close()
            finally:
                browser.close()

    def test_active_cards_kpis_navigation_and_mobile_layout(self):
        # Match the real participant overview: an administrator-assigned offer
        # stays at 'assigned' until the participant explicitly starts it.
        active_fixture=FIXTURE.replace(
            "hold_days:10,stage:'assigned',",
            "hold_days:10,stage:'assigned',is_assigned:true,can_apply:true,"
        )
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for width in (320, 375, 390, 430, 768, 1440):
                    with self.subTest(width=width):
                        page = browser.new_page(viewport={"width": width, "height": 844})
                        errors = []
                        page.on("pageerror", lambda exc: errors.append(str(exc)))
                        page.add_init_script(active_fixture)
                        page.goto(self.base + "/partners/#tgWebAppData=ui-fixture&state=active")
                        page.locator("#participant-nav").wait_for(state="visible")
                        page.wait_for_function("document.querySelector('#kpi-total').textContent.trim()==='4'")
                        self.assertFalse(page.locator("#stats-section").is_visible())
                        self.assertTrue(page.locator("#participant-nav").is_visible())
                        self.assertFalse(page.locator("#participant-access-summary").is_visible())
                        self.assertIn("Выбери свой оффер",
                                      page.locator("#participant-next-title").inner_text())
                        self.assertEqual(page.locator(".participant-category-tile").count(),4)
                        self.assertEqual(page.locator(".participant-category-art svg").count(),4)
                        self.assertEqual(page.locator("[data-home-category-count]").count(),4)
                        self.assertTrue(page.locator("#participant-home-referral").is_visible())
                        self.assertTrue(page.locator("#participant-courier-promo").is_visible())
                        self.assertFalse(page.locator("#participant-current-offer").is_visible())
                        self.assertFalse(page.locator("#participant-home-activity").is_visible())
                        self.assertEqual(page.locator("#kpi-total").inner_text(), "4")
                        self.assertEqual(page.locator("#kpi-in-progress").inner_text(), "1")
                        self.assertEqual(page.locator("#kpi-submitted").inner_text(), "1")
                        self.assertEqual(page.locator("#kpi-completed").inner_text(), "1")
                        self.assertEqual(page.locator("#participant-kpis .metric").count(),4)
                        page.locator('#participant-nav [data-view="offers"]').click()
                        self.assertTrue(page.locator("#participant-offers-view").is_visible())
                        help_panel = page.locator(".participant-help")
                        help_panel.locator("summary").click()
                        self.assertIn("не подтверждение банковского начисления",help_panel.inner_text())
                        page.locator("#offers .offer-item").first.wait_for()
                        self.assertEqual(page.locator("#offers .offer-item").count(), 4)
                        self.assertIn("900 ₽", page.locator("#offers").inner_text())
                        amber=page.evaluate("""() => {
                          const price=getComputedStyle(document.querySelector('.participant-offer-payment strong'));
                          const cta=getComputedStyle(document.querySelector('.participant-offer-detail-button'));
                          const filter=getComputedStyle(document.querySelector('[data-offer-filter="all"]'));
                          return {price:price.color,button:cta.backgroundColor,ink:cta.color,
                            filter:filter.backgroundColor};
                        }""")
                        self.assertEqual(amber["price"],"rgb(228, 163, 74)")
                        self.assertIn("rgb",amber["button"])
                        self.assertEqual(amber["ink"],"rgb(24, 17, 10)")
                        self.assertEqual(amber["filter"],"rgb(228, 163, 74)")
                        self.assertIn("Не начато", page.locator("#offers").inner_text())
                        first = page.locator("#offers .offer-item").first
                        self.assertEqual(first.locator(".participant-offer-next").count(), 0)
                        self.assertEqual(first.locator(".participant-offer-detail-button").inner_text(), "Изучить условия →")
                        self.assertIn("СТАВКА ЗА ДЕЙСТВИЕ", first.inner_text())
                        self.assertIn("ЦЕЛЕВОЕ ДЕЙСТВИЕ", first.inner_text())
                        self.assertEqual(first.locator("h3").evaluate("el=>getComputedStyle(el).webkitLineClamp"),"3")
                        measurements=first.evaluate("""node=>{
                          const css=getComputedStyle(node);
                          const button=node.querySelector('.participant-offer-detail-button');
                          const rect=button.getBoundingClientRect();
                          return {padding:parseFloat(css.paddingTop),buttonHeight:rect.height,
                            summaryColumns:getComputedStyle(node.querySelector('.participant-offer-summary')).gridTemplateColumns};
                        }""")
                        self.assertLessEqual(measurements["padding"],25)
                        self.assertGreaterEqual(measurements["buttonHeight"],44)
                        self.assertEqual(len(measurements["summaryColumns"].split()),1 if width<=650 else 2)
                        self.assertEqual(first.locator(".participant-offer-status .participant-status-symbol").count(),1)
                        self.assertEqual(first.locator(".participant-offer-instructions").count(), 0)
                        first.locator(".participant-offer-detail-button").click()
                        dialog = page.locator("#participant-offer-dialog")
                        self.assertTrue(dialog.is_visible())
                        self.assertIn("10 дн.", dialog.inner_text())
                        metrics=dialog.locator('.participant-offer-details').evaluate('''node=>({
                          sizes:[...node.querySelectorAll('strong')].map(el=>getComputedStyle(el).fontSize),
                          weights:[...node.querySelectorAll('strong')].map(el=>getComputedStyle(el).fontWeight),
                          border:getComputedStyle(node).borderTopStyle,
                          borderWidth:parseFloat(getComputedStyle(node).borderTopWidth),
                          color:getComputedStyle(node.querySelector('.participant-offer-payment strong')).color
                        })''')
                        self.assertEqual(len(metrics['sizes']),3)
                        # Rate and review period share typography; the target
                        # action has its own responsive text treatment.
                        self.assertEqual(metrics['sizes'][0],metrics['sizes'][1])
                        self.assertEqual(metrics['weights'][0],metrics['weights'][1])
                        self.assertEqual(metrics['border'],'solid')
                        self.assertGreaterEqual(metrics['borderWidth'],1)
                        self.assertEqual(metrics['color'],'rgb(228, 163, 74)')
                        self.assertIn("Проверить документы", dialog.inner_text())
                        self.assertIn("Что дальше", dialog.inner_text())
                        self.assertIn("Изучите условия оффера", dialog.locator(".participant-offer-full-next").inner_text())
                        self.assertIn("Вознаграждение начисляется только после проверки условий",
                                      dialog.locator(".participant-offer-warning").inner_text())
                        self.assertEqual(dialog.locator(".participant-offer-workflow summary").inner_text(),
                                         "Как выполнить предложение")
                        self.assertFalse(dialog.locator(".participant-offer-workflow").evaluate("node=>node.open"))
                        self.assertNotIn("Порядок выполнения",dialog.inner_text())
                        self.assertLessEqual(dialog.locator("#participant-offer-dialog-content .btn.primary").count(),1)
                        self.assertTrue(dialog.locator(".participant-offer-start").is_visible())
                        self.assertEqual(dialog.locator(".participant-offer-report-form").count(),0)
                        self.assertEqual(dialog.locator(".participant-offer-link").count(),0)
                        dialog.get_by_role("button", name="Закрыть подробности").click()
                        self.assertFalse(dialog.is_visible())
                        page.locator('[data-offer-filter="submitted"]').click()
                        self.assertEqual(page.locator("#offers .offer-item").count(), 1)
                        self.assertIn("Третье предложение", page.locator("#offers").inner_text())
                        self.assertEqual(page.locator("#offers .participant-offer-next").count(),0)
                        self.assertEqual(page.locator("#offers .participant-offer-detail-button").first.inner_text(),
                                         "Связаться для подтверждения →")
                        self.assertEqual(page.locator("#offers .participant-offer-status").get_attribute("data-status"),"submitted")
                        self.assertIn("Ожидает подтверждения",page.locator("#offers .participant-offer-status").inner_text())
                        page.locator('[data-offer-filter="completed"]').click()
                        self.assertEqual(page.locator("#offers .participant-offer-next").count(),0)
                        self.assertEqual(page.locator("#offers .participant-offer-detail-button").first.inner_text(),"Посмотреть результат →")
                        page.locator("#offers .participant-offer-detail-button").first.click()
                        self.assertIn("не подтверждение банковского начисления",page.locator(".participant-offer-full-next").inner_text())
                        workflow=page.locator("#participant-offer-dialog .participant-offer-workflow")
                        workflow.locator("summary").click()
                        self.assertIn("Результат отмечен", workflow.inner_text())
                        self.assertIn("Проверьте начисления", workflow.inner_text())
                        page.locator("#participant-offer-close").click()
                        page.locator('[data-offer-filter="all"]').click()
                        page.locator("#offer-sort").select_option("payout_desc")
                        self.assertIn("Вторая карта",page.locator("#offers .offer-item").first.inner_text())
                        toolbar = page.locator("#offer-controls")
                        toolbar_metrics = toolbar.evaluate("""node=>{
                          const filter=node.querySelector('.participant-offer-filter');
                          const sort=node.querySelector('#offer-sort');
                          const r=node.getBoundingClientRect(), f=filter.getBoundingClientRect(), s=sort.getBoundingClientRect();
                          return {height:r.height,filterScrollable:filter.scrollWidth>filter.clientWidth,
                            sortHeight:s.height,sameRow:Math.abs(f.top-s.top)<4,
                            sortLabel:sort.getAttribute('aria-label'),
                            activeSort:sort.parentElement.classList.contains('is-custom-sort')};
                        }""")
                        # Stage 3 may stack filters and sorting to protect tap
                        # targets; a single horizontal row is no longer a UX contract.
                        self.assertLessEqual(toolbar_metrics["height"],120)
                        self.assertGreaterEqual(toolbar_metrics["sortHeight"],44)
                        self.assertEqual(toolbar_metrics["sortLabel"],"Сортировка офферов")
                        self.assertTrue(toolbar_metrics["activeSort"])
                        if width <= 430:
                            self.assertTrue(toolbar_metrics["filterScrollable"])
                        page.locator('#participant-nav [data-view="profile"]').click()
                        profile = page.locator("#profile-section")
                        self.assertTrue(profile.is_visible())
                        self.assertIn("Участник",profile.inner_text())
                        self.assertFalse(profile.locator("#profile-id").is_visible())
                        profile.locator(".participant-technical summary").click()
                        self.assertTrue(profile.locator("#profile-id").is_visible())
                        self.assertEqual(profile.locator("#profile-id").inner_text(),"881031")
                        self.assertIn("ПРИГЛАШЕНИЕ",profile.inner_text())
                        self.assertIn("@long_telegram_username", page.locator("#profile-username").inner_text())
                        self.assertFalse(errors, errors)
                        if width <= 430:
                            sizes = page.evaluate("""() => ({
                              viewport: document.documentElement.clientWidth,
                              scroll: document.documentElement.scrollWidth
                            })""")
                            self.assertLessEqual(sizes["scroll"], sizes["viewport"] + 1, sizes)
                        page.close()
            finally:
                browser.close()

    def test_profile_motion_preferences(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for reduced in (False, True):
                    with self.subTest(reduced_motion=reduced):
                        page = browser.new_page(
                            viewport={"width":390,"height":844},
                            reduced_motion="reduce" if reduced else "no-preference",
                        )
                        page.add_init_script(FIXTURE)
                        page.goto(self.base + "/partners/#tgWebAppData=ui-fixture&state=active")
                        page.locator("#participant-nav").wait_for(state="visible")
                        page.locator('#participant-nav [data-view="profile"]').click()
                        values = page.evaluate("""() => ({
                          animation: getComputedStyle(document.querySelector('#participant-profile-view')).animationName,
                          font: parseFloat(getComputedStyle(document.querySelector('#profile-username')).fontSize),
                          summary: document.querySelector('.participant-technical summary').getBoundingClientRect().height,
                          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
                        })""")
                        self.assertEqual(values["animation"] == "none",reduced)
                        self.assertGreaterEqual(values["font"],14)
                        self.assertGreaterEqual(values["summary"],43.5)
                        self.assertFalse(values["overflow"])
                        page.close()
            finally:
                browser.close()

    def test_pending_and_unregistered_do_not_show_offer_stats(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for state in ("pending", "unregistered"):
                    with self.subTest(state=state):
                        page = browser.new_page(viewport={"width": 390, "height": 844})
                        page.add_init_script(FIXTURE)
                        page.goto(self.base + f"/partners/#tgWebAppData=ui-fixture&state={state}")
                        page.locator("#register-panel" if state=="unregistered" else "#pending-panel").wait_for(state="visible")
                        self.assertFalse(page.locator("#account").is_visible())
                        self.assertFalse(page.locator(".participant-hero").is_visible())
                        self.assertFalse(page.locator("#stats-section").is_visible())
                        self.assertFalse(page.locator("#participant-nav").is_visible())
                        self.assertFalse(page.locator("#offers .offer-item").count())
                        if state == "unregistered":
                            self.assertTrue(page.locator("#register-form").is_visible())
                            self.assertFalse(page.locator("#hero-cta").is_visible())
                            self.assertEqual(page.locator("#register-birth-date").count(),0)
                            for checkbox in ("#consent","#register-terms-consent","#register-adult-confirmed"):
                                self.assertTrue(page.locator(checkbox).is_visible())
                            self.assertTrue(page.locator("#register-submit").is_visible())
                        else:
                            self.assertTrue(page.locator("#pending-panel").is_visible())
                            self.assertFalse(page.locator("#register-panel").is_visible())
                            self.assertIn("Срок рассмотрения не установлен",page.locator("#pending-panel").inner_text())
                            page.locator("#pending-refresh").click()
                            self.assertTrue(page.locator("#pending-panel").is_visible())
                        page.close()
            finally:
                browser.close()

    def test_empty_offers_and_recoverable_error(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for mode in ("empty", "error-once"):
                    with self.subTest(mode=mode):
                        page = browser.new_page(viewport={"width":390,"height":844})
                        page.add_init_script(FIXTURE)
                        page.goto(self.base + f"/partners/#tgWebAppData=ui-fixture&state=active&overview={mode}")
                        page.locator('#participant-nav [data-view="offers"]').click()
                        if mode == "empty":
                            page.locator(".participant-offer-state-empty").wait_for()
                            self.assertIn("нет опубликованных офферов",page.locator("#offers").inner_text())
                            self.assertFalse(page.locator("#offer-controls").is_visible())
                            self.assertEqual(page.locator("#kpi-total").inner_text(),"0")
                        else:
                            page.locator(".participant-offer-state-error").wait_for()
                            self.assertFalse(page.locator("#offer-controls").is_visible())
                            self.assertEqual(page.locator("#kpi-total").inner_text(),"—")
                            page.get_by_role("button",name="Повторить попытку").click()
                            page.locator("#offers .offer-item").first.wait_for()
                            self.assertEqual(page.locator("#offers .offer-item").count(),4)
                            self.assertTrue(page.locator("#offer-controls").is_visible())
                        self.assertFalse(page.locator(".participant-offer-skeletons").count())
                        page.close()
            finally:
                browser.close()
