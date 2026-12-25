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

    def test_build_applies_the_follow_up_after_the_main_port(self):
        prepare = (ROOT / "ci" / "prepare.py").read_text()
        main = prepare.index('"100gram-port.patch"')
        follow_up = prepare.index('"100gram-profile-truthfulness.patch"')
        self.assertLess(main, follow_up)


if __name__ == "__main__":
    unittest.main()
