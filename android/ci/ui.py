"""Drives the qa build on an emulator like a person would, and checks what the server received."""
import hashlib
import os
import re
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET

APP = "io.github.akb4rezqy.unidrive.qa"
OUT = sys.argv[1]
LOG = os.environ["MOCK_LOG"]
SERVER = "http://10.0.2.2:5020"
shots = 0


def adb(*args, check=True, timeout=60):
    return subprocess.run(["adb", *args], check=check, capture_output=True, timeout=timeout).stdout


def shell(command):
    return adb("shell", command, check=False).decode(errors="replace")


def nodes():
    for _ in range(4):
        shell("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml")
        text = shell("cat /sdcard/ui.xml")
        if text.startswith("<?xml"):
            return [node.attrib for node in ET.fromstring(text).iter("node")]
        time.sleep(0.5)
    return []


def labels(node):
    return [value for value in (node.get("text"), node.get("content-desc")) if value]


def visible():
    return [text for node in nodes() for text in labels(node)]


def center(node):
    left, top, right, bottom = map(int, re.findall(r"\d+", node["bounds"]))
    return (left + right) // 2, (top + bottom) // 2


def look(text, exact=True):
    found = [node for node in nodes() if any((value == text if exact else text in value) for value in labels(node))]
    # The last match is the one on top: a button in a sheet after the text behind it.
    return found[-1] if found else None


def crash_check():
    log = adb("logcat", "-d", "-b", "crash").decode(errors="replace")
    if APP in log:
        raise AssertionError("The app crashed:\n" + log[-6000:])
    if f"ANR in {APP}" in adb("logcat", "-d", "-s", "ActivityManager:E").decode(errors="replace"):
        raise AssertionError("The app stopped responding.")


def wait(text, exact=True, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        node = look(text, exact)
        if node:
            return node
        time.sleep(0.4)
    crash_check()
    raise AssertionError(f"Not on screen: {text!r}. Visible: {visible()}")


def gone(text, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        if not look(text):
            return
        time.sleep(0.4)
    raise AssertionError(f"Still on screen: {text!r}")


def press(node, hold=False):
    x, y = center(node)
    shell(f"input swipe {x} {y} {x} {y} 900" if hold else f"input tap {x} {y}")
    time.sleep(0.6)


def tap(text, exact=True):
    press(wait(text, exact))


def scroll_to(text, exact=True, tries=8):
    before = None
    for _ in range(tries):
        node = look(text, exact)
        if node:
            _, y = center(node)
            if y < height * 0.82 or y == before:
                return node
            before = y
        shell(f"input swipe {width // 2} {int(height * .7)} {width // 2} {int(height * .4)} 350")
        time.sleep(0.5)
    raise AssertionError(f"Not found while scrolling: {text!r}. Visible: {visible()}")


def fill(index, text):
    """Types into a field that is empty, and checks it: a busy emulator can drop a key press."""
    def field():
        return [node for node in nodes() if node.get("class") == "android.widget.EditText"][index]
    secret = field().get("password") == "true"
    for _ in range(4):
        press(field())
        shell("input text " + "'" + text.replace(" ", "%s") + "'")
        time.sleep(0.5)
        typed = field().get("text")
        if typed == text or (secret and len(typed) == len(text)):
            return
        print(f"  field {index} has {len(typed)} of {len(text)} characters, trying again", flush=True)
        shell("input keyevent 123" + " 67" * 40)
    raise AssertionError(f"Could not type into field {index}")


def back():
    shell("input keyevent 4")
    time.sleep(0.6)


def hide_keyboard():
    if "mInputShown=true" in shell("dumpsys input_method"):
        back()


def shot(name):
    global shots
    shots += 1
    time.sleep(0.4)
    with open(f"{OUT}/{shots:02d}-{name}.png", "wb") as file:
        file.write(adb("exec-out", "screencap", "-p"))


def received(pattern, seconds=15):
    end = time.time() + seconds
    while time.time() < end:
        with open(LOG) as file:
            if re.search(pattern, file.read()):
                return
        time.sleep(0.3)
    raise AssertionError(f"The server never received {pattern!r}")


def start():
    shell(f"am start -W -n {APP}/io.github.akb4rezqy.unidrive.MainActivity")


def step(action):
    print(f"- {action.__name__}", flush=True)
    action()
    crash_check()


def network():
    """A fresh emulator says it has booted before its network is up."""
    for _ in range(30):
        if '"ok"' in shell("(printf 'GET /api/health HTTP/1.0\\r\\n\\r\\n'; sleep 1) | nc -w 3 10.0.2.2 5020"):
            return
        time.sleep(1)
    raise AssertionError("The emulator cannot reach the mock server.")


def login():
    start()
    wait("Connect to your server", seconds=60)
    shot("server")
    fill(0, "http://example.com")
    hide_keyboard()
    tap("Continue")
    wait("only works with a local IP address", exact=False)
    shell("input keyevent 4")
    start()
    press(wait("Server address"))
    press([node for node in nodes() if node.get("class") == "android.widget.EditText"][0])
    shell("input keyevent 123" + " 67" * 40)
    fill(0, SERVER)
    hide_keyboard()
    tap("Continue")
    wait("Continue with Google")
    shot("sign-in")
    fill(0, "demo@example.com")
    hide_keyboard()
    fill(1, "wrong")
    hide_keyboard()
    sign_in = [n for n in nodes() if "Sign in" in labels(n)][-1]
    press(sign_in)
    wait("Invalid email or password.")
    press([node for node in nodes() if node.get("class") == "android.widget.EditText"][1])
    shell("input keyevent 123" + " 67" * 20)
    fill(1, "correct-horse")
    hide_keyboard()
    press([n for n in nodes() if "Sign in" in labels(n)][-1])
    wait("quarterly-report.pdf")
    shot("files")


def stays_signed_in():
    shell(f"am force-stop {APP}")
    start()
    wait("quarterly-report.pdf")


def viewer():
    # The login has expired by now, so the viewer has to renew it by itself.
    urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:5020/api/test/expire", method="POST")).read()
    tap("quarterly-report.pdf")
    received(r"POST /auth/refresh")
    time.sleep(2)
    shot("viewer-pdf")
    back()
    tap("team-photo.png")
    time.sleep(2)
    shot("viewer-image")
    assert not look("be shown", exact=False), "The picture was not shown."
    back()
    wait("quarterly-report.pdf")


def folders():
    tap("Photos")
    wait("Bali")
    tap("Bali")
    wait("This folder is empty")
    wait("All files")
    shot("folder")
    back()
    wait("Bali")
    back()
    tap("New folder")
    wait("Create")
    fill(0, "Invoices")
    tap("Create")
    received(r'POST /folders \{"name":"Invoices","parentId":null\}')
    wait("Invoices")
    tap("Search files")
    wait("Close search")
    fill(0, "team")
    gone("quarterly-report.pdf")
    wait("team-photo.png")
    shot("search")
    hide_keyboard()
    tap("Close search")
    wait("quarterly-report.pdf")


def grid():
    """Photos show a small version of themselves: from the server, or from the copy inside the file."""
    wait("Picture of camera.jpg")
    wait("Picture of team-photo.png")
    received(r"GET /files/a2/thumbnail")
    received(r"RANGE /files/a4/download bytes=0-131071")
    with open(LOG) as file:
        log = file.read()
    assert log.count("GET /files/a4/download") == log.count("RANGE /files/a4/download"), "The whole photo was fetched."
    # Once, by the viewer step that opened it.
    assert log.count("GET /files/a2/download") == 1, "A photo was fetched although the server has a small one."
    shot("list-pictures")
    tap("Show as grid")
    scroll_to("Picture of camera.jpg")
    shot("grid")
    press(wait("Open camera.jpg"), hold=True)
    wait("1 selected")
    shot("grid-selected")
    tap("Clear selection")
    shell(f"am force-stop {APP}")
    start()
    wait("Show as list")
    press(scroll_to("Open camera.jpg"))
    time.sleep(2)
    shot("viewer-camera")
    back()
    tap("Show as list")
    wait("Show as grid")


def filters():
    tap("Filter files")
    wait("Uploaded")
    shot("filter")
    tap("Photos")
    press(scroll_to("Show files"))
    wait("2 files in all folders")
    wait("camera.jpg")
    gone("quarterly-report.pdf")
    gone("Documents")
    shot("filtered")
    tap("Filter files")
    press(scroll_to("Over 100 MB"))
    press(scroll_to("Show files"))
    wait("No matching files")
    wait("Photos · Over 100 MB")
    tap("Clear filter")
    wait("quarterly-report.pdf")
    tap("Filter files")
    tap("PDFs")
    press(scroll_to("Show files"))
    wait("1 file in all folders")
    back()
    wait("camera.jpg")


def actions():
    tap("Actions for quarterly-report.pdf")
    wait("Copy public link")
    shot("file-menu")
    tap("Rename")
    wait("New name")
    shot("rename")
    press([node for node in nodes() if node.get("class") == "android.widget.EditText"][0])
    shell("input keyevent 123" + " 67" * 40)
    fill(0, "report.pdf")
    hide_keyboard()
    tap("Rename")
    received(r'PATCH /files/a1 \{"name":"report.pdf"\}')
    wait("report.pdf")
    tap("Actions for report.pdf")
    tap("Invite")
    tap("Ada (ada@example.com)")
    shot("invite")
    tap("Share")
    received(r'POST /invites \{"email":"ada@example.com","role":"viewer","targetType":"file","targetId":"a1"\}')
    time.sleep(1)
    press(wait("report.pdf"), hold=True)
    press(wait("team-photo.png"))
    wait("2 selected")
    shot("selected")
    tap("Move to folder")
    tap("Photos / Bali")
    received(r'PATCH /files/batch \{"fileIds":\["a1","a2"\],"folderId":"f4"\}')
    gone("report.pdf")


def download():
    tap("Actions for server-backup.bin")
    tap("Download")
    wanted = hashlib.sha256((hashlib.sha256(b"x").hexdigest() * 50000).encode()).hexdigest()
    end = time.time() + 60
    while time.time() < end:
        if look("Don’t allow") or look("Allow"):
            tap("Allow")
        if wanted in shell("sha256sum /sdcard/Download/UniDrive/server-backup.bin"):
            break
        time.sleep(1)
    else:
        raise AssertionError("The download is missing or damaged: " + shell("ls -l /sdcard/Download/UniDrive"))
    received(r"CUT download")


def upload():
    data = os.urandom(1024) * 20 * 1024
    for name, content in {"holiday.bin": data, "hello.txt": b"hello from the phone"}.items():
        with open(f"/tmp/{name}", "wb") as file:
            file.write(content)
        adb("push", f"/tmp/{name}", f"/sdcard/Download/{name}")
        shell(f"am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/{name}")
    tap("Upload")
    time.sleep(3)
    if not look("holiday.bin"):
        tap("Show roots")
        tap("Downloads")
    shot("picker")
    tap("holiday.bin")
    time.sleep(1)
    shot("uploading")
    received(f"STORED holiday.bin {len(data)} root {hashlib.sha256(data).hexdigest()}", seconds=60)
    received(r"LOST chunk answer")
    wait("holiday.bin")


def share_sheet():
    rows = shell("content query --uri content://media/external/file --projection _id:_display_name")
    found = re.search(r"_id=(\d+), _display_name=hello.txt", rows)
    assert found, rows[-500:]
    # Android only passes on the right to read the file for the address in -d.
    uri = f"content://media/external/file/{found[1]}"
    shell(f"am start -a android.intent.action.SEND -d {uri} -t text/plain --eu android.intent.extra.STREAM {uri} --grant-read-uri-permission -n {APP}/io.github.akb4rezqy.unidrive.MainActivity")
    wait("Upload to UniDrive")
    wait("hello.txt", exact=False)
    shot("share-to-app")
    tap("Documents")
    received(r"STORED hello.txt 20 f1 " + hashlib.sha256(b"hello from the phone").hexdigest())


def shared():
    tap("Shared")
    wait("Team files")
    wait("report.pdf")
    shot("shared")


def notes():
    tap("Notes")
    tap("Packing list")
    wait("Passport", exact=False)
    fields = [node for node in nodes() if node.get("class") == "android.widget.EditText"]
    press(fields[0])
    shell("input keyevent 123; input text 2027")
    received(r'PATCH /notes/n1 \{"title":"Packing list2027","body":"Charger\\nPassport"\}')
    shot("note")
    hide_keyboard()
    back()
    wait("Packing list2027")
    shot("notes")


def chat():
    tap("Chat")
    tap("Ada")
    wait("Did the backup finish?")
    fill(0, "Yes it did")
    shot("chat-typing")
    tap("Send")
    received(r'POST /chat \{"toUserId":"u2","body":"Yes it did"\}')
    hide_keyboard()
    wait("Yes it did")
    shot("chat")
    back()


def trash():
    tap("Files")
    tap("Actions for server-backup.bin")
    tap("Move to trash")
    wait("Move to trash?")
    tap("Move to trash")
    gone("server-backup.bin")
    tap("More")
    wait("demo@example.com")
    shot("more")
    tap("Transfers")
    wait("Saved in Downloads/UniDrive", exact=False)
    shot("transfers")
    back()
    tap("Trash")
    wait("server-backup.bin")
    shot("trash")
    tap("Restore all")
    wait("Trash is empty")
    back()


def storage():
    tap("Storage")
    wait("10.0 GB free")
    shot("storage")
    press(scroll_to("Round robin"))
    received(r'PATCH /storage/routing-policy \{"mode":"round_robin"\}')
    back()


def admin():
    tap("Admin")
    wait("Users and quotas")
    shot("admin")
    tap("Allow new accounts")
    received(r'PUT /system/admin-settings \{"registrationOpen":true\}')
    back()


def settings():
    tap("Settings")
    wait("Appearance")
    shot("settings")
    press(scroll_to("Create API key"))
    wait("Key name")
    fill(0, "Backup script")
    hide_keyboard()
    press(scroll_to("Create"))
    wait("ud_abc_secret")
    tap("Copy and close")
    received(r'POST /api-keys \{"name":"Backup script","expiresAt":null\}')
    for _ in range(3):
        shell(f"input swipe {width // 2} {int(height * .35)} {width // 2} {int(height * .75)} 300")
    tap("Dark")
    time.sleep(1)
    shot("settings-dark")


def lock():
    shell("locksettings set-pin 1234")
    back()
    tap("Settings")
    tap("Lock the app")
    time.sleep(2)
    shot("lock-prompt")
    shell("input text 1234; input keyevent 66")
    time.sleep(2)
    wait("Lock the app")
    shell(f"am force-stop {APP}")
    start()
    time.sleep(3)
    assert not look("Files"), "The app opened without its lock."
    shot("locked")
    shell("input text 1234; input keyevent 66")
    wait("Documents")
    shot("files-dark")
    shell("locksettings clear --old 1234")


def sign_out():
    tap("More")
    press(scroll_to("Sign out"))
    wait("Sign out?")
    tap("Sign out")
    wait("Continue with Google")
    received(r"POST /auth/logout")


width, height = map(int, re.findall(r"(\d+)x(\d+)", shell("wm size"))[-1])
for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
    shell(f"settings put global {scale} 0")
# The emulator's launcher can hang while it starts, and its message would cover the app.
shell("settings put global hide_error_dialogs 1")
shell("logcat -c -b all")
failed = False
try:
    for action in (network, login, stays_signed_in, viewer, folders, grid, filters, actions, download, upload, share_sheet, shared, notes, chat, trash, storage, admin, settings, lock, sign_out):
        step(action)
    with open(LOG) as file:
        missing = sorted({line for line in file.read().splitlines() if line.startswith("MISSING")})
    assert not missing, missing
    print("All steps passed.")
except (AssertionError, IndexError) as error:
    failed = True
    print(f"FAILED: {error}")
    shot("failure")
    if look("More"):
        tap("More")
        tap("Transfers")
        print(f"  Transfers: {visible()}")
        shot("failure-transfers")
finally:
    with open(f"{OUT}/logcat.txt", "wb") as file:
        file.write(adb("logcat", "-d", check=False))
sys.exit(failed)
