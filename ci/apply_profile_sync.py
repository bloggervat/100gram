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
if (source / "submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/PeerInfoScreen.swift").is_file():
    replace_once(
        "submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/PeerInfoScreen.swift",
        "        let ayuHidePhone = context.account.network.ayuGhostMode.current.interface.hidePhoneNumber\n",
        "        // Load the verified 100gram role before building the Mobile row.\n"
        "        let ayuRolePeerId = user.id.id._internalGetInt64Value()\n"
        "        AyuProfileSyncClient.shared.fetch(peerId: ayuRolePeerId)\n"
        "        if let role = AyuSupportersManager.shared.label(peerId: ayuRolePeerId) {\n"
        "            let roleTitle: String\n"
        "            switch role.kind {\n"
        "            case \"donor\": roleTitle = presentationData.strings.baseLanguageCode.hasPrefix(\"ru\") ? \"Поддержал 100gram\" : \"100gram supporter\"\n"
        "            case \"tester\": roleTitle = presentationData.strings.baseLanguageCode.hasPrefix(\"ru\") ? \"Тестер 100gram\" : \"100gram tester\"\n"
        "            case \"admin\": roleTitle = presentationData.strings.baseLanguageCode.hasPrefix(\"ru\") ? \"Администратор 100gram\" : \"100gram administrator\"\n"
        "            default: roleTitle = role.text\n"
        "            }\n"
        "            items[.info]!.append(PeerInfoScreenDisclosureItem(id: 105, label: .text(roleTitle), text: presentationData.strings.baseLanguageCode.hasPrefix(\"ru\") ? \"Роль 100gram\" : \"100gram role\", icon: UIImage(systemName: \"rosette\"), action: {}))\n"
        "        }\n"
        "        let ayuHidePhone = context.account.network.ayuGhostMode.current.interface.hidePhoneNumber\n",
    )

replace_once(
    "submodules/SettingsUI/Sources/AyuSettingsController.swift",
    "        case .profileCustomization:\n"
    "            let accountId = context.account.peerId.id._internalGetInt64Value()\n"
    "            guard let open = AyuBadgeAdminBridge.open else { return }\n"
    "            open(context, accountId, { push?($0) })",
    "        case .profileCustomization:\n"
    "            context.sharedContext.applicationBindings.presentNativeController(UINavigationController(rootViewController: AyuBadgeSettingsHubController(context: context)))",
)
replace_once(
    "submodules/SettingsUI/Sources/AyuSettingsController.swift",
    '        entries.append(.link(1, ExteraGramRow.profileCustomization.rawValue, icons[.profileCustomization] ?? nil, ru ? "Кастомизация профиля" : "Profile customization", ""))',
    '        entries.append(.link(1, ExteraGramRow.profileCustomization.rawValue, icons[.profileCustomization] ?? nil, ru ? "Настройки бейджей" : "Badge settings", ""))',
)

print("Installed unified badge settings and opt-in profile sync sources into " + str(source))
