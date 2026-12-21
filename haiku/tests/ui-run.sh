#!/bin/bash
# A UI run of Shiori for Haiku, on Haiku: the fake Hister and Kura, the app
# driven with `hey` (Haiku's scripting tool), screenshots, and the fakes'
# log checked for the credential rules. From haiku/ after `make`:
#
#   tests/ui-run.sh [shots-dir]
#
# Replaces ~/config/settings/Shiori/config.json: run it on a test machine.
# Its logs, pid files and screenshots go to $SHIORI_TEST_DIR
# (~/shiori-test by default).
set -u
cd "$(dirname "$0")/.."
APP=$(ls objects.*/Shiori | head -1)
WORK=${SHIORI_TEST_DIR:-$HOME/shiori-test}
SHOTS=${1:-$WORK/shots}
LOG=$WORK/fake.log
CONFIG=$HOME/config/settings/Shiori/config.json
mkdir -p "$WORK" "$SHOTS"
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }
shot() { sleep "${2:-1}"; hey screen_blanker quit >/dev/null 2>&1 && sleep 1; screenshot -s -f png "$SHOTS/$1.png" >/dev/null 2>&1; }
# Text into a BTextControl: hey's range is [index to length].
settext() { hey Shiori set Text [0 to "${#3}"] of View _input_ of View "$2" of Window "$1" to "$3" >/dev/null; }
cleartext() {
	local n
	n=$(hey Shiori count Text of View _input_ of View "$2" of Window "$1" | grep '"result"' | sed -n 's/.*(B_INT32_TYPE) : \([0-9]*\).*/\1/p')
	[ "${n:-0}" -gt 0 ] && hey Shiori set Text [0 to "$n"] of View _input_ of View "$2" of Window "$1" to "" >/dev/null
}
send() { hey Shiori "$@" >/dev/null; }
# A BMessage by its 'what' code: msg <code> <specifier...>
msg() { hey Shiori "$@" >/dev/null; }

hey Shiori quit >/dev/null 2>&1
[ -f "$WORK/fake.pid" ] && kill "$(cat "$WORK/fake.pid")" >/dev/null 2>&1
rm -rf "$(dirname "$CONFIG")"
python3 fake-services.py > "$LOG" 2>&1 &
echo $! > "$WORK/fake.pid"
sleep 1

# 1. First run: no settings, so Settings opens over the search window.
"$APP" >"$WORK/app.log" 2>&1 &
sleep 2
shot 01-first-run
settext "Shiori settings" server "http://127.0.0.1:8401/"
settext "Shiori settings" histerToken "FAKE-HISTER-TOKEN-0123"
settext "Shiori settings" kura "http://127.0.0.1:8402/"
settext "Shiori settings" roomToken "mht_KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK"
shot 02-settings-filled 0.5
msg Sdst of Window "Shiori settings"
sleep 1
mode=$(stat -c %a "$CONFIG" 2>/dev/null)
[ "$mode" = 600 ] && ok "config.json saved, mode 600" || bad "config.json mode is '$mode'"
grep -q '"roomToken": "mht_K' "$CONFIG" && ok "room token stored" || bad "room token not stored"

# 2. Search (All): notes from Kura, then pages from Hister.
settext Shiori query "haiku"
msg Sqgo of Window Shiori
shot 03-search-all 2
grep -q 'hister GET /search' "$LOG" && ok "Hister searched" || bad "Hister not searched"
grep -q 'kura GET /api/search' "$LOG" && ok "Kura searched" || bad "Kura not searched"
grep -q 'query={"text":"(haiku|haiku\*) -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code"' "$LOG" \
	&& ok "Hister got search-core's query" || bad "Hister's query differs"

# 3. The other pills.
msg Spil of Window Shiori with 'pill=int32(2)'
shot 04-pill-notes 2
msg Spil of Window Shiori with 'pill=int32(3)'
cleartext Shiori query
settext Shiori query "shiori"
msg Sqgo of Window Shiori
shot 05-pill-code 2
grep -q 'metadata.source:code (shiori|shiori\*)' "$LOG" && ok "Code pill sends the code term" || bad "Code pill query"
msg Spil of Window Shiori with 'pill=int32(1)'
cleartext Shiori query
settext Shiori query "raspberry pi"
msg Sqgo of Window Shiori
shot 06-pill-pages 2

# 4. Open a result in WebPositive.
# Select and invoke the first row (double-click's message).
send do Item 0 of View results of Window Shiori
sleep 4
shot 07-opened-in-webpositive 1
hey WebPositive quit >/dev/null 2>&1

# 5. Save a URL: from the clipboard, then a refused one.
echo -n "https://www.haiku-os.org/blog/" | clipboard -i 2>/dev/null || true
msg Ssav
sleep 1
settext "Save to Nogon" title "Haiku blog"
settext "Save to Nogon" label "haiku"
shot 08-save-filled 0.5
msg Sdsv of Window "Save to Nogon"
shot 09-saved 1.5
grep 'hister POST /api/add' "$LOG" | grep "'origin': 'nogon://'" | grep -q '"url": "https://www.haiku-os.org/blog/"' \
	&& ok "saved with Origin: nogon://" || bad "save not seen"
grep -q '"via": "haiku", "ignore_skip_rules": true' "$LOG" && ok "newPage metadata" || bad "newPage metadata"
cleartext "Save to Nogon" url
settext "Save to Nogon" url "https://example.com/secret-token-page"
msg Sdsv of Window "Save to Nogon"
shot 10-save-refused 1.5
# Another vault's note is never sent.
cleartext "Save to Nogon" url
settext "Save to Nogon" url "http://127.0.0.1:8402/v/work/n/Secret%20plan"
msg Sdsv of Window "Save to Nogon"
shot 10a-save-private-note 1.5
grep 'hister POST /api/add' "$LOG" | grep -q 'Secret' && bad "a private note was sent to Nogon" || ok "a private note is refused"
send quit of Window "Save to Nogon"
# A second launch hands its arguments to the running app (B_SINGLE_LAUNCH): `Shiori --save <url> [label]`.
"$APP" --save "https://www.haiku-os.org/news/" news >/dev/null 2>&1
sleep 1
shot 10b-save-from-terminal 0.5
msg Sdsv of Window "Save to Nogon"
sleep 1.5
grep -q '"url": "https://www.haiku-os.org/news/", "title": "", "label": "news"' "$LOG" && ok "Shiori --save sent it" || bad "Shiori --save"
send quit of Window "Save to Nogon"

# 6. The credential rules, end to end.
grep -q LEAK "$LOG" && bad "a credential went where it mustn't: $(grep LEAK "$LOG" | head -1)" || ok "no credential leaked"
grep 'kura GET' "$LOG" | grep -q "'x-access-token': '-'" && ok "Kura never got X-Access-Token" || bad "Kura header check"
grep 'hister GET /search' "$LOG" | grep -q "'authorization': '-'" && ok "Hister never got Authorization" || bad "Hister header check"

# 7. Settings persisted: quit, relaunch, search straight away.
hey Shiori quit >/dev/null 2>&1
sleep 1
"$APP" --query "kura" >"$WORK/app.log" 2>&1 &
shot 11-relaunched 3
hey Shiori count Window 2>/dev/null | grep -q '(B_INT32_TYPE) : 1 ' && ok "no Settings window on relaunch" || echo "note: window count $(hey Shiori count Window | grep result)"

# 8. Wrong credentials and a readable config: the status line says so, Settings warns.
hey Shiori quit >/dev/null 2>&1
sleep 1
cp "$CONFIG" "$WORK/config.good"
python3 - "$CONFIG" <<'PY'
import json, sys
c = json.load(open(sys.argv[1]))
c["histerToken"] = "WRONG-TOKEN-999"
c["roomToken"] = ""
open(sys.argv[1], "w").write(json.dumps(c, indent=2))
PY
chmod 644 "$CONFIG"
"$APP" --query "haiku" >"$WORK/app.log" 2>&1 &
shot 12-wrong-credentials 3
msg Sset
shot 13-settings-warns-mode 1
hey Shiori quit >/dev/null 2>&1
cp "$WORK/config.good" "$CONFIG"
chmod 600 "$CONFIG"

# 9. Signing in to Hister (the fake has users): Settings offers it, the
# window signs in, Hister then gets the session cookie and Kura the mhs_ id,
# Sign Out ends both. First without the token, so the session is what works.
hey Shiori quit >/dev/null 2>&1
sleep 1
python3 - "$CONFIG" <<'PY'
import json, sys
c = json.load(open(sys.argv[1]))
c["histerToken"] = ""
open(sys.argv[1], "w").write(json.dumps(c, indent=2))
PY
"$APP" >"$WORK/app.log" 2>&1 &
sleep 2
msg Sset
sleep 2
shot 14-settings-offers-sign-in 0.5
msg Ssin of Window "Shiori settings"
sleep 1
# A server that sends the login on to another host: the password stays.
settext "Sign in to Nogon" name "moved"
settext "Sign in to Nogon" password "moved-password"
msg Sdsi of Window "Sign in to Nogon"
sleep 2
grep -q '"username": "moved"' "$LOG" && ok "a redirected login was sent" || bad "the redirected login wasn't sent"
grep -q 'followed a redirect' "$LOG" && bad "the password followed a redirect" || ok "the password follows no redirect"
cleartext "Sign in to Nogon" name
cleartext "Sign in to Nogon" password
settext "Sign in to Nogon" name "alex"
settext "Sign in to Nogon" password "wrong-password"
msg Sdsi of Window "Sign in to Nogon"
shot 15-sign-in-refused 1.5
grep -q 'hister POST /api/login' "$LOG" && ok "login sent" || bad "login not sent"
cleartext "Sign in to Nogon" name
settext "Sign in to Nogon" name "alex"
settext "Sign in to Nogon" password "fake-password"
msg Sdsi of Window "Sign in to Nogon"
sleep 2
shot 16-signed-in 0.5
SIGNIN=$HOME/config/settings/Shiori/sign-in.json
mode=$(stat -c %a "$SIGNIN" 2>/dev/null)
[ "$mode" = 600 ] && ok "sign-in.json saved, mode 600" || bad "sign-in.json mode is '$mode'"
grep -q '"sid": "mhs_' "$SIGNIN" && ok "the helper's id kept" || bad "no id in sign-in.json"
grep -q 'fake-password' "$SIGNIN" "$CONFIG" "$WORK/app.log" && bad "the password was written down" || ok "the password isn't kept"
send quit of Window "Shiori settings"
cleartext Shiori query
settext Shiori query "beos"
msg Sqgo of Window Shiori
shot 17-search-signed-in 2
grep 'hister GET /search' "$LOG" | tail -1 | grep -q "'x-access-token': '-'" && ok "Hister searched without the token" || bad "token still sent"
grep 'hister GET /search' "$LOG" | tail -1 | grep -q "cookie=hist…" && ok "Hister got the session cookie" || bad "no session cookie at Hister"
grep 'kura GET' "$LOG" | tail -1 | grep -q "'authorization': 'mhs_" && ok "Kura got the mhs_ id" || bad "Kura didn't get the id"
msg Sset
sleep 1
msg Ssou of Window "Shiori settings"
sleep 2
shot 18-signed-out 0.5
grep -q 'hister POST /machiya/signout' "$LOG" && ok "signed out through the helper" || bad "sign-out not sent"
[ ! -f "$SIGNIN" ] && ok "sign-in.json removed" || bad "sign-in.json still there"
send quit of Window "Shiori settings"
hey Shiori quit >/dev/null 2>&1
cp "$WORK/config.good" "$CONFIG"
chmod 600 "$CONFIG"
grep -q LEAK "$LOG" && bad "a credential went where it mustn't: $(grep LEAK "$LOG" | head -1)" || ok "no credential leaked (signed in)"

# 10. The outbox: with Hister away a save is kept (0600), and goes on the
# next drain once Hister is back, with its first time.
OUTBOX=$HOME/config/settings/Shiori/outbox
rm -rf "$OUTBOX"
"$APP" >"$WORK/app.log" 2>&1 &
sleep 2
kill "$(cat "$WORK/fake.pid")" >/dev/null 2>&1
sleep 1
"$APP" --save "https://www.haiku-os.org/community/" queued >/dev/null 2>&1
sleep 1
msg Sdsv of Window "Save to Nogon"
shot 19-kept-for-later 2
n=$(ls "$OUTBOX"/*.json 2>/dev/null | wc -l)
[ "$n" -eq 1 ] && ok "kept in the outbox" || bad "outbox holds $n"
mode=$(stat -c %a "$(ls "$OUTBOX"/*.json | head -1)" 2>/dev/null)
[ "$mode" = 600 ] && ok "outbox entry mode 600" || bad "outbox entry mode is '$mode'"
grep -q -i 'token\|mhs_\|hister=' "$OUTBOX"/*.json && bad "a credential was stored in the outbox" || ok "no credential in the outbox"
send quit of Window "Save to Nogon"
python3 fake-services.py >> "$LOG" 2>&1 &
echo $! > "$WORK/fake.pid"
sleep 1
msg Sdrn
sleep 2
grep 'hister POST /api/add' "$LOG" | grep '"url": "https://www.haiku-os.org/community/"' | grep -q '"added": [0-9]' \
	&& ok "the drain sent it, with its first time" || bad "the drain didn't send it"
n=$(ls "$OUTBOX"/*.json 2>/dev/null | wc -l)
[ "$n" -eq 0 ] && ok "outbox empty after the drain" || bad "outbox still holds $n"
hey Shiori quit >/dev/null 2>&1

# 11. Typing alone never searches; Return does. Then the next page (Hister's
# page_key, Kura's offset) and the Notes pill's vault choice.
"$APP" >"$WORK/app.log" 2>&1 &
sleep 2
items() { hey Shiori count Item of View results of Window Shiori | grep '"result"' | sed -n 's/.*(B_INT32_TYPE) : \([0-9]*\).*/\1/p'; }
msg Spil of Window Shiori with 'pill=int32(1)'
# The pill shows the newest at once (an empty field): let it land first.
sleep 1.5
before=$(grep -c 'hister GET /search' "$LOG")
settext Shiori query "many"
sleep 1.5
[ "$(grep -c 'hister GET /search' "$LOG")" = "$before" ] && ok "typing alone doesn't search" || bad "a search ran while typing"
msg Sqgo of Window Shiori
shot 20-pages-first 2
[ "$(items)" = 31 ] && ok "30 pages and Show More" || bad "pages list has $(items) rows"
send do Item 30 of View results of Window Shiori
shot 21-pages-more 2
grep -q 'page_key": "p2"\|page_key":"p2"' "$LOG" && ok "Hister asked for page_key p2" || bad "no page_key sent"
[ "$(items)" = 45 ] && ok "45 pages, no Show More" || bad "pages list has $(items) rows after more"
msg Spil of Window Shiori with 'pill=int32(2)'
shot 22-notes-vault-all 2
grep -q 'kura vault=all offset=0' "$LOG" && ok "Notes asks every vault" || bad "Notes vault"
send do Item 30 of View results of Window Shiori
sleep 2
grep -q 'kura vault=all offset=30' "$LOG" && ok "Kura's next offset" || bad "Kura offset"
[ "$(items)" = 45 ] && ok "45 notes" || bad "notes list has $(items) rows"
msg Svlt of Window Shiori with 'vault=work'
shot 23-notes-vault-work 2
grep -q 'kura vault=work' "$LOG" && ok "a chosen vault is sent" || bad "vault choice"
grep -q 'kura /api/search vault=- offset=0 q=haiku' "$LOG" && ok "All asks the default vault only" || bad "All sent a vault"
hey Shiori quit >/dev/null 2>&1

# 12. A note's preview: invoking a note row opens it from Kura's /api/note.
"$APP" >"$WORK/app.log" 2>&1 &
sleep 2
msg Spil of Window Shiori with 'pill=int32(2)'
cleartext Shiori query
settext Shiori query "bebox"
msg Sqgo of Window Shiori
sleep 2
send do Item 0 of View results of Window Shiori
shot 24-note-preview 2
grep -q 'kura GET /api/note' "$LOG" && ok "the preview asked Kura's /api/note" || bad "no /api/note request"
hey Shiori get Text [0 to 100000] of View note of Window BeBox 2>/dev/null | grep -q "dual-PowerPC" && ok "the note's text is shown" || bad "note text missing"
grep 'hister GET' "$LOG" | grep -q 'BeBox\|bebox' && bad "a note went to Hister" || ok "the note never went to Hister"
send quit of Window BeBox
hey Shiori quit >/dev/null 2>&1

# 13. The Deskbar item and the quick search.
"$APP" >"$WORK/app.log" 2>&1 &
sleep 2
"$APP" --deskbar >/dev/null 2>&1
shot 25-deskbar-item 2
"$APP" --quick >/dev/null 2>&1
sleep 1
settext "Quick Search" query "haiku"
msg Sqqg of Window "Quick Search"
shot 26-quick-search 2
n=$(hey Shiori count Item of View results of Window "Quick Search" | grep '"result"' | sed -n 's/.*(B_INT32_TYPE) : \([0-9]*\).*/\1/p')
[ "${n:-0}" -gt 0 ] && ok "quick search found $n" || bad "quick search found nothing"
msg Sqqs of Window "Quick Search"
sleep 2
hey Shiori get Text [0 to 100000] of View _input_ of View query of Window Shiori | grep -q haiku && ok "Command-Return hands the search to Shiori's window" || bad "the search didn't reach the window"
shot 27-quick-to-window 0.5
"$APP" --no-deskbar >/dev/null 2>&1
shot 28-deskbar-removed 1
hey Shiori quit >/dev/null 2>&1

# 14. An empty field shows the newest: at launch All lists Kura's recent
# notes and Hister's newest pages ("*", sort date). Then a Show More that
# fails puts its row back.
"$APP" >"$WORK/app.log" 2>&1 &
sleep 3
shot 29-newest-at-launch 0.5
grep -q 'kura /api/recent' "$LOG" && ok "All asks Kura for its recent notes" || bad "no /api/recent at launch"
grep 'hister GET /search' "$LOG" | tail -3 | grep -q '"sort":"date"' && ok "All asks Hister for the newest pages" || bad "no newest pages at launch"
[ "$(items)" -gt 0 ] && ok "the newest are listed ($(items) rows)" || bad "an empty list at launch"
msg Spil of Window Shiori with 'pill=int32(1)'
sleep 1.5
settext Shiori query "many"
msg Sqgo of Window Shiori
sleep 2
kill "$(cat "$WORK/fake.pid")" >/dev/null 2>&1
sleep 1
send do Item 30 of View results of Window Shiori
shot 30-show-more-failed 2
[ "$(items)" = 31 ] && ok "a failed Show More comes back" || bad "rows after a failed Show More: $(items)"
python3 fake-services.py >> "$LOG" 2>&1 &
echo $! > "$WORK/fake.pid"
sleep 1
send do Item 30 of View results of Window Shiori
sleep 2
[ "$(items)" = 45 ] && ok "Show More works again once Hister is back" || bad "rows after the retry: $(items)"
hey Shiori quit >/dev/null 2>&1

# 15. Notes from Hister (Settings: Notes From): the Notes pill asks Hister
# for label:vault, never Kura; another vault's note never shows; a note's
# preview is Hister's readable copy.
python3 - "$CONFIG" <<'PY'
import json, sys
c = json.load(open(sys.argv[1]))
c["notesSource"] = "hister"
open(sys.argv[1], "w").write(json.dumps(c, indent=2))
PY
"$APP" >"$WORK/app.log" 2>&1 &
sleep 2
msg Spil of Window Shiori with 'pill=int32(2)'
sleep 1.5
kura_before=$(grep -c 'kura GET /api/search\|kura GET /api/recent\|kura GET /api/note' "$LOG")
cleartext Shiori query
settext Shiori query "haiku"
msg Sqgo of Window Shiori
shot 31-notes-from-hister 2
grep 'hister GET /search' "$LOG" | tail -1 | grep -qF '(haiku|haiku*) label:vault' && ok "Notes asked Hister for label:vault" || bad "no label:vault search"
[ "$(items)" = 3 ] && ok "the default vault's notes only (3)" || bad "notes from Hister: $(items) rows"
previews_before=$(grep -c 'hister GET /api/preview' "$LOG")
send do Item 0 of View results of Window Shiori
shot 32-note-from-hister 2
[ "$(grep -c 'hister GET /api/preview' "$LOG")" -gt "$previews_before" ] && ok "the preview asked Hister's /api/preview" || bad "no Hister preview"
[ "$(grep -c 'kura GET /api/search\|kura GET /api/recent\|kura GET /api/note' "$LOG")" = "$kura_before" ] \
	&& ok "Kura wasn't asked for notes" || bad "Kura was asked for notes"
msg Sset
sleep 1
shot 33-settings-notes-from 0.5
send quit of Window "Shiori settings"
hey Shiori quit >/dev/null 2>&1
cp "$WORK/config.good" "$CONFIG"
chmod 600 "$CONFIG"
grep -q LEAK "$LOG" && bad "a credential went where it mustn't: $(grep LEAK "$LOG" | head -1)" || ok "no credential leaked (notes from Hister)"

echo "--- fake services log"
cat "$LOG"
exit $fail
