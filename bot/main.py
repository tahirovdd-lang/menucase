import json
import logging
import os
import re
import time
from base64 import b64encode
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Thread
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from bot.hub_metrics import BotMetrics


LOGGER = logging.getLogger("menucase")
MENUCASE_SITE_URL = os.getenv("MENUCASE_SITE_URL", "").strip().rstrip("/")
REGISTRATION_API = os.getenv("MENUCASE_INTERNAL_API", "").strip() or (MENUCASE_SITE_URL + "/api/registration-bot" if MENUCASE_SITE_URL else "")


class TelegramError(Exception):
    def __init__(self, status, retry_after=0, description=''):
        self.status = status
        self.retry_after = retry_after
        self.description = description


def telegram(token, method, payload):
    request = Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urlopen(request, timeout=40) as response:
            result = json.load(response)
    except HTTPError as error:
        with error:
            result = json.load(error)
    if not result.get("ok"):
        raise TelegramError(
            result.get("error_code"), result.get("parameters", {}).get("retry_after", 0),
            str(result.get("description", "")),
        )
    return result["result"]


def start_reply(message):
    text = message.get("text", "")
    command = text.split(maxsplit=1)[0].split("@", 1)[0] if text.strip() else ""
    if message.get("chat", {}).get("type") != "private" or command != "/start":
        return None
    return {
        "chat_id": message["chat"]["id"],
        "text": "Чтобы получить код для входа, начните вход через Telegram в кабинете MenuCase. Если бот открылся без кода, отправьте команду целиком из подсказки «Бот ответил без кода?».",
    }


def registration_key():
    directory = Path(os.getenv("MENUCASE_DATA_DIR", "/app/data"))
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "menucase-registration.key"
    try:
        return Ed25519PrivateKey.from_private_bytes(path.read_bytes())
    except FileNotFoundError:
        key = Ed25519PrivateKey.generate()
        with NamedTemporaryFile(dir=directory, delete=False) as temporary:
            temp_path = Path(temporary.name)
            try:
                temporary.write(key.private_bytes_raw())
                temporary.flush()
                os.fsync(temporary.fileno())
                try:
                    os.link(temp_path, path)
                except FileExistsError:
                    return Ed25519PrivateKey.from_private_bytes(path.read_bytes())
            finally:
                temp_path.unlink()
        return key


def registration_request(key, payload):
    timestamp = str(int(time.time()))
    body = json.dumps(payload, separators=(",", ":")).encode()
    signed = b"MenuCase registration v1\n" + timestamp.encode() + b"\n" + body
    signature = b64encode(key.sign(signed)).decode()
    request = Request(
        REGISTRATION_API,
        data=body,
        headers={
            "Content-Type": "application/json",
            "User-Agent": "MenuCase-Bot/1.0",
            "Accept": "application/json",
            "X-MenuCase-Time": timestamp,
            "X-MenuCase-Signature": signature,
        },
    )
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def notify_registrations(token, key):
    cursor = None
    pending_ack = None
    last_error = None
    while True:
        try:
            if pending_ack:
                try:
                    registration_request(key, pending_ack)
                except HTTPError as error:
                    if error.code != 409:
                        raise
                pending_ack = None
            result = registration_request(key, {"action": "poll", "cursor": cursor})
            cursor = result["cursor"]
            notice = result["notice"]
            last_error = None
            if not notice:
                if cursor is None:
                    time.sleep(20)
                continue
            status = "sent"
            try:
                telegram(token, "sendMessage", {
                    "chat_id": notice["chatId"],
                    "text": notice["text"],
                })
            except TelegramError as error:
                LOGGER.warning("Telegram отклонил уведомление: %s", error.status)
                status = "failed"
            pending_ack = {
                "action": "ack", "slug": notice["slug"],
                "lease": notice["lease"], "status": status,
            }
        except (URLError, TimeoutError, ValueError) as error:
            cursor = None
            label = getattr(error, "code", type(error).__name__)
            if label != last_error:
                LOGGER.warning("Регистрации MenuCase: подключение временно недоступно (%s)", label)
                last_error = label
            time.sleep(20)


def login_reply(message, key):
    chat = message.get("chat", {})
    sender = message.get("from", {})
    text = message.get("text", "")
    match = re.fullmatch(r"/start(?:@[A-Za-z0-9_]+)? mc_([a-f0-9]{32})", text.strip())
    if chat.get("type") != "private" or not match or chat.get("id") != sender.get("id"):
        return start_reply(message)
    try:
        result = registration_request(key, {
            "action": "login", "id": match.group(1), "telegramId": str(sender["id"]),
        })
        reply = f"Код входа в MenuCase: {result['code']}\nВведите его на сайте. Никому не пересылайте код."
    except HTTPError as error:
        if error.code in {409, 410}:
            reply = "Запрос уже использован или истёк. Получите новый код на сайте."
        else:
            reply = "Вход через Telegram временно недоступен. Попробуйте позже."
    except (URLError, TimeoutError, ValueError):
        reply = "Сайт временно недоступен. Попробуйте ещё раз."
    return {"chat_id": chat["id"], "text": reply}


ORDER_ACTIONS = {
    "preparing": "Принять заказ", "ready": "Заказ готов", "delivering": "Передан в доставку",
    "completed": "Выполнен", "cancelled": "Отклонить / отменить",
}
ORDER_STATUSES = {"new": "Новый", "preparing": "Готовится", "ready": "Готов",
                  "delivering": "В доставке", "completed": "Выполнен", "cancelled": "Отменён"}


def order_keyboard(slug, order_id, actions):
    rows = [[{"text": ORDER_ACTIONS[action], "callback_data": f"ord:{order_id}:{action}"}]
            for action in actions if action in ORDER_ACTIONS]
    rows.append([{"text": "Открыть заказы в кабинете",
                  "url": MENUCASE_SITE_URL + "/admin?venue=" + slug + "&section=orders"}])
    return {"inline_keyboard": rows}


def notify_orders(token, key):
    pending_ack = None
    last_error = None
    while True:
        try:
            if pending_ack:
                try:
                    registration_request(key, pending_ack)
                except HTTPError as error:
                    if error.code != 409:
                        raise
                pending_ack = None
            notice = registration_request(key, {"action": "order-poll"}).get("notice")
            last_error = None
            if not notice:
                time.sleep(5)
                continue
            status = "sent"
            try:
                telegram(token, "sendMessage", {
                    "chat_id": notice["chatId"], "text": notice["text"],
                    "reply_markup": order_keyboard(notice["slug"], notice["id"], notice["actions"]),
                })
            except TelegramError as error:
                LOGGER.warning("MenuCase заказы: Telegram отклонил уведомление (%s)", error.status)
                status = "failed"
                if error.retry_after:
                    time.sleep(error.retry_after)
            pending_ack = {"action": "order-ack", "slug": notice["slug"], "id": notice["id"],
                           "lease": notice["lease"], "status": status}
        except (URLError, TimeoutError, ValueError) as error:
            label = getattr(error, "code", type(error).__name__)
            if label != last_error:
                LOGGER.warning("MenuCase заказы: временная ошибка (%s)", label)
                last_error = label
            time.sleep(10)


def order_reply(message, key, token):
    text = message.get("text", "").strip()
    chat, sender = message.get("chat", {}), message.get("from", {})
    connect = re.fullmatch(r"/(?:start|connect)(?:@[A-Za-z0-9_]+)? (ordlink_[a-f0-9]{32})", text)
    if connect:
        if not sender.get("id") or sender.get("is_bot"):
            return None
        reply = {"chat_id": chat["id"]}
        try:
            if chat.get("type") != "private":
                member = telegram(token, "getChatMember", {"chat_id": chat["id"], "user_id": sender["id"]})
                if member.get("status") not in ("creator", "administrator"):
                    reply["text"] = "Подключить чат может только администратор этой группы."
                    return reply
            result = registration_request(key, {"action": "order-link", "code": connect.group(1),
                "chatId": str(chat["id"]), "telegramId": str(sender["id"]),
                "chatTitle": chat.get("title") or sender.get("first_name") or "Telegram"})
            reply["text"] = "Чат подключён к заказам ресторана: " + result["name"]
        except (HTTPError, TelegramError, URLError, TimeoutError, ValueError):
            reply["text"] = "Не удалось подключить чат. Проверьте права и создайте новую ссылку в кабинете."
        return reply
    match = re.fullmatch(r"/start(?:@[A-Za-z0-9_]+)? ([a-z0-9][a-z0-9-]{0,47})", text)
    if chat.get("type") != "private" or not match:
        return None
    slug = match.group(1)
    try:
        result = registration_request(key, {"action": "order-menu", "slug": slug})
        return {"chat_id": chat["id"], "text": result["name"] + "\nОткройте меню ресторана.",
                "reply_markup": {"inline_keyboard": [[{"text": "Открыть меню", "url": MENUCASE_SITE_URL + "/r/" + slug}]]}}
    except (HTTPError, URLError, TimeoutError, ValueError):
        return {"chat_id": chat["id"], "text": "Меню ресторана временно недоступно."}


def order_callback(query, key, token):
    match = re.fullmatch(r"ord:([a-f0-9]{32}):([a-z]+)", query.get("data", ""))
    if not match:
        return
    message, sender = query.get("message", {}), query.get("from", {})
    chat = message.get("chat", {})
    answer = "Не удалось изменить статус. Проверьте заказ в кабинете."
    try:
        if not chat.get("id") or not sender.get("id"):
            raise ValueError("Missing chat")
        result = registration_request(key, {"action": "order-status", "id": match.group(1),
            "status": match.group(2), "chatId": str(chat["id"]), "telegramId": str(sender["id"])})
        answer = "Заказ №" + result["number"] + ": " + ORDER_STATUSES[result["status"]]
        try:
            original = message.get("text", "")
            text = re.sub(r"^Статус: .*?$", "Статус: " + ORDER_STATUSES[result["status"]], original, count=1, flags=re.M)
            telegram(token, "editMessageText", {"chat_id": chat["id"], "message_id": message["message_id"],
                "text": text, "reply_markup": order_keyboard(result["slug"], match.group(1), result["actions"])})
        except TelegramError:
            pass
    except (HTTPError, URLError, TimeoutError, ValueError):
        pass
    try:
        telegram(token, "answerCallbackQuery", {"callback_query_id": query["id"], "text": answer})
    except TelegramError:
        pass


def run():
    token = (os.getenv("BOT_TOKEN") or os.getenv("TELEGRAM_BOT_TOKEN") or "").strip()
    if not token:
        raise SystemExit("Укажите BOT_TOKEN в настройках BotHost.")
    key = registration_key()
    public_key = b64encode(key.public_key().public_bytes_raw()).decode()
    LOGGER.info("MENUCASE_PUBLIC_KEY=%s", public_key)
    try:
        username = telegram(token, "getMe", {}).get("username")
        if username:
            LOGGER.info("MENUCASE_TELEGRAM_BOT_USERNAME=%s", username)
    except (TelegramError, URLError, TimeoutError, ValueError):
        LOGGER.warning("Не удалось получить имя бота от Telegram.")
    Thread(target=notify_registrations, args=(token, key), daemon=True).start()
    Thread(target=notify_orders, args=(token, key), daemon=True).start()
    metrics = BotMetrics(Path(os.getenv("MENUCASE_DATA_DIR", "/app/data")), key.private_bytes_raw())
    offset = 0
    while True:
        try:
            updates = telegram(token, "getUpdates", {
                "offset": offset, "timeout": 25, "allowed_updates": ["message", "callback_query"],
            })
            for update in updates:
                metrics.record(update)
                if "callback_query" in update:
                    order_callback(update["callback_query"], key, token)
                    offset = update["update_id"] + 1
                    continue
                message = update.get("message", {})
                reply = order_reply(message, key, token) or login_reply(message, key)
                if reply:
                    try:
                        telegram(token, "sendMessage", reply)
                    except TelegramError as error:
                        if error.status not in {400, 403}:
                            raise
                        LOGGER.warning("Telegram отклонил ответ: %s", error.status)
                offset = update["update_id"] + 1
        except TelegramError as error:
            if error.status in {401, 404}:
                raise SystemExit("Telegram отклонил токен бота.") from None
            if error.status == 409:
                reason = error.description.lower()
                if "webhook" in reason:
                    LOGGER.warning("Telegram 409: активен webhook, поэтому getUpdates недоступен.")
                elif "other getupdates" in reason:
                    LOGGER.warning("Telegram 409: другой процесс уже вызывает getUpdates для этого бота.")
                else:
                    LOGGER.warning("Telegram 409: конфликт при получении обновлений.")
                time.sleep(max(30, error.retry_after))
            else:
                LOGGER.warning("Telegram API: %s", error.status)
                time.sleep(max(5, error.retry_after))
        except (URLError, TimeoutError, ValueError):
            LOGGER.warning("Временная ошибка соединения с Telegram.")
            time.sleep(5)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    run()

