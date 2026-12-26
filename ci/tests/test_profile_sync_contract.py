"""Contract tests for local-first profile edits and opt-in authenticated sync."""
import subprocess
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
        sync = (ROOT / "patches" / "100gram-profile-sync.patch").read_text()

        self.assertIn('let key = "100gram.profile.local.\\(peerId)"', main)
        self.assertIn("AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: saved)", main)
        self.assertIn("If profile sync is connected, other 100gram users will see it.", truth)
        self.assertIn("Profile labels are shared with 100gram users when profile sync is connected", truth)
        self.assertIn("Telegram search is unchanged.", truth)
        self.assertIn("does not affect Telegram's rating.", truth)
        self.assertIn("it is not a Telegram collectible or blockchain NFT.", truth)
        self.assertIn("AyuProfileSyncClient.shared.publish(peerId: peerId, values: saved)", sync)
        self.assertIn("AyuProfileSyncClient.shared.fetch(peerId: peerId)", sync)
        self.assertIn("100gram.local.profile.actions.changed", sync)
        self.assertIn("SecItemAdd", sync)
        self.assertIn("customEmojiId", sync)
        self.assertNotIn("api_hash", sync.lower())
        self.assertNotIn("phoneNumber", sync)

    def test_profile_sync_overlay_applies_after_truthfulness_patch(self):
        main_patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        truth_patch = ROOT / "patches" / "100gram-profile-truthfulness.patch"
        sync_patch = ROOT / "patches" / "100gram-profile-sync.patch"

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
            subprocess.run(["git", "apply", "--check", str(sync_patch)], cwd=directory, check=True)
            subprocess.run(["git", "apply", str(sync_patch)], cwd=directory, check=True)

            self.assertIn("AyuProfileSyncClient.shared.publish(peerId: peerId, values: saved)", targets["editor"].read_text())
            self.assertIn("AyuProfileSyncClient.shared.publish(peerId: peerId, values: local)", targets["avatar"].read_text())
            self.assertIn("AyuProfileSyncClient.shared.fetch(peerId: peerId)", targets["verified"].read_text())
            self.assertIn("Настройки бейджей", targets["settings"].read_text())
            self.assertIn("100gram.local.profile.actions.changed", targets["actions"].read_text())
            self.assertTrue((root / "submodules/AccountContext/Sources/AyuProfileSyncClient.swift").exists())
            self.assertTrue((root / "submodules/SettingsUI/Sources/AyuBadgeSettingsHubController.swift").exists())

    def test_prepare_order_is_main_then_truthfulness_then_sync(self):
        prepare = (ROOT / "ci" / "prepare.py").read_text()
        main = prepare.index('"100gram-port.patch"')
        truth = prepare.index('"100gram-profile-truthfulness.patch"')
        sync = prepare.index('"100gram-profile-sync.patch"')
        self.assertLess(main, truth)
        self.assertLess(truth, sync)


if __name__ == "__main__":
    unittest.main()
