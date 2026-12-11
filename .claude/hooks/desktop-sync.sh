#!/usr/bin/env bash
# Luke's rule (2026-12-10): every change goes to GitHub AND to his desktop app, so he can open the app and test it.
# PostToolUse hook on Bash: after a `git push`, remind Claude to also put the change on the desktop app.
input=$(cat)
case "$input" in
  *'git push'*)
    cat <<'JSON'
{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"Luke's standing rule: every change pushed to GitHub must also go onto his desktop app so he can test it locally. The app runs from the git checkout at C:\\Users\\lukef\\Documents\\FerminWealthMgmt on his PC (DESKTOP-L4VBOGD). Put this change there too (pull or merge it into that checkout, run install-windows.sh if shortcuts or packages changed) and restart the app, then tell him it's ready to test. If you can't reach his PC, say so in your reply."}}
JSON
    ;;
esac
exit 0
