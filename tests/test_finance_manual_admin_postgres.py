"""Disposable PostgreSQL 17 financial release gates (no SQLite HttpHarness).

Run only against the dedicated local QA cluster on localhost:55477; never
against production. Set PARTNERS_DATABASE_URL to its disposable database URL.
"""
import concurrent.futures
import os
import secrets
import tempfile
import unittest
from urllib.parse import urlparse
from pathlib import Path

from database.postgres import validate_ready
from server import db, finance, finance_migrations


class FinancePostgresReleaseGate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        url = os.environ.get("PARTNERS_DATABASE_URL", "")
        parsed = urlparse(url)
        if (parsed.hostname not in ("127.0.0.1", "localhost")
                or parsed.port != 55477 or parsed.path != "/partners_finance_qa"):
            raise RuntimeError("Refusing non-disposable PG database; expected localhost:55477/partners_finance_qa")
        if not db.postgres_url():
            raise RuntimeError("PostgreSQL connection required")
        validate_ready(url)

    def setUp(self):
        # Fresh IDs and source references per test. Entire database is disposable.
        suffix = 100000 + secrets.randbelow(100000000)
        self.owner, self.referrer, self.lead = 880000 + suffix * 10, 880001 + suffix * 10, 880002 + suffix * 10
        self.offer = f"of_pgfinance_{suffix}"
        self.prefix = f"pgfinance.{suffix}"
        with db.transaction() as conn:
            for uid, role, source, ref in ((self.owner, "owner", None, None),
                                           (self.referrer, "referrer", None, None),
                                           (self.lead, "lead", "referral", self.referrer)):
                conn.execute("INSERT INTO users(id,first_name,role,status,source,referrer_id,"
                             "registered_at,updated_at,internal_id) "
                             "VALUES(?,? ,?,'active',?,?,1,1,?)",
                             (uid, "PG fixture", role, source, ref, uid))
            conn.execute("INSERT INTO manual_offers(id,name,category,target_action,payout_rub,"
                         "hold_days,created_at,updated_at) VALUES(?,'Test','Bank','Complete',1000,7,1,1)",
                         (self.offer,))
            conn.execute("INSERT INTO manual_assignments(telegram_id,offer_id,updated_at) VALUES(?,?,1)",
                         (self.lead, self.offer))
            conn.execute("INSERT INTO finance_accruals(id,telegram_id,offer_id,amount_rub,"
                         "source_reference,confirmed_by,created_at) VALUES(?,?,?,?,?,?,1)",
                         ("ac_pg_" + str(suffix), self.lead, self.offer, 1000,
                          self.prefix + ".accrual", self.owner))

    def payment(self, amount=1000, reference=None):
        return finance.pay(self.owner, self.owner, {"user_id": self.lead, "amount_rub": amount,
                                                    "payment_reference": reference or self.prefix + ".payment"})

    def test_manual_payment_referral_and_concurrent_idempotency(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: self.payment(), range(8)))
        self.assertEqual(sum(r["changed"] for r in results), 1)
        self.assertEqual(len({r["withdrawal_id"] for r in results}), 1)
        self.assertTrue(all(r["balances"]["available_rub"] == 0 for r in results))
        with db.transaction() as conn:
            self.assertEqual(finance._balances(conn, self.lead),
                             {"accrued_rub": 1000, "paid_rub": 1000,
                              "reserved_rub": 0, "available_rub": 0})
            rows = conn.execute("SELECT amount_kopeks FROM referral_rewards WHERE referred_id=?",
                                (self.lead,)).fetchall()
            self.assertEqual([r[0] for r in rows], [15000])
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM finance_withdrawals "
                                          "WHERE telegram_id=?", (self.lead,)).fetchone()[0], 1)
        with self.assertRaises(db.Problem) as denied:
            self.payment(1000, self.prefix + ".second-transfer")
        self.assertEqual(denied.exception.code, 409)

    def test_distinct_references_race_only_one_can_spend(self):
        def attempt(i):
            try:
                return ("ok", self.payment(1000, self.prefix + f".race.{i}"))
            except db.Problem as error:
                return (error.code, None)
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(attempt, range(8)))
        self.assertEqual(sum(status == "ok" for status, _ in results), 1)
        self.assertEqual(sum(status == 409 for status, _ in results), 7)
        with db.transaction() as conn:
            self.assertEqual(finance._balances(conn, self.lead)["paid_rub"], 1000)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM referral_rewards "
                                          "WHERE referred_id=?", (self.lead,)).fetchone()[0], 1)

    def test_pg_backup_validation_rejects_non_archive(self):
        with tempfile.TemporaryDirectory() as directory:
            fake = Path(directory) / "fake.dump"
            fake.write_bytes(b"not a restorable PostgreSQL archive")
            with self.assertRaisesRegex(ValueError, "pg_dump custom-format"):
                finance_migrations.verify_backup(fake)

    def test_legacy_paid_reference_conflict_cannot_look_successful(self):
        legacy = "wd_" + secrets.token_hex(12)
        with db.transaction() as conn:
            conn.execute("INSERT INTO finance_withdrawals(id,telegram_id,amount_rub,status,"
                         "payment_reference,created_at,updated_at,payout_details_encrypted) "
                         "VALUES(?,?,1000,'paid',?,1,1,'legacy-recipient-data')",
                         (legacy, self.lead, self.prefix + ".payment"))
        with self.assertRaises(db.Problem) as denied:
            self.payment()
        self.assertEqual(denied.exception.code, 409)
        with db.transaction() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM finance_withdrawals "
                                          "WHERE telegram_id=?", (self.lead,)).fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM referral_rewards "
                                          "WHERE referred_id=?", (self.lead,)).fetchone()[0], 0)

    def test_pending_to_paid_and_legacy_recipient_scrub(self):
        legacy = "wd_" + secrets.token_hex(12)
        with db.transaction() as conn:
            conn.execute("INSERT INTO finance_withdrawals(id,telegram_id,amount_rub,status,"
                         "created_at,updated_at,payout_details_encrypted) "
                         "VALUES(?,?,1000,'pending',1,1,'legacy-secret')", (legacy, self.lead))
        with self.assertRaises(db.Problem) as denied:
            self.payment()
        self.assertEqual(denied.exception.code, 409)
        result = finance.decide(self.owner, self.owner, {"withdrawal_id": legacy,
                            "decision": "paid", "payment_reference": self.prefix + ".legacy"})
        self.assertTrue(result["changed"])
        self.assertEqual(result["balances"]["paid_rub"], 1000)
        self.assertFalse(finance.decide(self.owner, self.owner, {"withdrawal_id": legacy,
                            "decision": "paid", "payment_reference": self.prefix + ".legacy"})["changed"])
        with db.transaction() as conn:
            self.assertEqual(conn.execute("SELECT payout_details_encrypted FROM finance_withdrawals "
                                          "WHERE id=?", (legacy,)).fetchone()[0], "")
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM referral_rewards "
                                          "WHERE referred_id=?", (self.lead,)).fetchone()[0], 1)

    def test_dry_run_and_explicit_purge_preserve_ledger(self):
        legacy = "wd_" + secrets.token_hex(12)
        with db.transaction() as conn:
            conn.execute("INSERT INTO finance_withdrawals(id,telegram_id,amount_rub,status,"
                         "created_at,updated_at,payout_details_encrypted) "
                         "VALUES(?,?,250,'rejected',1,1,'legacy-for-backup')", (legacy, self.lead))
        before = finance_migrations.purge()
        self.assertGreaterEqual(before, 1)
        with db.transaction() as conn:
            self.assertEqual(conn.execute("SELECT payout_details_encrypted FROM finance_withdrawals "
                                          "WHERE id=?", (legacy,)).fetchone()[0], "legacy-for-backup")
        # Destructive scrub is exercised in the disposable cluster only.
        self.assertGreaterEqual(finance_migrations.purge(confirmed_backup=True), 1)
        self.assertEqual(finance_migrations.purge(), 0)
        with db.transaction() as conn:
            row = conn.execute("SELECT status,amount_rub,payout_details_encrypted "
                               "FROM finance_withdrawals WHERE id=?", (legacy,)).fetchone()
            self.assertEqual(tuple(row), ("rejected", 250, ""))


if __name__ == "__main__":
    unittest.main()
