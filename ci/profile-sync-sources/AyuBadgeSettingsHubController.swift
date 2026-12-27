import Foundation
import UIKit
import Display
import TelegramCore
import AccountContext

/// One entry point for the complete native 100gram profile editor.
final class AyuBadgeSettingsHubController: UITableViewController {
    private let context: AccountContext
    private let peerId: Int64
    private let russian: Bool

    private let openEditor: (ViewController) -> Void
    private var key: String { "100gram.profile.local.\(self.peerId)" }
    private var values: [String: Any] { UserDefaults.standard.dictionary(forKey: self.key) ?? [:] }

    init(context: AccountContext, openEditor: @escaping (ViewController) -> Void) {
        self.openEditor = openEditor
        self.context = context
        self.peerId = context.account.peerId.id._internalGetInt64Value()
        self.russian = context.sharedContext.currentPresentationData.with { $0 }.strings.baseLanguageCode.hasPrefix("ru")
        super.init(style: .insetGrouped)
        self.title = self.russian ? "Настройки бейджей" : "Badge settings"
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func numberOfSections(in tableView: UITableView) -> Int { return 1 }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { return 6 }

    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        return self.russian
            ? "Бейджи, подписи, эмодзи, локальные NFT, цвет и стиль ника, рамки и синхронизация профиля."
            : "Badges, labels, emoji, local collectibles, nickname styling, frames and profile sync."
    }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        cell.accessoryType = .disclosureIndicator
        switch indexPath.row {
        case 0:
            cell.textLabel?.text = self.russian ? "Бейдж и предпросмотр" : "Badge and preview"
            cell.detailTextLabel?.text = self.russian ? "Редактор профиля и управление бейджами" : "Profile editor and badge management"
            cell.imageView?.image = UIImage(systemName: "rosette")
        case 1:
            cell.textLabel?.text = self.russian ? "Цвет ника и рамки" : "Nickname colour and frames"
            cell.detailTextLabel?.text = self.russian ? "Цвет, шрифт, подсветка и рамка аватара" : "Colour, font, glow and avatar frame"
            cell.imageView?.image = UIImage(systemName: "paintpalette")
        case 2:
            cell.textLabel?.text = self.russian ? "Теги" : "Tags"
            cell.detailTextLabel?.text = (self.values["tags"] as? [String])?.joined(separator: ", ")
        case 3:
            cell.textLabel?.text = self.russian ? "Локальные NFT" : "Local collectibles"
            cell.detailTextLabel?.text = (self.values["nfts"] as? [[String: Any]])?.compactMap { $0["title"] as? String }.joined(separator: ", ")
        case 5:
            cell.textLabel?.text = self.russian ? "Сбросить оформление" : "Reset cosmetics"
            cell.textLabel?.textColor = .systemRed
            cell.accessoryType = .none
        default:
            cell.textLabel?.text = self.russian ? "Синхронизация 100gram" : "100gram sync"
            cell.detailTextLabel?.text = AyuProfileSyncClient.shared.isConnected(peerId: self.peerId)
                ? (self.russian ? "Аккаунт подключён" : "Linked")
                : (self.russian ? "Только на устройстве" : "Local only")
            cell.imageView?.image = UIImage(systemName: "arrow.triangle.2.circlepath")
        }
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        switch indexPath.row {
        case 0:
            // TelegramUI registers this bridge when the 100gram settings section is opened.
            guard let open = AyuBadgeAdminBridge.open else {
                self.show(self.russian ? "Открой настройки 100gram из меню профиля и повтори." : "Open 100gram settings from the profile menu, then try again.")
                return
            }
            open(self.context, self.peerId, { [weak self] controller in
                guard let self else { return }
                let push = self.openEditor
                self.dismiss(animated: true) { push(controller) }
            })
        case 1:
            self.present(ayuAvatarFramePicker(context: self.context, ru: self.russian), animated: true)
        case 2, 3:
            self.editList(tags: indexPath.row == 2)
        case 5:
            let alert = UIAlertController(title: self.russian ? "Сбросить оформление профиля?" : "Reset profile cosmetics?", message: self.russian ? "Подарки и роли сохранятся." : "Gifts and roles will be kept.", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: self.russian ? "Отмена" : "Cancel", style: .cancel))
            alert.addAction(UIAlertAction(title: self.russian ? "Сбросить" : "Reset", style: .destructive) { [weak self] _ in
                self?.save([:])
            })
            self.present(alert, animated: true)
        default:
            self.navigationController?.pushViewController(AyuProfileSyncSettingsController(context: self.context), animated: true)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        self.navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(closeHub))
        if AyuLegacy.active(.grouped) {
            self.tableView.backgroundColor = UIColor { traits in
                AyuLegacy.grouped(.systemGroupedBackground, dark: traits.userInterfaceStyle == .dark)
            }
        }
    }

    @objc private func closeHub() { self.dismiss(animated: true) }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.tableView.reloadData()
    }

    private func save(_ profile: [String: Any]) {
        UserDefaults.standard.set(profile, forKey: self.key)
        AyuSupportersManager.shared.applyLocalProfile(peerId: self.peerId, values: profile)
        self.tableView.reloadData()
        let client = AyuProfileSyncClient.shared
        guard client.isConnected(peerId: self.peerId) else { return }
        client.publish(peerId: self.peerId, values: profile) { [weak self] result in
            if case let .failure(error) = result {
                DispatchQueue.main.async { self?.show(error.localizedDescription) }
            }
        }
    }

    private func editList(tags: Bool) {
        let old = self.values["nfts"] as? [[String: Any]] ?? []
        let names = tags ? (self.values["tags"] as? [String] ?? []) : old.compactMap { $0["title"] as? String }
        let hint = tags ? (self.russian ? "До 8 тегов по 24 символа через запятую" : "Up to 8 comma-separated tags, 24 characters each")
            : (self.russian ? "До 32 названий через запятую. Это оформление 100gram, не активы блокчейна." : "Up to 32 comma-separated names. These are 100gram decorations, not blockchain assets.")
        let alert = UIAlertController(title: tags ? (self.russian ? "Теги" : "Tags") : "Local NFT", message: hint, preferredStyle: .alert)
        alert.addTextField { $0.text = names.joined(separator: ", ") }
        alert.addAction(UIAlertAction(title: self.russian ? "Отмена" : "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: self.russian ? "Сохранить" : "Save", style: .default) { [weak self, weak alert] _ in
            guard let self, let raw = alert?.textFields?.first?.text else { return }
            let list = raw.components(separatedBy: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
            guard list.count <= (tags ? 8 : 32), Set(list).count == list.count,
                  list.allSatisfy({ $0.utf16.count <= (tags ? 24 : 48) && (!tags || $0.range(of: #"^[\p{L}\p{N}_ -]+$"#, options: .regularExpression) != nil) }) else {
                self.show(self.russian ? "Проверь длину, символы и повторы." : "Check length, characters and duplicates.")
                return
            }
            var profile = self.values
            if tags {
                profile["tags"] = list
            } else {
                profile["nfts"] = list.map { name in
                    old.first { ($0["title"] as? String) == name } ?? ["id": UUID().uuidString, "title": name, "emoji": "💎"]
                }
            }
            self.save(profile)
        })
        self.present(alert, animated: true)
    }

    private func show(_ message: String) {
        let alert = UIAlertController(title: "100gram", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        self.present(alert, animated: true)
    }
}
