#!/usr/bin/env bash
# Встановлює застосунок на емулятор, запускає його і перевіряє, що він не впав.
set -euo pipefail
mkdir -p screens
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb logcat -c
adb shell am start -W -n com.trenuno.app/.MainActivity
sleep 25
adb exec-out screencap -p > screens/android-start.png
adb shell am start -W -a android.intent.action.VIEW -d https://trenuno.com/j/K7M2QX com.trenuno.app
sleep 10
adb exec-out screencap -p > screens/android-invite.png
adb logcat -d > screens/android-log.txt
adb shell pidof com.trenuno.app
! grep -E "FATAL EXCEPTION|Capacitor/Console.*(E |Error)" screens/android-log.txt
