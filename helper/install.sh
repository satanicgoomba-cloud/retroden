#!/bin/bash
# RetroDen helper installer: clones the repo to ~/RetroDen and runs the helper at login (auto-updating).
set -e
REPO="https://github.com/satanicgoomba-cloud/retroden.git"
DIR="$HOME/RetroDen"
PLIST="$HOME/Library/LaunchAgents/com.retroden.helper.plist"
NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then
  for p in /opt/homebrew/bin/node /usr/local/bin/node; do [ -x "$p" ] && NODE="$p"; done
fi
if [ -z "$NODE" ]; then echo "Node.js is required: brew install node  (or https://nodejs.org)"; exit 1; fi
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only; else git clone --depth 1 "$REPO" "$DIR"; fi
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/.retroden"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.retroden.helper</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/helper/server.js</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/.retroden/helper.log</string>
  <key>StandardErrorPath</key><string>$HOME/.retroden/helper.log</string>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/com.retroden.helper" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
sleep 1
curl -fsS http://127.0.0.1:7777/api/status >/dev/null && echo "RetroDen helper is running. Open https://satanicgoomba-cloud.github.io/retroden/" || echo "Helper installed; check ~/.retroden/helper.log"
