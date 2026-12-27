import Foundation
import UIKit
import TelegramCore
import AccountContext

final class AyuProfileSyncSettingsController: UITableViewController {
    private let context: AccountContext
    private let peerId: Int64
    private let russian: Bool
    private var pollTimer: Timer?
    private var pendingCode: String?
    private var polling = false

    init(context: AccountContext) {
        self.context = context
        self.peerId = context.account.peerId.id._internalGetInt64Value()
        self.russian = context.sharedContext.currentPresentationData.with { $0 }.strings.baseLanguageCode.hasPrefix("ru")
        super.init(style: .insetGrouped)
        self.title = self.russian ? "Синхронизация" : "Profile sync"
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.pollTimer?.invalidate()
    }

    override func numberOfSections(in tableView: UITableView) -> Int { return 3 }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        switch section {
        case 0: return 2
        case 1: return 1
        default: return AyuProfileSyncClient.shared.isConnected(peerId: self.peerId) ? 2 : 0
        }
    }

    override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? {
        switch section {
        case 0: return self.russian ? "СЕРВЕР" : "SERVER"
        case 1: return self.russian ? "АККАУНТ" : "ACCOUNT"
        default: return self.russian ? "УПРАВЛЕНИЕ" : "MANAGEMENT"
        }
    }

    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        switch section {
        case 0:
            return self.russian
                ? "Вставь HTTPS-адрес развернутого Cloudflare Worker. После подключения настройки бейджей, ник, рамки, теги и локальные NFT будут публиковаться для других пользователей 100gram."
                : "Enter the HTTPS URL of the deployed Cloudflare Worker. Once linked, badges, nickname styling, frames, tags and local collectibles can be shared with other 100gram users."
        case 1:
            return self.russian
                ? "Подключение подтверждается через Telegram-бота. Приложение сверяет Telegram ID с текущим аккаунтом и хранит токен в Keychain."
                : "Pairing is verified by the Telegram bot. The app checks the Telegram ID against the current account and stores the token in Keychain."
        default:
            return self.russian ? "Сначала можно удалить опубликованный профиль. Отключение отзывает токен; локальные настройки останутся на устройстве." : "You can delete the published profile first. Disconnect revokes the token; local settings stay on this device."
        }
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell(style: .value1, reuseIdentifier: nil)
        cell.accessoryType = .disclosureIndicator
        switch (indexPath.section, indexPath.row) {
        case (0, 0):
            cell.textLabel?.text = self.russian ? "Адрес Worker" : "Worker URL"
            cell.detailTextLabel?.text = AyuProfileSyncClient.shared.endpoint ?? (self.russian ? "Не задан" : "Not set")
            cell.detailTextLabel?.textColor = .secondaryLabel
        case (0, 1):
            cell.textLabel?.text = self.russian ? "Статус" : "Status"
            cell.detailTextLabel?.text = AyuProfileSyncClient.shared.isConnected(peerId: self.peerId)
                ? (self.russian ? "Подключено" : "Connected")
                : (self.russian ? "Не подключено" : "Not connected")
            cell.detailTextLabel?.textColor = AyuProfileSyncClient.shared.isConnected(peerId: self.peerId) ? .systemGreen : .secondaryLabel
        case (1, 0):
            cell.textLabel?.text = self.russian ? "Подключить Telegram" : "Connect Telegram"
            cell.textLabel?.textColor = .systemBlue
        case (2, 0):
            cell.textLabel?.text = self.russian ? "Удалить опубликованный профиль" : "Delete published profile"
            cell.textLabel?.textColor = .systemRed
        default:
            cell.textLabel?.text = self.russian ? "Отключить синхронизацию" : "Disconnect sync"
            cell.textLabel?.textColor = .systemRed
        }
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        switch (indexPath.section, indexPath.row) {
        case (0, 0):
            self.editEndpoint()
        case (0, 1):
            self.show(self.russian ? "Синхронизация привязана к Telegram ID текущего аккаунта." : "Sync is linked to the Telegram ID of the current account.")
        case (1, 0):
            self.connect()
        case (2, 0):
            self.confirmDeleteProfile()
        case (2, 1):
            self.disconnect()
        default:
            break
        }
    }

    private func editEndpoint() {
        let alert = UIAlertController(title: self.russian ? "Адрес сервера" : "Server URL", message: self.russian ? "Нужен HTTPS-адрес Cloudflare Worker." : "Enter the HTTPS URL of your Cloudflare Worker.", preferredStyle: .alert)
        alert.addTextField { field in
            field.text = AyuProfileSyncClient.shared.endpoint
            field.placeholder = "https://100gram-profile-sync.example.workers.dev"
            field.keyboardType = .URL
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
        }
        alert.addAction(UIAlertAction(title: self.russian ? "Отмена" : "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: self.russian ? "Сохранить" : "Save", style: .default, handler: { [weak self, weak alert] _ in
            guard let self else { return }
            let value = alert?.textFields?.first?.text ?? ""
            guard AyuProfileSyncClient.shared.setEndpoint(value) else {
                self.show(self.russian ? "Адрес должен начинаться с https:// и не содержать логин, пароль или параметры." : "Use an HTTPS URL without credentials or query parameters.")
                return
            }
            self.tableView.reloadData()
        }))
        self.present(alert, animated: true)
    }

    private func connect() {
        guard AyuProfileSyncClient.shared.endpoint != nil else {
            self.editEndpoint()
            return
        }
        self.pollTimer?.invalidate()
        self.show(self.russian ? "Сейчас откроется бот 100gram. Нажми Start, затем вернись сюда." : "The 100gram bot will open. Tap Start, then return here.")
        AyuProfileSyncClient.shared.startLink { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case let .failure(error):
                    self.show(error.localizedDescription)
                case let .success(link):
                    self.pendingCode = link.code
                    self.context.sharedContext.applicationBindings.openUrl(link.botURL.absoluteString)
                    self.pollTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] timer in
                        guard let self, let code = self.pendingCode else {
                            timer.invalidate()
                            return
                        }
                        guard !self.polling else { return }
                        self.polling = true
                        AyuProfileSyncClient.shared.pollLink(code: code, expectedPeerId: self.peerId) { [weak self] pollResult in
                            DispatchQueue.main.async {
                                guard let self else { timer.invalidate(); return }
                                self.polling = false
                                guard code == self.pendingCode else { return }
                                switch pollResult {
                                case let .failure(error):
                                    timer.invalidate()
                                    self.pendingCode = nil
                                    self.show(error.localizedDescription)
                                    self.tableView.reloadData()
                                case let .success(connected):
                                    if connected {
                                        timer.invalidate()
                                        self.pollTimer = nil
                                        self.pendingCode = nil
                                        self.tableView.reloadData()
                                        self.show(self.russian ? "Аккаунт подключен. Изменения профиля можно синхронизировать." : "Account connected. Profile changes can now sync.")
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func confirmDeleteProfile() {
        let alert = UIAlertController(
            title: self.russian ? "Удалить профиль?" : "Delete published profile?",
            message: self.russian ? "Оформление перестанет отображаться у других пользователей 100gram. Локальные настройки останутся." : "Other 100gram users will no longer see this profile. Local settings remain on this device.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: self.russian ? "Отмена" : "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: self.russian ? "Удалить" : "Delete", style: .destructive, handler: { [weak self] _ in
            guard let self else { return }
            AyuProfileSyncClient.shared.deletePublishedProfile(peerId: self.peerId) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    if case let .failure(error) = result { self.show(error.localizedDescription) }
                    else { self.show(self.russian ? "Опубликованный профиль удалён." : "Published profile deleted.") }
                    self.tableView.reloadData()
                }
            }
        }))
        self.present(alert, animated: true)
    }

    private func disconnect() {
        AyuProfileSyncClient.shared.revoke(peerId: self.peerId) { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                self.tableView.reloadData()
                if case let .failure(error) = result { self.show(error.localizedDescription) }
            }
        }
    }

    private func show(_ message: String) {
        let alert = UIAlertController(title: "100gram", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        self.present(alert, animated: true)
    }
}
