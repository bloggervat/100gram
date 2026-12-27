from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]


class LegacyContractTests(unittest.TestCase):
    def test_switches_have_rendering_paths(self):
        display = (ROOT / "ci/legacy/AyuLegacy.swift").read_text()
        settings = (ROOT / "ci/legacy/AyuLegacySettings.swift").read_text()
        patch = (ROOT / "patches/100gram-legacy.patch").read_text()
        parts = re.search(r"CaseIterable \{\s+case ([^\n]+)", display).group(1).split(", ")
        for part in parts:
            self.assertIn("case ." + part + ":", settings)
            self.assertIn("active(." + part + ")", display + patch)
        self.assertIn("AyuAppearancePlus.launchClassicDesign && parts.contains(part)", display)
        self.assertIn("UserDefaults.standard.bool(forKey: classicDesignKey)", patch)

    def test_rendering_overlay_after_profile_integration(self):
        prepare = (ROOT / "ci/prepare.py").read_text()
        self.assertLess(prepare.index("apply_profile_sync.py"), prepare.index("100gram-legacy.patch"))
        patch = (ROOT / "patches/100gram-legacy.patch").read_text()
        for component in ("ChatControllerNode", "ChatListItem", "ChatMessageBubbleImages",
                          "PeerInfoScreen", "ItemListControllerNode", "NavigationBarNode", "TabBarNode"):
            self.assertIn("/" + component + ".swift", patch)
        self.assertIn("!mask && !drawWithClearColor", patch)
