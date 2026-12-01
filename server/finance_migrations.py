"""One-time removal of legacy encrypted SBP details after a verified DB backup.

Run with the same database configuration as the application, after stopping
writers and producing a restorable backup. The command intentionally refuses
to erase data without an explicit existing backup file and confirmation.

    python -m server.finance_migrations --backup PATH --purge

Without --purge it only counts legacy rows. Backups must be managed separately
for SQLite/PostgreSQL and retained according to the operator's policy.
"""
import argparse
import shutil
import sqlite3
import subprocess
from pathlib import Path

from server import db, finance


def verify_backup(path, *, pg_restore=None):
    """Reject non-backups before any destructive cleanup.

    PostgreSQL archives must pass pg_restore's catalog parser; the operator
    additionally confirms an actual restore test. SQLite copies must pass the
    database integrity check and contain the original finance table.
    """
    backup = Path(path).resolve()
    if not backup.is_file() or backup.stat().st_size == 0:
        raise ValueError("Backup file is missing or empty")
    if db.postgres_url():
        with backup.open("rb") as stream:
            if stream.read(5) != b"PGDMP":
                raise ValueError("PostgreSQL backup must be a pg_dump custom-format archive")
        executable = (pg_restore or shutil.which("pg_restore")
                      or (r"C:\Program Files\PostgreSQL\17\bin\pg_restore.exe"
                          if Path(r"C:\Program Files\PostgreSQL\17\bin\pg_restore.exe").is_file() else None))
        if not executable:
            raise ValueError("pg_restore is required for archive validation")
        result = subprocess.run([executable, "--list", str(backup)],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, timeout=30, check=False)
        if result.returncode or "finance_withdrawals" not in result.stdout:
            raise ValueError("PostgreSQL backup catalog is invalid or missing finance_withdrawals")
    else:
        with sqlite3.connect(backup.as_uri() + "?mode=ro", uri=True) as conn:
            if conn.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise ValueError("SQLite backup failed integrity check")
            if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' "
                                "AND name='finance_withdrawals'").fetchone():
                raise ValueError("SQLite backup lacks finance_withdrawals")
    return backup


def purge(*, confirmed_backup=False):
    db.initialize()
    with db.transaction() as conn:
        finance.schema(conn)
        count = int(conn.execute("SELECT COUNT(*) FROM finance_withdrawals "
                                 "WHERE payout_details_encrypted!=''").fetchone()[0])
        if confirmed_backup and count:
            conn.execute("UPDATE finance_withdrawals SET payout_details_encrypted='' "
                         "WHERE payout_details_encrypted!=''")
        return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backup", help="path to an independently restored and verified backup")
    parser.add_argument("--purge", action="store_true", help="erase legacy recipient data after backup")
    args = parser.parse_args()
    if args.purge:
        if not args.backup:
            parser.error("--purge requires --backup")
        try:
            verify_backup(args.backup)
        except (ValueError, sqlite3.DatabaseError, OSError, subprocess.TimeoutExpired) as error:
            parser.error(f"backup validation failed: {error}")
        answer = input("Backup restored/tested and application writers stopped? Type PURGE to continue: ")
        if answer != "PURGE":
            parser.error("cancelled")
    count = purge(confirmed_backup=args.purge)
    print(f"Legacy rows {'purged' if args.purge else 'awaiting purge'}: {count}")


if __name__ == "__main__":
    main()
