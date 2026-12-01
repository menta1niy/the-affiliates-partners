"""Stage 8 exact-ruble accounting, reservation and manual payout lifecycle."""
import os
import secrets
import time
import unittest
from unittest.mock import patch

from server import db
from tests import test_registration as registration
from tests import test_profile_stage6 as profile_tests

OWNER, ALICE, BOB, TEST_ONBOARDING = (registration.OWNER, registration.ALICE,
                                      registration.BOB, registration.TEST_ONBOARDING)
TEST_FERNET_KEY = profile_tests.TEST_FERNET_KEY


class Stage8FinanceTests(unittest.TestCase):
    stop_server = registration.HttpHarness.stop_server
    post = registration.HttpHarness.post
    as_user = registration.HttpHarness.as_user
    owner_invite = registration.HttpHarness.owner_invite
    webhook_start = registration.HttpHarness.webhook_start

    def setUp(self):
        registration.HttpHarness.setUp(self)
        env=patch.dict(os.environ, {
            "PARTNERS_MVP_OPEN_REGISTRATION":"true",
            "PARTNERS_PROFILE_ENCRYPTION_KEY":TEST_FERNET_KEY
        })
        env.start()
        self.addCleanup(env.stop)

    def ready(self, uid):
        status,_=self.as_user("/api/register",uid,**{**TEST_ONBOARDING,"consent":True,"adult_confirmed":True})
        self.assertEqual(status,200)
        self.assertEqual(self.as_user("/api/admin/decision",OWNER,user_id=uid,decision="approve")[0],200)

    def offer(self,uid):
        status,record=self.as_user("/api/admin/mvp/offer",OWNER,name="Карта",
            category="Дебетовые карты",target_action="Оформить",payout_rub=1000,hold_days=7)
        self.assertEqual(status,200,record)
        offer_id=record["offer_id"]
        self.assertEqual(self.as_user("/api/admin/mvp/assignment",OWNER,
                                     user_id=uid,offer_id=offer_id)[0],200)
        return offer_id

    def credit(self,uid,offer,amount,ref):
        return self.as_user("/api/admin/finance/accrue",OWNER,user_id=uid,
                            offer_id=offer,amount_rub=amount,source_reference=ref)

    def legacy_request(self,uid,amount):
        """Seed a historical request to retain coverage for legacy admin decisions."""
        withdrawal_id="wd_"+secrets.token_hex(12)
        now=int(time.time())
        with db.transaction() as conn:
            conn.execute("INSERT INTO finance_withdrawals(id,telegram_id,amount_rub,status,"
                         "created_at,updated_at,payout_details_encrypted) "
                         "VALUES(?,?,?,'pending',?,?, '')",
                         (withdrawal_id,uid,amount,now,now))
        return withdrawal_id

    def test_full_lead_journey(self):
        self.ready(ALICE)
        offer=self.offer(ALICE)
        self.assertEqual(self.as_user('/api/mvp/start',ALICE,offer_id=offer)[0],200)
        for stage in ('application_sent','meeting_scheduled'):
            status,result=self.as_user('/api/mvp/submit',ALICE,kind='stage',offer_id=offer,lead_stage=stage,proof_url='https://example.test/qa')
            self.assertEqual(status,200,result)
            self.assertEqual(result['event']['review_status'],'reported')
            self.assertEqual(self.as_user('/api/admin/mvp/review-event',OWNER,event_id=result['event']['id'],decision='approve')[0],409)
        final=self.as_user('/api/mvp/submit',ALICE,kind='stage',offer_id=offer,lead_stage='product_received')
        self.assertEqual(final[0],403)
        self.assertEqual(self.as_user('/api/mvp/overview',ALICE)[1]['offers'][0]['stage'],'submitted')
        self.assertEqual(self.as_user('/api/admin/mvp/assignment',OWNER,user_id=ALICE,offer_id=offer,stage='completed')[0],200)
        self.assertEqual(self.as_user('/api/finance/overview',ALICE)[1]['balances']['available_rub'],0)
        self.assertEqual(self.credit(ALICE,offer,1200,'qa.lifecycle.accrual')[0],200)
        self.assertEqual(self.as_user('/api/finance/withdraw',ALICE,amount_rub=700,
            payout_phone='+79000000000',payout_bank='Test Bank')[0],410)
        status,result=self.as_user('/api/admin/finance/pay',OWNER,user_id=ALICE,
            amount_rub=700,payment_reference='qa.lifecycle.payment')
        self.assertEqual(status,200,result)
        wid=result['withdrawal_id']
        self.assertRegex(wid,r'^wd_[0-9a-f]{24}$')
        self.assertEqual(result['balances'],{'accrued_rub':1200,'paid_rub':700,'reserved_rub':0,'available_rub':500})
        retry=self.as_user('/api/admin/finance/pay',OWNER,user_id=ALICE,
            amount_rub=700,payment_reference='qa.lifecycle.payment')
        self.assertEqual(retry[0],200)
        self.assertFalse(retry[1]['changed'])
        self.assertEqual(self.as_user('/api/admin/finance/pay',OWNER,user_id=ALICE,
            amount_rub=700,payment_reference='qa.lifecycle.other')[0],409)
        self.assertEqual(self.as_user('/api/admin/finance/pay',OWNER,user_id=ALICE,
            amount_rub=500,payment_reference='qa.lifecycle.payment.second')[0],200)
        with db.transaction() as conn:
            encrypted=conn.execute('SELECT payout_details_encrypted FROM finance_withdrawals WHERE id=?',(wid,)).fetchone()[0]
            self.assertEqual(encrypted,'')
        status,queue=self.as_user('/api/admin/finance/withdrawals',OWNER,status='paid')
        self.assertEqual(status,200,queue)
        item=next(item for item in queue['withdrawals'] if item['id']==wid)
        self.assertFalse(item['has_payout_details'])
        self.assertNotIn('payout_details_encrypted',item)
        self.assertNotIn('details',item)
        self.assertEqual(self.as_user('/api/admin/finance/payout-details',ALICE,withdrawal_id=wid)[0],410)
        self.assertEqual(self.as_user('/api/admin/finance/payout-details',OWNER,withdrawal_id=wid)[0],410)
        self.assertEqual(self.as_user('/api/finance/overview',ALICE)[1]['balances'],
            {'accrued_rub':1200,'paid_rub':1200,'reserved_rub':0,'available_rub':0})
        with db.transaction() as conn:
            self.assertEqual(conn.execute('SELECT payout_details_encrypted FROM finance_withdrawals WHERE id=?',(wid,)).fetchone()[0],'')

    def test_balance_reservation_refund_and_paid_are_exact(self):
        self.ready(ALICE)
        offer=self.offer(ALICE)
        self.assertEqual(self.as_user("/api/finance/overview",ALICE)[1]["balances"],
            {"accrued_rub":0,"paid_rub":0,"reserved_rub":0,"available_rub":0})
        self.assertEqual(self.as_user("/api/mvp/start",ALICE,offer_id=offer)[0],200)
        self.assertEqual(self.as_user("/api/mvp/submit",ALICE,kind="stage",offer_id=offer,
            lead_stage="application_sent")[0],200)
        self.assertEqual(self.as_user("/api/mvp/submit",ALICE,kind="stage",offer_id=offer,
            lead_stage="product_received")[0],403)
        self.assertEqual(self.as_user("/api/finance/withdraw",ALICE,amount_rub=1,
            payout_phone="+79000000000",payout_bank="Test Bank")[0],410)
        self.assertEqual(self.credit(ALICE,offer,1200,"bank.accrual.20261120")[0],200)
        self.assertEqual(self.credit(ALICE,offer,1200,"bank.accrual.20261120")[0],409)
        self.assertEqual(self.as_user("/api/finance/overview",ALICE)[1]["balances"]["available_rub"],1200)
        first_id=self.legacy_request(ALICE,700)
        second_id=self.legacy_request(ALICE,500)
        self.assertEqual(self.as_user("/api/finance/overview",ALICE)[1]["balances"]["reserved_rub"],1200)
        confirmed=self.as_user("/api/admin/finance/decision",OWNER,
            withdrawal_id=first_id,decision="confirm")
        self.assertEqual(confirmed[0],200)
        self.assertEqual(confirmed[1]["balances"]["reserved_rub"],1200)
        self.assertEqual(self.as_user("/api/admin/finance/decision",OWNER,
            withdrawal_id=first_id,decision="confirm")[0],409)
        paid=self.as_user("/api/admin/finance/decision",OWNER,
            withdrawal_id=first_id,decision="paid",payment_reference="bank.paid.1")
        self.assertEqual(paid[0],200)
        self.assertEqual(paid[1]["balances"],
                         {"accrued_rub":1200,"paid_rub":700,"reserved_rub":500,"available_rub":0})
        replay=self.as_user("/api/admin/finance/decision",OWNER,
            withdrawal_id=first_id,decision="paid",payment_reference="bank.paid.1")
        self.assertEqual(replay[0],200)
        self.assertFalse(replay[1]["changed"])
        rejected=self.as_user("/api/admin/finance/decision",OWNER,
            withdrawal_id=second_id,decision="reject",note="Нет оснований")
        self.assertEqual(rejected[0],200)
        self.assertEqual(rejected[1]["balances"],
                         {"accrued_rub":1200,"paid_rub":700,"reserved_rub":0,"available_rub":500})
        # UUID sort order is not event order for withdrawals in the same second.
        self.assertIn("rejected", [row["status"] for row in
            self.as_user("/api/finance/overview",ALICE)[1]["withdrawals"]])
        self.assertIn("rejected", [row["status"] for row in
            self.as_user("/api/admin/finance/withdrawals",OWNER,status="all")[1]["withdrawals"]])

    def test_manual_assignment_or_lead_stage_does_not_create_money(self):
        self.ready(ALICE)
        offer=self.offer(ALICE)
        self.assertEqual(self.as_user("/api/admin/mvp/assignment",OWNER,
            user_id=ALICE,offer_id=offer,stage="completed")[0],200)
        self.assertEqual(self.as_user("/api/finance/overview",ALICE)[1]["balances"]["accrued_rub"],0)
        self.assertEqual(self.as_user("/api/finance/withdraw",ALICE,amount_rub=1000,
            payout_phone="+79000000000",payout_bank="Test Bank")[0],410)

    def test_ids_sources_and_financial_roles_are_guarded(self):
        self.ready(ALICE)
        self.ready(BOB)
        offer=self.offer(ALICE)
        self.assertEqual(self.as_user("/api/admin/finance/accrue",BOB,
            user_id=ALICE,offer_id=offer,amount_rub=999,source_reference="fake.aa")[0],403)
        self.assertEqual(self.as_user("/api/finance/overview",BOB)[1]["balances"]["available_rub"],0)
        for invalid in (True,1.5,0,-1,"100",10_000_001):
            with self.subTest(invalid=invalid):
                self.assertEqual(self.credit(ALICE,offer,invalid,"abc.def.1")[0],400)
        self.assertEqual(self.credit(ALICE,offer,300,"a")[0],400)
        self.assertEqual(self.credit(ALICE,offer,300,"abc.def.2")[0],200)
        self.assertEqual(self.as_user("/api/admin/finance/accrue",OWNER,user_id=BOB,
            offer_id=offer,amount_rub=300,source_reference="abc.def.3")[0],409)
        self.assertEqual(self.as_user("/api/finance/withdraw",BOB,amount_rub=1,
            payout_phone="+79000000000",payout_bank="Test Bank")[0],410)
        self.assertEqual(self.post("/api/finance/withdraw",{"initData":"invalid","amount_rub":1})[0],401)
        self.assertEqual(self.as_user("/api/admin/finance/withdrawals",ALICE)[0],403)
        self.assertEqual(self.as_user("/api/admin/finance/decision",ALICE,
            withdrawal_id="wd_"+"a"*24,decision="confirm")[0],403)

    def test_manager_can_view_own_requests_but_cannot_accrue_or_pay(self):
        self.ready(ALICE)
        self.ready(BOB)
        offer=self.offer(ALICE)
        manager,other_manager=900810,900811
        now=int(time.time())
        with db.transaction() as conn:
            for person in (manager,other_manager):
                conn.execute("INSERT INTO users(id,internal_id,first_name,role,status,agency_id,"
                             "registered_at,updated_at) VALUES(?,?,?,'staff','active',?,?,?)",
                             (person,db.allocate_internal_id(conn),"Менеджер",OWNER,now,now))
            conn.execute("UPDATE users SET manager_id=? WHERE id=?", (manager,ALICE))
            conn.execute("UPDATE users SET manager_id=? WHERE id=?", (other_manager,BOB))
        self.assertEqual(self.credit(ALICE,offer,200,"manager.scope.1")[0],200)
        withdraw_id=self.legacy_request(ALICE,100)
        own=self.as_user("/api/admin/finance/withdrawals",manager)[1]["withdrawals"]
        self.assertEqual([item["id"] for item in own],[withdraw_id])
        self.assertEqual([item["id"] for item in
                          self.as_user("/api/admin/finance/withdrawals",other_manager)[1]["withdrawals"]],
                         [withdraw_id])
        self.assertEqual(self.as_user("/api/admin/finance/accrue",manager,
            user_id=ALICE,offer_id=offer,amount_rub=50,source_reference="manager.scope.2")[0],200)
        self.assertEqual(self.as_user("/api/admin/finance/decision",manager,
            withdrawal_id=withdraw_id,decision="confirm")[0],200)
        self.assertEqual(self.as_user("/api/admin/finance/decision",other_manager,
            withdrawal_id=withdraw_id,decision="reject",note="Нет оснований")[0],200)

    def test_payment_reference_must_be_unique_across_withdrawals(self):
        self.ready(ALICE)
        offer=self.offer(ALICE)
        self.assertEqual(self.credit(ALICE,offer,200,"payment.ref.accrual")[0],200)
        first=self.legacy_request(ALICE,100)
        second=self.legacy_request(ALICE,100)
        for withdraw_id in (first,second):
            self.assertEqual(self.as_user("/api/admin/finance/decision",OWNER,
                withdrawal_id=withdraw_id,decision="confirm")[0],200)
        self.assertEqual(self.as_user("/api/admin/finance/decision",OWNER,
            withdrawal_id=first,decision="paid",payment_reference="bank.pay.123")[0],200)
        self.assertEqual(self.as_user("/api/admin/finance/decision",OWNER,
            withdrawal_id=second,decision="paid",payment_reference="bank.pay.123")[0],409)
        self.assertEqual(self.as_user("/api/admin/finance/decision",OWNER,
            withdrawal_id=second,decision="paid",payment_reference="bank.pay.124")[0],200)
        result=self.as_user("/api/finance/overview",ALICE)[1]
        self.assertEqual(result["balances"],{"accrued_rub":200,"paid_rub":200,"reserved_rub":0,"available_rub":0})


if __name__=="__main__":
    unittest.main()
