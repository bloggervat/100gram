"""Guard against UI promises that local profile edits sync to other users."""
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
    def test_profile_and_gift_editor_is_explicitly_local_only(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        fixes = (ROOT / "patches" / "100gram-profile-truthfulness.patch").read_text()

        self.assertIn('let key = "100gram.profile.local.\\(peerId)"', patch)
        self.assertIn("UserDefaults.standard.set(saved, forKey: key)", patch)
        self.assertIn("AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: saved)", patch)

        for text in (
            "Other users will not see this change.",
            "Other users will not see them.",
            "Telegram search is unchanged.",
            "calls, search and the real number are unchanged.",
            "does not affect Telegram's rating.",
            "is not synced to other users.",
            "The signature is stored on this device only.",
            "local app checks cannot securely authorize shared registry writes.",
        ):
            self.assertIn(text, fixes)

        added = "\n".join(line[1:] for line in fixes.splitlines() if line.startswith("+") and not line.startswith("+++"))
        self.assertNotIn("Others will see it when they return to the app.", added)
        self.assertNotIn("Everyone on 100gram sees it", added)
        self.assertNotIn("directly through the bot", added)

    def test_follow_up_patch_applies_to_all_generated_and_modified_sources(self):
        main_patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        fix = ROOT / "patches" / "100gram-profile-truthfulness.patch"

        editor_path = "submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/AyuBadgeEditor.swift"
        interface_path = "submodules/TelegramCore/Sources/AyuGram/AyuInterfaceSettings.swift"
        gift_path = "submodules/TelegramUI/Components/Gifts/GiftViewScreen/Sources/GiftViewScreen.swift"

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            editor = root / editor_path
            interface = root / interface_path
            gift = root / gift_path
            for target in (editor, interface, gift):
                target.parent.mkdir(parents=True, exist_ok=True)

            editor.write_text(added_file_from_patch(main_patch, editor_path))
            interface.write_text(added_file_from_patch(main_patch, interface_path))

            fix_text = fix.read_text()
            gift_diff = fix_text[fix_text.index(f"diff --git a/{gift_path}"):]
            gift_lines = gift_diff.splitlines()
            gift_hunk = next(i for i, line in enumerate(gift_lines) if line.startswith("@@ -2371,3"))
            gift_context_before = gift_lines[gift_hunk + 1][1:]
            old_gift_line = gift_lines[gift_hunk + 2][1:]
            gift_context_after = gift_lines[gift_hunk + 3][1:]
            gift.write_text("\n".join(["// fixture"] * 2370 + [gift_context_before, old_gift_line, gift_context_after]) + "\n")

            subprocess.run(["git", "init", "-q"], cwd=directory, check=True)
            subprocess.run(["git", "apply", "--check", str(fix)], cwd=directory, check=True)
            subprocess.run(["git", "apply", str(fix)], cwd=directory, check=True)

            editor_result = editor.read_text()
            interface_result = interface.read_text()
            gift_result = gift.read_text()
            self.assertIn("Other users will not see this change.", editor_result)
            self.assertIn("Локальные подписи в профиле этого устройства", editor_result)
            self.assertIn("Shared writes must be authenticated and authorized by a trusted server.", interface_result)
            self.assertIn("The signature is stored on this device only.", gift_result)
            self.assertNotIn("Others will see it when they return to the app.", editor_result)
            self.assertNotIn("directly through the bot", editor_result)

    def test_build_applies_the_follow_up_after_the_main_port(self):
        prepare = (ROOT / "ci" / "prepare.py").read_text()
        main = prepare.index('"100gram-port.patch"')
        follow_up = prepare.index('"100gram-profile-truthfulness.patch"')
        self.assertLess(main, follow_up)


if __name__ == "__main__":
    unittest.main()
