"""Three-stage acceptance: one money ledger and no payout requisites in our system.

These are contract tests for the proposed workflow, deliberately separate from
legacy Stage8 tests which still assert collection of encrypted SBP details.
"""

import unittest

from server import db
from tests import test_finance_stage8 as finance_tests
from tests import test_registration as registration

ALICE, BOB, OWNER = registration.ALICE, registration.BOB, registration.OWNER


class IntegratedFinanceContracts(unittest.TestCase):
    setUp = finance_tests.Stage8FinanceTests.setUp
    stop_server = registration.HttpHarness.stop_server
    post = registration.HttpHarness.post
    as_user = registration.HttpHarness.as_user
    ready = finance_tests.Stage8FinanceTests.ready
    offer = finance_tests.Stage8FinanceTests.offer
    credit = finance_tests.Stage8FinanceTests.credit

    def assert_money(self, expected):
        code, own = self.as_user('/api/finance/overview', ALICE)
        self.assertEqual(code, 200, own)
        code, admin = self.as_user('/api/admin/participant', OWNER, user_id=ALICE)
        self.assertEqual(code, 200, admin)
        actual = own['balances']
        self.assertEqual(actual, expected)
        self.assertEqual(admin['finance']['balances'], actual)
        self.assertEqual(actual['accrued_rub'],
                         actual['paid_rub'] + actual['reserved_rub'] + actual['available_rub'])
        return own

    def test_paid_exactly_once_and_available_never_reappears(self):
        self.ready(ALICE)
        offer = self.offer(ALICE)
        self.assertEqual(self.credit(ALICE, offer, 1000, 'stage3.credit.1000')[0], 200)
        self.assert_money({'accrued_rub':1000, 'paid_rub':0,
                           'reserved_rub':0, 'available_rub':1000})

        # A participant contacts staff externally, and the admin records the
        # completed payment. No SBP fields are submitted to our system.
        self.assertEqual(self.as_user('/api/finance/withdraw', ALICE,
                         amount_rub=1000)[0], 410)
        payment = {'user_id':ALICE, 'amount_rub':1000,
                   'payment_reference':'stage3.payment.1000'}
        self.assertEqual(self.as_user('/api/admin/finance/pay', BOB, **payment)[0],403)
        code, result = self.as_user('/api/admin/finance/pay', OWNER, **payment)
        self.assertEqual(code, 200, result)
        withdrawal_id = result['withdrawal_id']
        paid = self.assert_money({'accrued_rub':1000, 'paid_rub':1000,
                                  'reserved_rub':0, 'available_rub':0})
        self.assertEqual(len([w for w in paid['withdrawals'] if w['status']=='paid']), 1)

        # Repeated admin clicks or retries must never mint an extra credit.
        retry_code, retry = self.as_user('/api/admin/finance/pay', OWNER, **payment)
        self.assertEqual(retry_code, 200, retry)
        self.assertFalse(retry['changed'])
        self.assertEqual(retry['withdrawal_id'],withdrawal_id)
        self.assert_money({'accrued_rub':1000, 'paid_rub':1000,
                           'reserved_rub':0, 'available_rub':0})
        self.assertEqual(self.as_user('/api/finance/withdraw', ALICE,
                                     amount_rub=1000)[0], 410)
        self.assertEqual(self.as_user('/api/admin/finance/pay', OWNER,
                         **{**payment, 'payment_reference':'stage3.payment.different'})[0],409)

        with db.transaction() as conn:
            rows = conn.execute('SELECT status,amount_rub,payout_details_encrypted '
                                'FROM finance_withdrawals WHERE telegram_id=?',
                                (ALICE,)).fetchall()
            self.assertEqual(sum(r['amount_rub'] for r in rows if r['status']=='paid'),1000)
            self.assertTrue(all(not r['payout_details_encrypted'] for r in rows))

    def test_duplicate_credit_and_cross_user_payment_protection(self):
        self.ready(ALICE)
        self.ready(BOB)
        offer = self.offer(ALICE)
        self.assertEqual(self.credit(ALICE,offer,1000,'stage3.credit.unique')[0],200)
        self.assertEqual(self.credit(ALICE,offer,1000,'stage3.credit.unique')[0],409)
        self.assertEqual(self.as_user('/api/admin/finance/accrue',BOB,
            user_id=ALICE,offer_id=offer,amount_rub=1000,
            source_reference='stage3.credit.malicious')[0],403)
        self.assert_money({'accrued_rub':1000, 'paid_rub':0,
                           'reserved_rub':0, 'available_rub':1000})
        self.assertEqual(self.as_user('/api/finance/overview',BOB)[1]['balances']['accrued_rub'],0)

    def test_final_offer_milestone_is_admin_controlled_and_not_a_credit(self):
        self.ready(ALICE)
        offer = self.offer(ALICE)
        self.assertIn(self.as_user('/api/mvp/submit', ALICE,
            kind='stage', offer_id=offer, lead_stage='completed')[0], (400,409))
        self.assertEqual(self.as_user('/api/admin/mvp/assignment', ALICE,
            user_id=ALICE, offer_id=offer, stage='completed')[0],403)
        self.assertEqual(self.as_user('/api/admin/mvp/assignment', OWNER,
            user_id=ALICE, offer_id=offer, stage='completed')[0],200)
        self.assert_money({'accrued_rub':0, 'paid_rub':0,
                           'reserved_rub':0, 'available_rub':0})


if __name__ == '__main__':
    unittest.main()
