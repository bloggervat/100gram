# Устройство модификации iOS

## Подготовка

ci/prepare.py проверяет HEAD Telegram-iOS, применяет 100gram-port.patch и 100gram-profile-truthfulness.patch, запускает ci/apply_profile_sync.py, применяет 100gram-legacy.patch и копирует шаблоны и ресурсы. Swift-файлы подхватываются Bazel через glob в соответствующих модулях.

## Профиль

SettingsUI открывает AyuBadgeSettingsHubController. Мост AyuBadgeAdminBridge регистрируется при входе из PeerInfo. Нативный редактор AyuBadgeEditor открывается в стеке Telegram, а выбор рамки имеет свой UINavigationController. Локальное оформление хранится по ID в UserDefaults и передаётся AyuSupportersManager из TelegramCore. Изменения вызывают profileCosmeticsDidChange.

AyuProfileSyncClient в AccountContext связывает аккаунт через /v1/link/start и /v1/link/poll. Токен хранится в Keychain. PUT и DELETE выполняются последовательно для каждого ID. Публичные GET не выполняют запись. Теги и названия локальных коллекционных предметов рисуются в PeerInfoProfileItems. Для ролей перед строкой телефона используется отдельный список ID от штатного Worker. Редактируемая подпись не является ролью.

## Сервер

services/profile-sync содержит Cloudflare Worker и D1. Привязка DB указана в wrangler.toml. В этой ветке нет KV для профилей. Обработчик webhook вызывает bot.js, который проверяет права администратора и обслуживает ручную выдачу ролей. Клиент не меняет полномочия Telegram. В этом наборе изменений миграций БД нет. Для отката сервера можно восстановить предыдущую версию Worker.

## Интерфейс

Display хранит выбор AyuAppearancePlus.classicDesign и параметры AyuLegacy.Part. Реализация стекла и панели вкладок выбирается при запуске. Смена режима требует перезапуска. Legacy использует существующие узлы Telegram, их геометрию и обработчики. Градиенты рисуются в слоях и в масках пузырьков. Modern остаётся режимом по умолчанию при отсутствии сохранённого выбора.
