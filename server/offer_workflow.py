"""Participant-declared intermediate milestones and private final verification.

Never treats a participant declaration as bank attribution, credited or paid.
Screenshots are only retrievable through authenticated, scoped POST endpoints.
"""
import base64
import binascii
import io
import json
import re
import secrets
import time

from server import db, mvp
from server.profile import _cipher

EVENT_ID = re.compile(r"^evt_[0-9a-f]{24}$")
IMAGE_DATA = re.compile(r"^data:image/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$")
MAX_FILE_BYTES = 10_000_000
MAX_EVENTS_PAGE = 100


def is_mfo(category):
    return any(token in str(category or "").lower().replace("ё", "е")
               for token in ("мфо", "микрозайм", "микрокредит"))


def schema(conn):
    if db.postgres_url():
        return
    conn.execute("""CREATE TABLE IF NOT EXISTS manual_offer_events (
      id TEXT PRIMARY KEY,
      telegram_id INTEGER NOT NULL REFERENCES users(id),
      offer_id TEXT NOT NULL REFERENCES manual_offers(id),
      kind TEXT NOT NULL CHECK(kind IN ('stage','mfo_request')),
      lead_stage TEXT NOT NULL DEFAULT '',
      proof_url TEXT NOT NULL DEFAULT '',
      evidence_data BLOB, evidence_type TEXT NOT NULL DEFAULT '',
      review_status TEXT NOT NULL DEFAULT 'pending',
      review_note TEXT NOT NULL DEFAULT '',
      reviewed_by INTEGER REFERENCES users(id),
      created_at INTEGER NOT NULL, reviewed_at INTEGER
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS ix_manual_offer_events_user "
                 "ON manual_offer_events(telegram_id,created_at)")
    conn.execute("CREATE INDEX IF NOT EXISTS ix_manual_offer_events_review "
                 "ON manual_offer_events(review_status,created_at)")


def _screenshot(data):
    """Decode binary evidence, keeping legacy screenshots backward compatible."""
    if data is None:
        return None, ""
    if isinstance(data, str):
        match = IMAGE_DATA.fullmatch(data)
        if not match:
            raise db.Problem(400, "Некорректный скриншот")
        encoded, name = match.group(1), "screenshot.webp"
    elif isinstance(data, dict):
        encoded, name = data.get("data"), data.get("name")
        if not isinstance(name, str) or not 1 <= len(name) <= 160 or any(
            ch in name for ch in "\\/:\x00\r\n"
        ):
            raise db.Problem(400, "Некорректное имя файла")
    else:
        raise db.Problem(400, "Некорректный файл")
    if not isinstance(encoded, str) or not 4 <= len(encoded) <= (MAX_FILE_BYTES + 2) // 3 * 4:
        raise db.Problem(400, "Максимальный размер файла — 10 МБ")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise db.Problem(400, "Некорректный файл") from None
    if not 1 <= len(raw) <= MAX_FILE_BYTES:
        raise db.Problem(400, "Максимальный размер файла — 10 МБ")
    # MIME is derived from bytes, never trusted from a client-supplied filename.
    mime = ("image/png" if raw.startswith(b"\x89PNG\r\n\x1a\n") else
            "image/jpeg" if raw.startswith(b"\xff\xd8\xff") else
            "image/webp" if raw.startswith(b"RIFF") and raw[8:12] == b"WEBP" else
            "image/gif" if raw.startswith((b"GIF87a", b"GIF89a")) else
            "application/pdf" if raw.startswith(b"%PDF-") else
            "application/octet-stream")
    return raw, json.dumps({"name": name, "mime": mime, "storage": "plain"}, ensure_ascii=False)


def _public(row):
    info = _file_info(row["evidence_type"])
    return {"id": row["id"], "offer_id": row["offer_id"], "kind": row["kind"],
            "lead_stage": row["lead_stage"], "proof_url": row["proof_url"],
            "has_screenshot": row["evidence_data"] is not None,
            "file_name": info["name"] if row["evidence_data"] is not None else "",
            "file_mime": info["mime"] if row["evidence_data"] is not None else "",
            "review_status": row["review_status"], "review_note": row["review_note"],
            "created_at": row["created_at"], "reviewed_at": row["reviewed_at"]}


def _file_info(value):
    try:
        info = json.loads(value)
        if isinstance(info, dict) and isinstance(info.get("name"), str):
            return {"name": info["name"], "mime": info.get("mime", "application/octet-stream")}
    except (ValueError, TypeError):
        pass
    return {"name": "screenshot.webp", "mime": "image/webp"}


def _assignment(conn, actor, offer_id):
    if not isinstance(offer_id, str) or not mvp.OFFER_ID.fullmatch(offer_id):
        raise db.Problem(400, "Некорректный оффер")
    user = db.get_user(conn, actor)
    if not user or user["status"] != "active" or user["role"] not in ("lead", "referrer"):
        raise db.Problem(403, "Только подтверждённый участник может отправить результат")
    row = conn.execute("SELECT o.*,a.stage FROM manual_assignments a "
                       "JOIN manual_offers o ON o.id=a.offer_id "
                       "WHERE a.telegram_id=? AND a.offer_id=?", (actor, offer_id)).fetchone()
    if row is None:
        published = conn.execute("SELECT category FROM manual_offers WHERE id=? AND active=1 AND deleted_at=0",
                                 (offer_id,)).fetchone()
        if published and is_mfo(published["category"]):
            raise db.Problem(403, "Сначала запросите и получите одобрение МФО")
        raise db.Problem(409, "Сначала возьмите оффер в работу")
    if not row["active"] or row["deleted_at"]:
        raise db.Problem(409, "Оффер отключён")
    if row["stage"] in ("completed", "rejected"):
        raise db.Problem(409, "Назначение закрыто администратором")
    if is_mfo(row["category"]) and not mfo_approved(conn, actor, offer_id):
        raise db.Problem(403, "Сначала запросите и получите одобрение МФО")
    if row["stage"] == "assigned":
        raise db.Problem(409, "Сначала нажмите «Взять в работу»")
    return row, user


def mfo_approved(conn, actor, offer_id):
    row = conn.execute("SELECT 1 FROM manual_offer_events WHERE telegram_id=? AND offer_id=? "
                       "AND kind='mfo_request' AND review_status='approved' LIMIT 1",
                       (actor, offer_id)).fetchone()
    return row is not None


def send(actor, owner_id, data):
    offer_id = data.get("offer_id")
    kind = data.get("kind")
    if kind not in ("stage", "mfo_request"):
        raise db.Problem(400, "Некорректный тип отправки")
    stage = data.get("lead_stage", "")
    if kind == "mfo_request":
        if stage not in ("", None) or data.get("proof_url") or data.get("file") or data.get("screenshot"):
            raise db.Problem(400, "Запрос МФО не требует подтверждений")
        stage, link, screenshot, evidence_type = "", "", None, ""
    else:
        if not isinstance(stage, str) or stage not in mvp.LEAD_STAGE_LABELS:
            raise db.Problem(400, "Некорректный этап")
        raw_url = data.get("proof_url", "")
        if not isinstance(raw_url, str):
            raise db.Problem(400, "Некорректная ссылка подтверждения")
        link = mvp._url(raw_url)
        screenshot, evidence_type = _screenshot(data.get("file", data.get("screenshot")))
    db.initialize()
    with db.transaction() as conn:
        mvp.schema(conn)
        schema(conn)
        if kind == "mfo_request":
            if not isinstance(offer_id, str) or not mvp.OFFER_ID.fullmatch(offer_id):
                raise db.Problem(400, "Некорректный оффер")
            user = db.get_user(conn, actor)
            if not user or user["status"] != "active" or user["role"] not in ("lead", "referrer"):
                raise db.Problem(403, "Запрос доступен только подтверждённому участнику")
            offer = conn.execute("SELECT id,category,name FROM manual_offers WHERE id=? AND active=1 AND deleted_at=0",
                                 (offer_id,)).fetchone()
            if not offer:
                raise db.Problem(404, "Оффер недоступен")
            if not is_mfo(offer["category"]):
                raise db.Problem(400, "Запрос доступен только для МФО")
            if mfo_approved(conn, actor, offer_id):
                raise db.Problem(409, "МФО уже согласован")
            if conn.execute("SELECT 1 FROM manual_offer_events WHERE telegram_id=? AND offer_id=? "
                            "AND kind='mfo_request' AND review_status='pending' LIMIT 1",
                            (actor, offer_id)).fetchone():
                raise db.Problem(409, "Запрос МФО уже на рассмотрении")
            now = int(time.time())
            event_id = "evt_" + secrets.token_hex(12)
            # A request is NOT permission to start; the assignment stays
            # 'assigned' until an administrator explicitly approves.
            conn.execute("INSERT INTO manual_assignments(telegram_id,offer_id,stage,note,updated_at) "
                         "VALUES(?,?,'assigned','',?) ON CONFLICT(telegram_id,offer_id) DO NOTHING",
                         (actor, offer_id, now))
            conn.execute("INSERT INTO manual_offer_events(id,telegram_id,offer_id,kind,lead_stage,proof_url,"
                         "evidence_data,evidence_type,review_status,created_at) "
                         "VALUES(?,?,?,'mfo_request','','',NULL,'','pending',?)",
                         (event_id, actor, offer_id, now))
            db.audit(conn, actor, "manual_mfo_access_requested", actor, "offer=" + offer_id)
            db.enqueue(conn, "mfo_request:" + event_id, owner_id,
                       "The Affiliates Partners\nЗапрос доступа к МФО.\n"
                       "ID участника: " + str(user["internal_id"]) + "\nОффер: " + offer["name"][:90])
            return {"event": {"id": event_id, "kind": kind, "lead_stage": "",
                              "review_status": "pending"}, "created": True}
        offer, user = _assignment(conn, actor, offer_id)
        allowed = json.loads(offer["lead_stages"])
        if stage not in allowed:
            raise db.Problem(400, "Этот этап не включён для оффера")
        if stage == allowed[-1]:
            # Only the administrator may mark the final milestone completed.
            # Disallow a forged direct POST, including for single-stage offers.
            raise db.Problem(403, "Финальный результат согласуется лично с администратором")
        if is_mfo(offer["category"]) and not mfo_approved(conn, actor, offer_id):
            raise db.Problem(403, "Сначала запросите и получите одобрение МФО")
        pending = conn.execute("SELECT 1 FROM manual_offer_events WHERE telegram_id=? AND offer_id=? "
                               "AND kind='stage' AND review_status='pending' LIMIT 1",
                               (actor, offer_id)).fetchone()
        if pending:
            raise db.Problem(409, "Предыдущая отправка ещё на рассмотрении")
        recorded = conn.execute("SELECT 1 FROM manual_offer_events WHERE telegram_id=? AND offer_id=? "
                                "AND kind='stage' AND lead_stage=? AND review_status IN ('reported','approved') LIMIT 1",
                                (actor, offer_id, stage)).fetchone()
        if recorded:
            raise db.Problem(409, "Этап уже отмечен")
        before = {item["lead_stage"] for item in conn.execute(
            "SELECT lead_stage FROM manual_offer_events WHERE telegram_id=? AND offer_id=? "
            "AND kind='stage' AND review_status IN ('reported','approved')",
            (actor, offer_id)).fetchall()}
        next_allowed = next((code for code in allowed[:-1] if code not in before), None)
        if stage != next_allowed:
            raise db.Problem(409, "Сначала отметьте предыдущий этап")
        event_id = "evt_" + secrets.token_hex(12)
        now = int(time.time())
        conn.execute("INSERT INTO manual_offer_events(id,telegram_id,offer_id,kind,lead_stage,proof_url,"
                     "evidence_data,evidence_type,review_status,created_at) VALUES(?,?,?,?,?,?,?,?,'reported',?)",
                     (event_id, actor, offer_id, kind, stage, link, screenshot, evidence_type, now))
        recorded_stages = {item["lead_stage"] for item in conn.execute(
            "SELECT lead_stage FROM manual_offer_events WHERE telegram_id=? AND offer_id=? "
            "AND kind='stage' AND review_status IN ('reported','approved')",
            (actor, offer_id)).fetchall()}
        ready_for_chat = all(code in recorded_stages for code in allowed[:-1])
        # 'submitted' now means all intermediate stages have been reported and
        # the final result awaits PERSONAL operator verification in Telegram.
        # This is NOT a paid/credited status and never creates finance entries.
        next_stage = "submitted" if ready_for_chat else "in_progress"
        conn.execute("UPDATE manual_assignments SET stage=?,updated_at=? WHERE telegram_id=? AND offer_id=?",
                     (next_stage, now, actor, offer_id))
        db.audit(conn, actor, "manual_offer_stage_reported", actor,
                 "offer=" + offer_id + ";stage=" + stage)
        return {"event": {"id": event_id, "kind": kind, "lead_stage": stage,
                          "review_status": "reported"}, "created": True,
                "awaiting_admin_confirmation": ready_for_chat}


def my_events(actor, owner_id, data):
    offer_id = data.get("offer_id")
    if offer_id is not None and (not isinstance(offer_id, str) or not mvp.OFFER_ID.fullmatch(offer_id)):
        raise db.Problem(400, "Некорректный оффер")
    db.initialize()
    with db.transaction() as conn:
        schema(conn)
        user = db.get_user(conn, actor)
        if not user or user["status"] != "active":
            raise db.Problem(403, "Нет доступа")
        condition = "AND e.offer_id=? " if offer_id else ""
        params = (actor, offer_id, MAX_EVENTS_PAGE) if offer_id else (actor, MAX_EVENTS_PAGE)
        rows = conn.execute("SELECT e.*,o.name AS offer_name FROM manual_offer_events e "
                            "JOIN manual_offers o ON o.id=e.offer_id "
                            "WHERE e.telegram_id=? " + condition +
                            "ORDER BY e.created_at DESC,e.id DESC LIMIT ?", params).fetchall()
        return {"events": [{**_public(row), "offer_name": row["offer_name"]} for row in rows]}


def admin_queue(actor, owner_id, data):
    status = data.get("status", "pending")
    if status not in ("pending", "approved", "rejected", "all"):
        raise db.Problem(400, "Некорректный фильтр")
    db.initialize()
    with db.transaction() as conn:
        staff = db.require_staff(conn, actor, owner_id)
        schema(conn)
        conditions = []
        params = []
        # Operational reviews are global for owner, admin and staff. Evidence
        # retrieval and decisions still require an authenticated staff role.
        if status != "all":
            conditions.append("e.review_status=?")
            params.append(status)
        where = "WHERE " + " AND ".join(conditions) if conditions else ""
        rows = conn.execute("SELECT e.*,u.internal_id,o.name AS offer_name FROM manual_offer_events e "
                            "JOIN users u ON u.id=e.telegram_id "
                            "JOIN manual_offers o ON o.id=e.offer_id " + where +
                            " ORDER BY e.created_at DESC,e.id DESC LIMIT 100", tuple(params)).fetchall()
        return {"events": [{**_public(row), "user_id": row["telegram_id"],
                            "display_id": "L-" + str(row["internal_id"]).zfill(6),
                            "offer_name": row["offer_name"]} for row in rows]}


def review(actor, owner_id, data):
    event_id = data.get("event_id")
    decision = data.get("decision")
    note = data.get("note", "")
    if not isinstance(event_id, str) or not EVENT_ID.fullmatch(event_id):
        raise db.Problem(400, "Некорректное подтверждение")
    if decision not in ("approve", "reject") or not isinstance(note, str) or len(note) > 300:
        raise db.Problem(400, "Некорректное решение")
    note = note.strip()
    if decision == "reject" and not note:
        raise db.Problem(400, "Укажите причину отклонения")
    db.initialize()
    with db.transaction() as conn:
        staff = db.require_staff(conn, actor, owner_id)
        schema(conn)
        event = conn.execute("SELECT * FROM manual_offer_events WHERE id=?", (event_id,)).fetchone()
        if event is None:
            raise db.Problem(404, "Результат не найден")
        target = db.get_user(conn, event["telegram_id"])
        db.permitted_target(conn, staff, target)
        if event["review_status"] != "pending":
            raise db.Problem(409, "Решение уже принято")
        if target["status"] != "active":
            raise db.Problem(409, "Аккаунт участника неактивен")
        assignment = conn.execute("SELECT a.stage,o.active FROM manual_assignments a "
                                  "JOIN manual_offers o ON o.id=a.offer_id "
                                  "WHERE a.telegram_id=? AND a.offer_id=?",
                                  (event["telegram_id"], event["offer_id"])).fetchone()
        if assignment is None:
            raise db.Problem(409, "Назначение удалено")
        if not assignment["active"]:
            raise db.Problem(409, "Оффер отключён")
        if assignment["stage"] in ("completed", "rejected"):
            raise db.Problem(409, "Назначение закрыто")
        now = int(time.time())
        outcome = "approved" if decision == "approve" else "rejected"
        conn.execute("UPDATE manual_offer_events SET review_status=?,review_note=?,reviewed_by=?,reviewed_at=? "
                     "WHERE id=? AND review_status='pending'",
                     (outcome, note, actor, now, event_id))
        if outcome == "approved":
            # A lead's evidence is NOT bank confirmation; never set completed.
            next_stage = "in_progress" if event["kind"] == "mfo_request" else "submitted"
            if event["kind"] == "stage":
                category_and_stages = conn.execute(
                    "SELECT category,lead_stages FROM manual_offers WHERE id=?",
                    (event["offer_id"],)).fetchone()
                if category_and_stages and not is_mfo(category_and_stages["category"]):
                    steps = json.loads(category_and_stages["lead_stages"])
                    passed = {r["lead_stage"] for r in conn.execute(
                        "SELECT lead_stage FROM manual_offer_events "
                        "WHERE telegram_id=? AND offer_id=? AND kind='stage' "
                        "AND review_status='approved'",
                        (event["telegram_id"], event["offer_id"])).fetchall()}
                    next_stage = "submitted" if all(step in passed for step in steps) else "in_progress"
            conn.execute("UPDATE manual_assignments SET stage=?,updated_at=? "
                         "WHERE telegram_id=? AND offer_id=?",
                         (next_stage, now, event["telegram_id"], event["offer_id"]))
        elif event["kind"] == "stage":
            category = conn.execute("SELECT category FROM manual_offers WHERE id=?",
                                    (event["offer_id"],)).fetchone()
            if category and not is_mfo(category["category"]):
                conn.execute("UPDATE manual_assignments SET stage='in_progress',updated_at=? "
                             "WHERE telegram_id=? AND offer_id=?",
                             (now, event["telegram_id"], event["offer_id"]))
        db.audit(conn, actor, "manual_offer_event_reviewed", event["telegram_id"],
                 "offer=" + event["offer_id"] + ";outcome=" + outcome + ";event=" + event_id)
        db.enqueue(conn, "offer_event_review:" + event_id, event["telegram_id"],
                   "The Affiliates Partners\n" +
                   ("Ваш запрос по офферу одобрен." if outcome == "approved"
                    else "Результат по офферу отклонён.") +
                   ("\nКомментарий: " + note if note else ""))
        return {"changed": True, "review_status": outcome, "event_id": event_id}


def evidence(actor, owner_id, data):
    event_id = data.get("event_id")
    if not isinstance(event_id, str) or not EVENT_ID.fullmatch(event_id):
        raise db.Problem(400, "Некорректный файл")
    db.initialize()
    with db.transaction() as conn:
        staff = db.require_staff(conn, actor, owner_id)
        schema(conn)
        row = conn.execute("SELECT telegram_id,evidence_data,evidence_type FROM manual_offer_events WHERE id=?",
                           (event_id,)).fetchone()
        if row is None or row["evidence_data"] is None:
            raise db.Problem(404, "Скриншот отсутствует")
        db.permitted_target(conn, staff, db.get_user(conn, row["telegram_id"]))
        return _evidence_payload(row)


def own_evidence(actor, owner_id, data):
    """Only the submitting active participant can retrieve their own file."""
    event_id = data.get("event_id")
    if not isinstance(event_id, str) or not EVENT_ID.fullmatch(event_id):
        raise db.Problem(400, "Некорректный файл")
    db.initialize()
    with db.transaction() as conn:
        user = db.get_user(conn, actor)
        if not user or user["status"] != "active" or user["role"] not in ("lead", "referrer"):
            raise db.Problem(403, "Нет доступа")
        row = conn.execute(
            "SELECT evidence_data,evidence_type FROM manual_offer_events "
            "WHERE id=? AND telegram_id=?", (event_id, actor)).fetchone()
        if row is None or row["evidence_data"] is None:
            raise db.Problem(404, "Файл недоступен")
        return _evidence_payload(row)


def _evidence_payload(row):
    raw = bytes(row["evidence_data"])
    # Older evidence was Fernet-encrypted. The explicit storage marker avoids
    # guessing from arbitrary bytes and preserves encrypted historical files.
    try:
        metadata = json.loads(row["evidence_type"])
    except (ValueError, TypeError):
        metadata = None
    if not isinstance(metadata, dict) or metadata.get("storage") != "plain":
        try:
            from cryptography.fernet import InvalidToken
            raw = _cipher().decrypt(raw)
        except InvalidToken:
            raise db.Problem(503, "Не удалось расшифровать подтверждение") from None
    return {**_file_info(row["evidence_type"]), "data": base64.b64encode(raw).decode("ascii")}
