"""Isolated HTTP checks for administrator-initiated cash settlement."""
import concurrent.futures
import os
import unittest
from unittest.mock import patch

from server import db, finance_migrations
from tests.test_registration import HttpHarness, OWNER, ALICE, BOB


class ManualAdminSettlementTests(unittest.TestCase):
    setUp = HttpHarness.setUp
    stop_server = HttpHarness.stop_server
    post = HttpHarness.post
    as_user = HttpHarness.as_user

    def setUp(self):
        HttpHarness.setUp(self)
        env = patch.dict(os.environ, {"PARTNERS_MVP_OPEN_REGISTRATION": "true"})
        env.start()
        self.addCleanup(env.stop)
        self.ready(ALICE)
        self.ready(BOB)
        status, offer = self.as_user("/api/admin/mvp/offer", OWNER, name="Карта",
                                     category="Дебетовые карты", target_action="Оформить",
                                     payout_rub=1000, hold_days=7)
        self.assertEqual(status, 200, offer)
        self.offer = offer["offer_id"]
        self.assertEqual(self.as_user("/api/admin/mvp/assignment", OWNER,
                                     user_id=ALICE, offer_id=self.offer)[0], 200)
        self.assertEqual(self.as_user("/api/admin/finance/accrue", OWNER,
                                     user_id=ALICE, offer_id=self.offer, amount_rub=1000,
                                     source_reference="accrual.initial")[0], 200)

    def ready(self, uid):
        self.assertEqual(self.as_user("/api/register", uid)[0], 200)
        self.assertEqual(self.as_user("/api/admin/decision", OWNER, user_id=uid,
                                      decision="approve")[0], 200)

    def pay(self, uid=ALICE, amount=1000, reference="transfer.unique.123", actor=OWNER):
        return self.as_user("/api/admin/finance/pay", actor, user_id=uid,
                            amount_rub=amount, payment_reference=reference)

    def test_paid_deducts_available_once_and_retries_are_idempotent(self):
        status, first = self.pay()
        self.assertEqual(status, 200, first)
        self.assertTrue(first["changed"])
        self.assertEqual(first["balances"], {"accrued_rub": 1000, "paid_rub": 1000,
                                               "reserved_rub": 0, "available_rub": 0})
        status, replay = self.pay()
        self.assertEqual(status, 200, replay)
        self.assertFalse(replay["changed"])
        self.assertEqual(replay["withdrawal_id"], first["withdrawal_id"])
        self.assertEqual(self.pay(amount=500)[0], 409)
        self.assertEqual(self.pay(reference="transfer.unique.124")[0], 409)
        self.assertEqual(self.as_user("/api/finance/overview", ALICE)[1]["balances"], first["balances"])
        with db.transaction() as conn:
            rows = conn.execute("SELECT amount_rub,status,payout_details_encrypted FROM finance_withdrawals "
                                "WHERE telegram_id=?", (ALICE,)).fetchall()
            self.assertEqual(len(rows), 1)
            self.assertEqual((rows[0]["amount_rub"], rows[0]["status"],
                              rows[0]["payout_details_encrypted"]), (1000, "paid", ""))

    def test_no_public_requests_or_recipient_details_and_role_guards(self):
        self.assertEqual(self.as_user("/api/finance/withdraw", ALICE, amount_rub=100,
                                      payout_phone="+79000000000", payout_bank="Secret Bank")[0], 410)
        self.assertEqual(self.as_user("/api/admin/finance/payout-details", OWNER,
                                      withdrawal_id="wd_" + "a" * 24)[0], 410)
        self.assertEqual(self.pay(actor=ALICE)[0], 403)
        self.assertEqual(self.post("/api/admin/finance/pay", {"initData": "invalid"})[0], 401)
        self.assertEqual(self.pay(uid=BOB)[0], 409)
        self.assertEqual(self.pay(uid=OWNER)[0], 403)
        self.assertEqual(self.pay(amount=True)[0], 400)
        self.assertEqual(self.pay(reference="x")[0], 400)
        self.assertEqual(self.pay()[0], 200)
        queue = self.as_user("/api/admin/finance/withdrawals", OWNER, status="paid")[1]
        self.assertFalse(queue["withdrawals"][0]["has_payout_details"])
        self.assertNotIn("Secret Bank", str(queue))

    def test_parallel_payment_retries_and_independent_references(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            results = list(pool.map(lambda _: self.pay(), range(5)))
        self.assertEqual([status for status, _ in results], [200] * 5, results)
        self.assertEqual(sum(payload["changed"] for _, payload in results), 1)
        self.assertEqual(len({payload["withdrawal_id"] for _, payload in results}), 1)
        self.assertEqual(self.as_user("/api/finance/overview", ALICE)[1]["balances"]["paid_rub"], 1000)

    def test_explicit_legacy_privacy_purge_preserves_financial_history(self):
        legacy_id = "wd_" + "b" * 24
        with db.transaction() as conn:
            conn.execute("INSERT INTO finance_withdrawals(id,telegram_id,amount_rub,status,"
                         "created_at,updated_at,payout_details_encrypted) "
                         "VALUES(?,?,?,'rejected',1,1,'legacy-recipient-data')",
                         (legacy_id, ALICE, 100))
        self.assertEqual(finance_migrations.purge(), 1)
        with db.transaction() as conn:
            self.assertEqual(conn.execute("SELECT payout_details_encrypted FROM finance_withdrawals "
                                          "WHERE id=?", (legacy_id,)).fetchone()[0], "legacy-recipient-data")
        self.assertEqual(finance_migrations.purge(confirmed_backup=True), 1)
        self.assertEqual(finance_migrations.purge(confirmed_backup=True), 0)
        with db.transaction() as conn:
            row = conn.execute("SELECT status,amount_rub,payout_details_encrypted "
                               "FROM finance_withdrawals WHERE id=?", (legacy_id,)).fetchone()
            self.assertEqual(tuple(row), ("rejected", 100, ""))

    def test_legacy_reserved_requests_prevent_duplicate_payment(self):
        with db.transaction() as conn:
            conn.execute("INSERT INTO finance_withdrawals(id,telegram_id,amount_rub,status,"
                         "created_at,updated_at,payout_details_encrypted) "
                         "VALUES(?,?,?,'pending',1,1,'legacy-encrypted')",
                         ("wd_" + "a" * 24, ALICE, 1000))
        self.assertEqual(self.pay()[0], 409)
        self.assertEqual(self.as_user("/api/admin/finance/decision", OWNER,
                                      withdrawal_id="wd_" + "a" * 24,
                                      decision="paid", payment_reference="legacy.payment.1")[0], 200)
        replay_status, replay = self.as_user("/api/admin/finance/decision", OWNER,
                                             withdrawal_id="wd_" + "a" * 24,
                                             decision="paid", payment_reference="legacy.payment.1")
        self.assertEqual(replay_status, 200)
        self.assertFalse(replay["changed"])
        self.assertEqual(self.pay()[0], 409)
        self.assertEqual(self.as_user("/api/finance/overview", ALICE)[1]["balances"],
                         {"accrued_rub": 1000, "paid_rub": 1000,
                          "reserved_rub": 0, "available_rub": 0})
        with db.transaction() as conn:
            self.assertEqual(conn.execute("SELECT payout_details_encrypted FROM finance_withdrawals "
                                          "WHERE id=?", ("wd_" + "a" * 24,)).fetchone()[0], "")


if __name__ == "__main__":
    unittest.main()
