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

# Що видно на екрані (текст), щоб перевірити запуск прямо з журналу.
adb shell uiautomator dump /sdcard/ui.xml && adb shell cat /sdcard/ui.xml | grep -oE '(text|content-desc)="[^"]+"' || true

errors=$(grep -E "FATAL EXCEPTION|Capacitor/Console.*(E |Error)" screens/android-log.txt || true)
# Сервер trenuno.com дозволяє запити із застосунку лише після публікації worker/app.ts з NATIVE_ORIGINS.
# Поки цього дозволу на сайті немає, єдина очікувана помилка — «Failed to fetch». Будь-яка інша зупиняє перевірку.
headers=$(curl -sS --max-time 30 -D - -o /dev/null -H 'Origin: https://localhost' https://trenuno.com/api/app/config)
echo "$headers"
if ! grep -qi '^access-control-allow-origin: https://localhost' <<<"$headers"; then
  echo "::warning::trenuno.com ще не приймає запити із застосунку: вхід на емуляторі не перевірено"
  errors=$(grep -v "Msg: TypeError: Failed to fetch" <<<"$errors" || true)
fi
if [ -n "$errors" ]; then echo "$errors"; exit 1; fi
