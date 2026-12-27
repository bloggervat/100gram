"""Contract tests for local-first profile edits and opt-in authenticated sync."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def added_file_from_patch(patch: str, path: str) -> str:
    marker = f"diff --git a/{path} b/{path}"
    start = patch.index(marker)
    end = patch.find("\ndiff --git ", start + len(marker))
    section = patch[start:] if end < 0 else patch[start:end]
    lines = section.splitlines()
    hunk = next(i for i, line in enumerate(lines) if line.startswith("@@ -0,0 +1,"))
    result = []
    for line in lines[hunk + 1:]:
        if line.startswith("diff --git "):
            break
        if line.startswith("+") and not line.startswith("+++"):
            result.append(line[1:])
        else:
            break
    return "\n".join(result) + "\n"


class ProfileSyncContractTests(unittest.TestCase):
    def test_sync_is_opt_in_and_server_authenticated(self):
        main = (ROOT / "patches" / "100gram-port.patch").read_text()
        truth = (ROOT / "patches" / "100gram-profile-truthfulness.patch").read_text()
        client = (ROOT / "ci" / "profile-sync-sources" / "AyuProfileSyncClient.swift").read_text()
        worker = (ROOT / "services" / "profile-sync" / "src" / "index.js").read_text()
        editor_path = "submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/AyuBadgeEditor.swift"
        editor = added_file_from_patch(main, editor_path)
        self.assertIn("areCustomEmojiEnabled: true", editor)
        self.assertIn("badgeDocumentId", editor)
        self.assertIn('change["documentId"]', editor)
        self.assertIn("restoreCustomEmoji", client)
        self.assertIn("deletePublishedProfile", client)
        self.assertIn("profileSync.deleted", client)

        self.assertIn("If profile sync is connected, other 100gram users will see it.", truth)
        self.assertIn("Profile labels are shared with 100gram users when profile sync is connected", truth)
        self.assertIn("Telegram search is unchanged.", truth)
        self.assertIn("does not affect Telegram's rating.", truth)
        self.assertIn("it is not a Telegram collectible or blockchain NFT.", truth)
        self.assertIn("public func fetch(peerId: Int64)", client)
        self.assertIn('private static let defaultEndpoint = "https://100gram-profile-sync.catgor88.workers.dev"', client)
        self.assertIn("?? Self.defaultEndpoint", client)
        self.assertIn("SecItemAdd", client)
        self.assertIn("customEmojiId", client)
        self.assertIn("giftActions", worker)
        self.assertNotIn("api_hash", client.lower())
        self.assertNotIn("phoneNumber", client)

    def test_profile_sync_installer_wires_sources_after_truthfulness_patch(self):
        main_patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        truth_patch = ROOT / "patches" / "100gram-profile-truthfulness.patch"
        installer = ROOT / "ci" / "apply_profile_sync.py"
        source_paths = {
            "editor": "submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/AyuBadgeEditor.swift",
            "interface": "submodules/TelegramCore/Sources/AyuGram/AyuInterfaceSettings.swift",
            "gift": "submodules/TelegramUI/Components/Gifts/GiftViewScreen/Sources/GiftViewScreen.swift",
            "avatar": "submodules/SettingsUI/Sources/AyuAvatarFramePicker.swift",
            "verified": "submodules/AccountContext/Sources/AyuVerifiedRegistry.swift",
            "settings": "submodules/SettingsUI/Sources/AyuSettingsController.swift",
            "actions": "submodules/TelegramCore/Sources/AyuGram/AyuLocalProfileActions.swift",
        }

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            targets = {}
            for name, path in source_paths.items():
                target = root / path
                target.parent.mkdir(parents=True, exist_ok=True)
                targets[name] = target

            for name in ("editor", "interface", "avatar", "verified", "settings", "actions"):
                targets[name].write_text(added_file_from_patch(main_patch, source_paths[name]))

            app = root / "submodules/TelegramUI/Sources/AppDelegate.swift"
            app.parent.mkdir(parents=True, exist_ok=True)
            app.write_text("        self.logoutDisposable.set(logoutDataSignal.start(next: { accountManager, loggedOutAccountPeerIds in\n")
            profile = targets["editor"].with_name("PeerInfoProfileItems.swift")
            screen = profile.with_name("PeerInfoScreen.swift")
            screen.write_text("""    public let peerId: EnginePeer.Id
    override public func viewDidAppear(_ animated: Bool) {
    override public func viewWillDisappear(_ animated: Bool) {
""")
            patch_lines = main_patch.splitlines()
            anchor, = [line[1:] for line in patch_lines if line.startswith("+        let ayuGiven = user.botInfo == nil ? AyuSupportersManager.shared.cosmetics(")]
            profile.write_text(anchor + "\n")
            gift_text = truth_patch.read_text()
            gift_path = source_paths["gift"]
            gift_diff = gift_text[gift_text.index(f"diff --git a/{gift_path}"):]
            gift_lines = gift_diff.splitlines()
            gift_hunk = next(i for i, line in enumerate(gift_lines) if line.startswith("@@ -2372,1"))
            old_gift_line = next(line[1:] for line in gift_lines[gift_hunk + 1:] if line.startswith("-") and not line.startswith("---"))
            targets["gift"].write_text("\n".join(["// fixture"] * 2371 + [old_gift_line]) + "\n")

            subprocess.run(["git", "init", "-q"], cwd=directory, check=True)
            subprocess.run(["git", "apply", "--unidiff-zero", "--check", str(truth_patch)], cwd=directory, check=True)
            subprocess.run(["git", "apply", "--unidiff-zero", str(truth_patch)], cwd=directory, check=True)
            subprocess.run([sys.executable, str(installer), str(root)], cwd=ROOT, check=True)

            self.assertIn("AyuProfileSyncClient.shared.publish(peerId: peerId, values: local)", targets["avatar"].read_text())
            self.assertIn("AyuProfileSyncClient.shared.fetch(peerId: peerId)", targets["verified"].read_text())
            self.assertIn("Настройки бейджей", targets["settings"].read_text())
            self.assertIn("100gram.local.profile.actions.changed", targets["actions"].read_text())
            generated_screen = screen.read_text()
            self.assertIn("ayuRefreshTimer: Foundation.Timer?", generated_screen)
            self.assertIn("let timer = Foundation.Timer.scheduledTimer(", generated_screen)
            self.assertIn("self.ayuRefreshTimer?.invalidate()", generated_screen)
            self.assertIn("shared.logout(peerId:", app.read_text())
            self.assertIn("shared.roleTitles(", profile.read_text())
            self.assertNotIn("shared.label(", profile.read_text())
            self.assertIn("values: saved)", targets["editor"].read_text())
            client_path = root / "submodules/AccountContext/Sources/AyuProfileSyncClient.swift"
            self.assertTrue(client_path.exists())
            self.assertIn("customEmojiId", client_path.read_text())

    def test_prepare_runs_installer_after_main_and_truthfulness_patches(self):
        prepare = (ROOT / "ci" / "prepare.py").read_text()
        main = prepare.index('"100gram-port.patch"')
        truth = prepare.index('"100gram-profile-truthfulness.patch"')
        installer = prepare.index("apply_profile_sync.py")
        self.assertLess(main, truth)
        self.assertLess(truth, installer)


if __name__ == "__main__":
    unittest.main()
