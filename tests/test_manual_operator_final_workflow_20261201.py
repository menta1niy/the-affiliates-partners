"""Stage 2: lead self-reports intermediate steps, admin alone closes final step.

No live users, CRM, Telegram deliveries or production money are involved.
"""

import unittest

from tests.test_registration import HttpHarness, OWNER, ALICE, BOB, TEST_ONBOARDING
from server import db


class OperatorFinalWorkflowTests(unittest.TestCase):
    setUp = HttpHarness.setUp
    stop_server = HttpHarness.stop_server
    post = HttpHarness.post
    as_user = HttpHarness.as_user
    owner_invite = HttpHarness.owner_invite
    webhook_start = HttpHarness.webhook_start

    def active_lead(self, uid):
        status, result = self.as_user('/api/register', uid, **TEST_ONBOARDING)
        self.assertEqual(status, 200, result)
        self.assertEqual(result['status'], 'active')

    def offer(self, category, stages):
        status, result = self.as_user('/api/admin/mvp/offer', OWNER,
            name='Тест процесса без ручного подтверждения каждого шага',
            category=category, target_action='Оформить', payout_rub=1000,
            hold_days=7, lead_stages=stages,
            referral_url='https://example.test/offer')
        self.assertEqual(status, 200, result)
        return result['offer_id']

    def test_intermediate_self_report_final_stage_admin_only_and_no_finance_mint(self):
        self.active_lead(ALICE)
        stages = ['application_sent', 'meeting_scheduled', 'account_opened']
        offer = self.offer('РКО', stages)
        before = self.as_user('/api/mvp/overview', ALICE)[1]['offers'][0]
        self.assertFalse(before['is_assigned'])
        self.assertEqual(before['final_stage'], 'account_opened')
        self.assertFalse(before['awaiting_admin_confirmation'])
        # A participant must actively accept an offer before any status edit.
        self.assertEqual(self.as_user('/api/mvp/submit', ALICE,
            kind='stage', offer_id=offer, lead_stage='application_sent')[0], 409)
        self.assertEqual(self.as_user('/api/mvp/start', ALICE, offer_id=offer)[0], 200)
        # A forged request may not skip the configured intermediate sequence.
        self.assertEqual(self.as_user('/api/mvp/submit', ALICE,
            kind='stage', offer_id=offer, lead_stage='meeting_scheduled')[0], 409)
        # Handcrafted requests are never able to mark the final, confirmed step.
        self.assertEqual(self.as_user('/api/mvp/submit', ALICE,
            kind='stage', offer_id=offer, lead_stage='account_opened')[0], 403)
        for stage in stages[:-1]:
            status, result = self.as_user('/api/mvp/submit', ALICE,
                kind='stage', offer_id=offer, lead_stage=stage)
            self.assertEqual(status, 200, result)
            self.assertEqual(result['event']['review_status'], 'reported')
            self.assertEqual(self.as_user('/api/mvp/submit', ALICE,
                kind='stage', offer_id=offer, lead_stage=stage)[0], 409)
        view = self.as_user('/api/mvp/overview', ALICE)[1]['offers'][0]
        self.assertEqual(view['stage'], 'submitted')
        self.assertEqual(view['final_stage_label'], 'Счёт открыт')
        self.assertTrue(view['awaiting_admin_confirmation'])
        self.assertIsNone(view['next_stage'])
        # Self-reported steps do not create review queue items or money.
        self.assertEqual(self.as_user('/api/admin/mvp/events', OWNER)[1]['events'], [])
        ledger = self.as_user('/api/finance/overview', ALICE)[1]['balances']
        self.assertEqual(ledger['available_rub'], 0)
        self.assertEqual(ledger['accrued_rub'], 0)
        # The lead cannot use administrator endpoints.
        self.assertEqual(self.as_user('/api/admin/mvp/assignment', ALICE,
            user_id=ALICE, offer_id=offer, stage='completed')[0], 403)
        # After private Telegram discussion, owner marks the assignment done.
        self.assertEqual(self.as_user('/api/admin/mvp/assignment', OWNER,
            user_id=ALICE, offer_id=offer, stage='completed')[0], 200)
        self.assertEqual(self.as_user('/api/mvp/overview', ALICE)[1]['offers'][0]['stage'], 'completed')
        # Completed is an operational state, NOT paid or accrued.
        ledger = self.as_user('/api/finance/overview', ALICE)[1]['balances']
        self.assertEqual(ledger['available_rub'], 0)
        self.assertEqual(ledger['paid_rub'], 0)
        self.assertEqual(ledger['accrued_rub'], 0)

    def test_mfo_access_preapproval_preserved_and_final_requires_chat(self):
        self.active_lead(ALICE)
        offer = self.offer('МФО', ['application_sent', 'loan_issued'])
        view = self.as_user('/api/mvp/overview', ALICE)[1]['offers'][0]
        self.assertFalse(view['can_apply'])
        self.assertTrue(view['requires_request'])
        self.assertEqual(view['referral_url'], '')
        self.assertEqual(self.as_user('/api/mvp/start', ALICE, offer_id=offer)[0], 409)
        status, request = self.as_user('/api/mvp/submit', ALICE,
            kind='mfo_request', offer_id=offer)
        self.assertEqual(status, 200, request)
        self.assertEqual(self.as_user('/api/mvp/start', ALICE, offer_id=offer)[0], 409)
        self.assertEqual(self.as_user('/api/mvp/submit', ALICE,
            kind='stage', offer_id=offer, lead_stage='application_sent')[0], 403)
        self.assertEqual(self.as_user('/api/admin/mvp/review-event', OWNER,
            event_id=request['event']['id'], decision='approve')[0], 200)
        view = self.as_user('/api/mvp/overview', ALICE)[1]['offers'][0]
        self.assertTrue(view['mfo_approved'])
        self.assertTrue(view['can_apply'])
        self.assertEqual(view['referral_url'], 'https://example.test/offer')
        self.assertEqual(self.as_user('/api/mvp/start', ALICE, offer_id=offer)[0], 200)
        self.assertEqual(self.as_user('/api/mvp/submit', ALICE,
            kind='stage', offer_id=offer, lead_stage='loan_issued')[0], 403)
        self.assertEqual(self.as_user('/api/mvp/submit', ALICE,
            kind='stage', offer_id=offer, lead_stage='application_sent')[0], 200)
        view = self.as_user('/api/mvp/overview', ALICE)[1]['offers'][0]
        self.assertTrue(view['awaiting_admin_confirmation'])
        self.assertEqual(view['stage'], 'submitted')

    def test_single_stage_offer_can_only_be_finalized_by_admin(self):
        self.active_lead(ALICE)
        offer = self.offer('Карты', ['product_received'])
        self.assertEqual(self.as_user('/api/mvp/start', ALICE, offer_id=offer)[0], 200)
        view = self.as_user('/api/mvp/overview', ALICE)[1]['offers'][0]
        self.assertEqual(view['final_stage'], 'product_received')
        self.assertIsNone(view['next_stage'])
        self.assertEqual(view['stage'], 'submitted')
        self.assertTrue(view['awaiting_admin_confirmation'])
        self.assertEqual(self.as_user('/api/mvp/submit', ALICE,
            kind='stage', offer_id=offer, lead_stage='product_received')[0], 403)
        self.assertEqual(self.as_user('/api/admin/mvp/assignment', OWNER,
            user_id=ALICE, offer_id=offer, stage='completed')[0], 200)


if __name__ == '__main__':
    unittest.main()
