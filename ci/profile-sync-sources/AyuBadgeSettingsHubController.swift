import Foundation
import UIKit
import TelegramCore
import AccountContext

/// One entry point for the complete native 100gram profile editor.
final class AyuBadgeSettingsHubController: UITableViewController {
    private let context: AccountContext
    private let peerId: Int64
    private let russian: Bool

    init(context: AccountContext) {
        self.context = context
        self.peerId = context.account.peerId.id._internalGetInt64Value()
        self.russian = context.sharedContext.currentPresentationData.with { $0 }.strings.baseLanguageCode.hasPrefix("ru")
        super.init(style: .insetGrouped)
        self.title = self.russian ? "Кастомизация профиля" : "Profile customization"
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func numberOfSections(in tableView: UITableView) -> Int { return 1 }
    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { return 3 }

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
            cell.textLabel?.text = self.russian ? "Бейджи, теги и NFT" : "Badges, tags and collectibles"
            cell.detailTextLabel?.text = self.russian ? "Редактор профиля и управление бейджами" : "Profile editor and badge management"
            cell.imageView?.image = UIImage(systemName: "rosette")
        case 1:
            cell.textLabel?.text = self.russian ? "Цвет ника и рамки" : "Nickname colour and frames"
            cell.detailTextLabel?.text = self.russian ? "Цвет, шрифт, подсветка и рамка аватара" : "Colour, font, glow and avatar frame"
            cell.imageView?.image = UIImage(systemName: "paintpalette")
        default:
            cell.textLabel?.text = self.russian ? "Синхронизация 100gram" : "100gram sync"
            cell.detailTextLabel?.text = self.russian ? "Показывать оформление другим пользователям мода" : "Share your profile with other mod users"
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
                self?.navigationController?.pushViewController(controller, animated: true)
            })
        case 1:
            self.navigationController?.pushViewController(ayuAvatarFramePicker(context: self.context, ru: self.russian), animated: true)
        default:
            self.navigationController?.pushViewController(AyuProfileSyncSettingsController(context: self.context), animated: true)
        }
    }

    private func show(_ message: String) {
        let alert = UIAlertController(title: "100gram", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        self.present(alert, animated: true)
    }
}
