# Trenuno для App Store і Google Play

Обгортка [Capacitor](https://capacitorjs.com) навколо того самого інтерфейсу, що й `trenuno.com/app/` (`../src/app`).
Інтерфейс вшито в застосунок (не завантажується з сайту), а сервер і база спільні. Зміни в `src/app/` потрапляють
на сайт одразу після злиття в `main`, а в магазини лише з новим випуском.

- `src/main.ts`: можливості телефона (сповіщення, камера, «Поділитися», кнопка «Назад», посилання-запрошення).
- `../src/app/platform.ts`: місток між інтерфейсом і телефоном; у браузері `native === null`.
- `ios/`, `android/`: проєкти Xcode і Android Studio. Ідентифікатор застосунку `com.trenuno.app` (після публікації не змінюється).
- `store/`: тексти, іконка й знімки екрана для магазинів.

## Збірка

Потрібен Node 24. `npm ci` у корені та в `mobile/`, далі `npm run sync` у `mobile/`.
Власний Mac не потрібен, збирає GitHub Actions:

- **Mobile build** — на кожен PR: збирає обидві версії й запускає їх на емуляторах. В Artifacts лежить APK.
- Codemagic (`codemagic.yaml` у корені): та сама перевірка для iPhone на їхніх Mac, коли GitHub не дає машини `xcode-27`. Безкоштовно 250 хвилин на місяць.
- **Mobile release** — вручну з `main`: iPhone-версія йде в TestFlight, для Google Play з'являється файл `.aab`.

Перед новою версією змініть `versionName` у `android/app/build.gradle` і `MARKETING_VERSION` у `ios/App/App.xcodeproj/project.pbxproj`.

## Секрети GitHub (Settings → Secrets and variables → Actions)

| Назва | Що це |
| --- | --- |
| `GOOGLE_SERVICES_JSON` | вміст `google-services.json` із Firebase (Android) |
| `GOOGLE_SERVICE_INFO_PLIST` | вміст `GoogleService-Info.plist` із Firebase (iPhone) |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` | ключ підпису для Google Play (псевдонім `trenuno`) |
| `APPLE_TEAM_ID` | Team ID з developer.apple.com → Membership |
| `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` | ключ App Store Connect API (роль Admin) |

У Cloudflare (Worker «trenuno») потрібен `FIREBASE_SERVICE_ACCOUNT`: JSON сервісного акаунта Firebase.
Без нього мобільний застосунок працює, але без сповіщень. Для iPhone ще треба завантажити ключ APNs у Firebase → Cloud Messaging.

Репозиторій публічний: ключі й паролі сюди не додавати. `GoogleService-Info.plist` у репозиторії — заглушка.

## Після реєстрації акаунтів

Щоб запрошення `trenuno.com/j/КОД` відкривалися одразу в застосунку, додати `public/.well-known/assetlinks.json`
(відбиток підпису з Play Console) і `public/.well-known/apple-app-site-association` (Team ID), а в `App.entitlements` —
`com.apple.developer.associated-domains` = `applinks:trenuno.com`.
