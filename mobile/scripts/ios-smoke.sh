#!/usr/bin/env bash
# Встановлює застосунок на симулятор iPhone, запускає його і перевіряє, що він не впав.
set -euo pipefail
mkdir -p screens
UDID=$(xcrun simctl list devices available -j | python3 -c "import json,sys; print(next(d['udid'] for r,ds in sorted(json.load(sys.stdin)['devices'].items(),reverse=True) if 'iOS' in r for d in ds if d['name'].startswith('iPhone')))")
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b
xcrun simctl install "$UDID" mobile/ios/App/build/Build/Products/Debug-iphonesimulator/App.app
xcrun simctl launch "$UDID" com.trenuno.app
sleep 25
xcrun simctl io "$UDID" screenshot screens/ios-start.png
xcrun simctl spawn "$UDID" launchctl list | grep com.trenuno.app
xcrun simctl spawn "$UDID" log show --last 2m --predicate 'process == "App"' --style compact > screens/ios-log.txt || true
