import UIKit
import Display

final class AyuLegacySettings: UITableViewController {
    private let ru: Bool
    private let parts = AyuLegacy.Part.allCases

    init(ru: Bool) {
        self.ru = ru
        super.init(style: .insetGrouped)
        self.title = ru ? "Интерфейс 100gram" : "100gram interface"
    }

    required init?(coder: NSCoder) { return nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        self.navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(done))
    }

    @objc private func done() { self.dismiss(animated: true) }

    override func numberOfSections(in tableView: UITableView) -> Int { return 3 }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        return section == 0 ? 2 : (section == 1 ? self.parts.count : 1)
    }

    override func tableView(_ tableView: UITableView, titleForFooterInSection section: Int) -> String? {
        guard section == 0 else { return nil }
        return self.ru ? "Закройте и снова запустите 100gram, чтобы применить оформление. Параметры ниже действуют только в Legacy." : "Close and reopen 100gram to apply changes. The options below apply only to Legacy."
    }

    private func title(for part: AyuLegacy.Part) -> String {
        switch part {
        case .bars: return self.ru ? "Панели навигации" : "Navigation bars"
        case .bubbles: return self.ru ? "Пузырьки сообщений" : "Message bubbles"
        case .wallpaper: return self.ru ? "Фон чата" : "Chat wallpaper"
        case .composer: return self.ru ? "Панель ввода" : "Input panel"
        case .chats: return self.ru ? "Список чатов" : "Chat list"
        case .grouped: return self.ru ? "Профиль и настройки" : "Profile and settings"
        case .icons: return self.ru ? "Рельефные иконки" : "Embossed icons"
        case .buttons: return self.ru ? "Кнопки в чате" : "Chat buttons"
        }
    }

    override func tableView(_ tableView: UITableView, cellForRowAt path: IndexPath) -> UITableViewCell {
        let cell = UITableViewCell(style: .default, reuseIdentifier: nil)
        cell.textLabel?.numberOfLines = 0
        if path.section == 0 {
            cell.textLabel?.text = path.row == 1 ? "Legacy" : "Modern"
            cell.accessoryType = (path.row == 1) == AyuAppearancePlus.classicDesign ? .checkmark : .none
        } else if path.section == 1 {
            let part = self.parts[path.row]
            cell.textLabel?.text = self.title(for: part)
            let control = UISwitch()
            control.accessibilityLabel = cell.textLabel?.text
            control.tag = path.row
            control.isOn = part.selected
            control.addTarget(self, action: #selector(toggle(_:)), for: .valueChanged)
            cell.accessoryView = control
        } else {
            cell.textLabel?.text = self.ru ? "Сбросить параметры Legacy" : "Reset Legacy options"
            cell.textLabel?.textColor = .systemBlue
        }
        return cell
    }

    @objc private func toggle(_ control: UISwitch) {
        self.parts[control.tag].selected = control.isOn
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt path: IndexPath) {
        tableView.deselectRow(at: path, animated: true)
        if path.section == 0 {
            AyuAppearancePlus.classicDesign = path.row == 1
        } else if path.section == 1 {
            let part = self.parts[path.row]
            part.selected = !part.selected
        } else {
            for part in self.parts { part.selected = true }
        }
        tableView.reloadData()
    }
}
