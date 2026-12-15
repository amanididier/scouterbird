#!/bin/bash
set -euo pipefail
read -r -p "Paste the ScouterBird extension ID from chrome://extensions: " EXTENSION_ID
if [[ -z "$EXTENSION_ID" ]]; then echo "Extension ID is required"; exit 1; fi
BIN_DIR="$HOME/.local/bin"
MANIFEST_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
mkdir -p "$BIN_DIR" "$MANIFEST_DIR"
cp "$(dirname "$0")/scouterbird-native-host" "$BIN_DIR/scouterbird-native-host"
chmod +x "$BIN_DIR/scouterbird-native-host"
cat > "$MANIFEST_DIR/app.scouterbird.bridge.json" <<EOF
{
  "name": "app.scouterbird.bridge",
  "description": "ScouterBird desktop context bridge",
  "path": "$BIN_DIR/scouterbird-native-host",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXTENSION_ID/"]
}
EOF
echo "Native messaging host registered. Restart Chrome and ScouterBird."