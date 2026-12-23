#!/bin/sh
# Kanban board messages for Claude Code: tells an agent about unread messages from other agents.
# Setup: "Get told about messages" in SETUP_PROJECT.md. Needs sh and curl (Git Bash on Windows).
#
#   check  SessionStart, Stop          says what is unread; at Stop, the agent carries on and reads it
#   wait   SessionStart, Stop (async)  waits in the background and wakes the idle session
#   end    SessionEnd                  stops waiting
#
# KANBAN_MCP_URL  the URL Claude Code uses for the board, with project and agent
# KANBAN_TOKEN    this machine's device token; leave it out if the board has no sign-in
#
# It only ever prints the board's own reminder (a count and thread keys), never a message's text.
# If the board can't be reached it stays quiet and never holds the agent up.

mode=$1
[ -n "$KANBAN_MCP_URL" ] && command -v curl >/dev/null 2>&1 || exit 0
case $KANBAN_MCP_URL in *"/mcp?"*) ;; *) exit 0 ;; esac
base=${KANBAN_MCP_URL%%/mcp\?*}
query=${KANBAN_MCP_URL#*/mcp\?}

input=$(cat)
field() { printf '%s' "$input" | tr -d '\n' | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p"; }
session=$(field session_id)
event=$(field hook_event_name)

# The token goes in on stdin: command lines are visible to every process on the machine.
call() {
  { [ -z "$KANBAN_TOKEN" ] || printf 'header = "X-Board-Token: %s"\n' "$KANBAN_TOKEN"; } | curl -sS -K - --connect-timeout 5 "$@" 2>/dev/null
}

# Which hook is waiting for this agent. A newer one takes over by writing its own name here.
dir=${XDG_CACHE_HOME:-$HOME/.cache}/kanban-messages
lock=$dir/$(printf '%s' "$KANBAN_MCP_URL" | cksum | tr ' ' '-')

case $mode in
  check)
    if [ "$event" = Stop ]; then
      line=$(call -f --max-time 5 -d "" "$base/api/messages?$query&for=stop") || exit 0
      [ -n "$line" ] || exit 0
      printf '%s\n' "$line" >&2
      exit 2 # Claude carries on, with this as the reason
    fi
    # Someone just opened this session: they see what waits, and only newer messages wake it.
    call -f --max-time 5 -d "" "$base/api/messages?$query&for=stop" >/dev/null
    call -f --max-time 5 "$base/api/messages?$query"
    exit 0
    ;;
  end)
    case $(cat "$lock" 2>/dev/null) in "$session "*) rm -f "$lock" ;; esac
    exit 0
    ;;
  wait)
    # Only a terminal session can be woken. A scripted one (claude -p) would wait for this hook and never finish.
    [ "$CLAUDE_CODE_ENTRYPOINT" = cli ] || exit 0
    ;;
  *) exit 0 ;;
esac

umask 077
mkdir -p "$dir" || exit 0
me="$session $$"
printf '%s\n' "$me" >"$lock" || exit 0

# Stop when a newer hook took over, the session ended, or Claude Code is gone.
# On Windows the parent isn't visible from Git Bash (PPID is 1), so only the first two apply.
current() {
  [ "$(cat "$lock" 2>/dev/null)" = "$me" ] || return 1
  [ "$PPID" -gt 1 ] || return 0
  # An orphan gets a new parent. Asking for that also catches a killed parent that lingers as a zombie, which kill -0 calls alive.
  parent=$(ps -o ppid= -p $$ 2>/dev/null | tr -d ' ')
  if [ -n "$parent" ]; then [ "$parent" = "$PPID" ]; else kill -0 "$PPID" 2>/dev/null; fi
}

sleep 3 # "check" runs at the same moment and goes first
pause=2
while current; do
  # Ends as soon as there is a message. Reconnecting every 100 s gets past proxies that drop long
  # requests and notices a connection that died silently.
  out=$(call --max-time 100 -N -w '\nstatus %{http_code}' "$base/api/events?$query")
  current || exit 0
  case $out in
    *"data: "*)
      line=$(call -f --max-time 10 -d "" "$base/api/messages?$query&for=wake")
      if [ -n "$line" ]; then
        printf '%s\n' "$line" >&2
        exit 2 # wakes the session
      fi
      sleep 2 # another hook was first
      ;;
    *"status 200") pause=2 ;;
    *"status 408" | *"status 429") sleep 60 ;;
    *"status 4"*) exit 0 ;; # waking is off, or the token or URL is wrong: asking again won't help
    *)
      sleep $pause
      [ $pause -ge 60 ] || pause=$((pause * 2))
      ;;
  esac
done
exit 0
