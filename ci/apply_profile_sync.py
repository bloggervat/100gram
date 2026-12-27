#!/usr/bin/env python3
"""Install the opt-in profile sync sources and wire them into the generated Telegram tree."""
import argparse
from pathlib import Path
import shutil


parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path, help="Prepared Telegram-iOS source tree")
args = parser.parse_args()
source = args.source.resolve()
root = Path(__file__).resolve().parent.parent
templates = root / "ci" / "profile-sync-sources"


def replace_once(relative_path: str, old: str, new: str) -> None:
    path = source / relative_path
    if not path.is_file():
        raise SystemExit("Profile sync target is missing: " + str(path))
    text = path.read_text()
    count = text.count(old)
    if count != 1:
        raise SystemExit(
            "Expected exactly one profile sync anchor in "
            + relative_path + ", found " + str(count)
        )
    path.write_text(text.replace(old, new, 1))


files = [
    (
        "AyuProfileSyncClient.swift",
        "submodules/AccountContext/Sources/AyuProfileSyncClient.swift",
    ),
    (
        "AyuBadgeSettingsHubController.swift",
        "submodules/SettingsUI/Sources/AyuBadgeSettingsHubController.swift",
    ),
    (
        "AyuProfileSyncSettingsController.swift",
        "submodules/SettingsUI/Sources/AyuProfileSyncSettingsController.swift",
    ),
]
for template_name, destination in files:
    src = templates / template_name
    dst = source / destination
    if not src.is_file():
        raise SystemExit("Profile sync source template is missing: " + str(src))
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)

replace_once(
    "submodules/SettingsUI/Sources/AyuAvatarFramePicker.swift",
    "        AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: local)\n",
    "        AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: local)\n"
    "        AyuProfileSyncClient.shared.publish(peerId: peerId, values: local)\n",
)
replace_once(
    "submodules/AccountContext/Sources/AyuVerifiedRegistry.swift",
    "    public func entry(peerId: Int64) -> Entry? {\n",
    "    public func entry(peerId: Int64) -> Entry? {\n"
    "        AyuProfileSyncClient.shared.fetch(peerId: peerId)\n",
)
replace_once(
    "submodules/TelegramCore/Sources/AyuGram/AyuLocalProfileActions.swift",
    "        UserDefaults.standard.set(actions, forKey: key)\n",
    "        UserDefaults.standard.set(actions, forKey: key)\n"
    "        NotificationCenter.default.post(name: Notification.Name(\"100gram.local.profile.actions.changed\"), object: nil, userInfo: [\"peerId\": accountId])\n",
)
peer_sources = "submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/"
replace_once(
    peer_sources + "AyuBadgeEditor.swift",
    "    AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: saved)",
    """    AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: saved)
    if peerId == context.account.peerId.id._internalGetInt64Value() {
        AyuProfileSyncClient.shared.publish(peerId: peerId, values: saved)
    }""",
)

logout_anchor = "        self.logoutDisposable.set(logoutDataSignal.start(next: { accountManager, loggedOutAccountPeerIds in"
replace_once(
    "submodules/TelegramUI/Sources/AppDelegate.swift",
    logout_anchor,
    logout_anchor + """
            for id in loggedOutAccountPeerIds {
                AyuProfileSyncClient.shared.logout(peerId: id.id._internalGetInt64Value())
            }""",
)

screen = peer_sources + "PeerInfoScreen.swift"
peer_declaration = "    public let peerId: EnginePeer.Id"
replace_once(screen, peer_declaration, peer_declaration + """
    private var ayuRefreshTimer: Foundation.Timer?""")
appear = "    override public func viewDidAppear(_ animated: Bool) {"
replace_once(screen, appear, appear + """
        self.ayuRefreshTimer?.invalidate()
        if self.peerId.namespace == Namespaces.Peer.CloudUser {
            let id = self.peerId.id._internalGetInt64Value()
            AyuProfileSyncClient.shared.fetch(peerId: id)
            let timer = Foundation.Timer.scheduledTimer(withTimeInterval: 65, repeats: true) { [weak self] timer in
                guard self != nil else { timer.invalidate(); return }
                AyuProfileSyncClient.shared.fetch(peerId: id)
            }
            timer.tolerance = 5
            self.ayuRefreshTimer = timer
        }""")
disappear = "    override public func viewWillDisappear(_ animated: Bool) {"
replace_once(screen, disappear, disappear + """
        self.ayuRefreshTimer?.invalidate()
        self.ayuRefreshTimer = nil""")

phone_anchor = "        let ayuGiven = user.botInfo == nil ? AyuSupportersManager.shared.cosmetics(peerId: user.id.id._internalGetInt64Value()) : nil"
replace_once(
    peer_sources + "PeerInfoProfileItems.swift",
    phone_anchor,
    """        let ayuRolePeerId = user.id.id._internalGetInt64Value()
        let ayuRussian = presentationData.strings.baseLanguageCode.hasPrefix("ru")
        AyuProfileSyncClient.shared.fetch(peerId: ayuRolePeerId)
        let ayuExtras = AyuProfileSyncClient.shared.decorations(peerId: ayuRolePeerId)
        for (index, detail) in ayuExtras.enumerated() {
            items[currentPeerInfoSection]!.append(PeerInfoScreenDisclosureItem(
                id: "100gram.extra." + String(index), label: .text(detail),
                text: ayuRussian ? "Оформление 100gram" : "100gram cosmetics",
                hasArrow: false, action: nil))
        }
        for role in AyuProfileSyncClient.shared.roleTitles(peerId: ayuRolePeerId, russian: ayuRussian) {
            items[currentPeerInfoSection]!.append(PeerInfoScreenDisclosureItem(
                id: "100gram.role." + role.id, label: .text(role.title),
                text: ayuRussian ? "Роль 100gram" : "100gram role",
                icon: UIImage(systemName: "rosette"), hasArrow: false, action: nil))
        }
""" + phone_anchor,
)

replace_once(
    "submodules/SettingsUI/Sources/AyuSettingsController.swift",
    "        case .profileCustomization:\n"
    "            let accountId = context.account.peerId.id._internalGetInt64Value()\n"
    "            guard let open = AyuBadgeAdminBridge.open else { return }\n"
    "            open(context, accountId, { push?($0) })",
    "        case .profileCustomization:\n"
    "            let hub = AyuBadgeSettingsHubController(context: context, openEditor: { controller in push?(controller) })\n"
    "            context.sharedContext.applicationBindings.presentNativeController(UINavigationController(rootViewController: hub))",
)
replace_once(
    "submodules/SettingsUI/Sources/AyuSettingsController.swift",
    '        entries.append(.link(1, ExteraGramRow.profileCustomization.rawValue, icons[.profileCustomization] ?? nil, ru ? "Кастомизация профиля" : "Profile customization", ""))',
    '        entries.append(.link(1, ExteraGramRow.profileCustomization.rawValue, icons[.profileCustomization] ?? nil, ru ? "Настройки бейджей" : "Badge settings", ""))',
)

print("Installed unified badge settings and opt-in profile sync sources into " + str(source))
