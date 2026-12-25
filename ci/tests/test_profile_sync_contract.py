"""Guard against UI promises that local profile edits sync to other users."""
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


class ProfileSyncContractTests(unittest.TestCase):
    def test_profile_and_gift_editor_is_explicitly_local_only(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        fixes = (ROOT / "patches" / "100gram-profile-truthfulness.patch").read_text()

        # The current implementation persists to UserDefaults and applies only to this client.
        self.assertIn('let key = "100gram.profile.local.\\(peerId)"', patch)
        self.assertIn("UserDefaults.standard.set(saved, forKey: key)", patch)
        self.assertIn("AyuSupportersManager.shared.applyLocalProfile(peerId: peerId, values: saved)", patch)

        # The follow-up patch must replace every misleading cross-device statement.
        for text in (
            "Other users will not see this change.",
            "Other users will not see them.",
            "Telegram search is unchanged.",
            "calls, search and the real number are unchanged.",
            "does not affect Telegram's rating.",
            "is not synced to other users.",
        ):
            self.assertIn(text, fixes)

        self.assertNotIn("Others will see it when they return to the app.", fixes)
        self.assertNotIn("Everyone on 100gram sees it", fixes)
        self.assertNotIn("directly through the bot", fixes)

    def test_follow_up_patch_applies_to_the_generated_editor_source(self):
        import subprocess
        import tempfile

        main_patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        marker = "diff --git a/submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/AyuBadgeEditor.swift"
        start = main_patch.index(marker)
        end = main_patch.find("\\ndiff --git ", start + len(marker))
        section = main_patch[start:] if end < 0 else main_patch[start:end]
        lines = section.splitlines()
        hunk = next(i for i, line in enumerate(lines) if line.startswith("@@ -0,0 +1,"))
        source_lines = []
        for line in lines[hunk + 1:]:
            if line.startswith("diff --git "):
                break
            if line.startswith("+") and not line.startswith("+++"):
                source_lines.append(line[1:])
            elif line.startswith("\\\\"):
                continue
            else:
                break
        self.assertGreater(len(source_lines), 1000)

        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/AyuBadgeEditor.swift"
            target.parent.mkdir(parents=True)
            target.write_text("\\n".join(source_lines) + "\\n")
            subprocess.run(["git", "init", "-q"], cwd=directory, check=True)
            fix = ROOT / "patches" / "100gram-profile-truthfulness.patch"
            subprocess.run(["git", "apply", "--check", str(fix)], cwd=directory, check=True)
            subprocess.run(["git", "apply", str(fix)], cwd=directory, check=True)
            result = target.read_text()
            self.assertIn("Other users will not see this change.", result)
            self.assertIn("Локальные подписи в профиле этого устройства", result)
            self.assertNotIn("Others will see it when they return to the app.", result)
            self.assertNotIn("directly through the bot", result)

    def test_build_applies_the_follow_up_after_the_main_port(self):
        prepare = (ROOT / "ci" / "prepare.py").read_text()
        main = prepare.index('"100gram-port.patch"')
        follow_up = prepare.index('"100gram-profile-truthfulness.patch"')
        self.assertLess(main, follow_up)


if __name__ == "__main__":
    unittest.main()
