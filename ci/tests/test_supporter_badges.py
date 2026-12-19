import base64
import json
import re
import struct
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]

# Every client verifies the same signed GitHub registry, so all of them must pin one key.
REGISTRY_KEY_SOURCES = {
    "iOS": ("patches/100gram-port.patch", r'registryPublicKey = Data\(base64Encoded: "([^"]+)"\)'),
    "desktop": ("desktop/patches/0001-100gram.patch", r'constexpr auto kPublicKey = "([^"]+)";'),
    "Android": ("android/patches/100gram-android-features.patch", r'private static final String PUBLIC_KEY = "([^"]+)";'),
    "signer": ("scripts/sign-badge-registry.js", r'const publicKeyBase64 = "([^"]+)";'),
}


class SupporterBadgeTests(unittest.TestCase):
    def test_compact_seed_keeps_custom_badge_metadata(self):
        data = json.loads((ROOT / "assets" / "ayu_supporters_seed.json").read_text())
        badges = {item["id"]: item["badge"] for item in data["customBadges"]}

        self.assertEqual(badges[1226061708]["documentId"], 5266966399934291023)
        self.assertIn("text", badges[1226061708])
        self.assertIn(5800413909, data["developers"])

    def test_port_preserves_badge_types_and_premium_slot(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()

        self.assertIn('json["customBadges"]', patch)
        self.assertIn('json["supporterChannels"]', patch)
        self.assertIn("case custom(documentId: Int64, text: String?)", patch)
        self.assertIn("statusIcon = credibilityIcon", patch)
        self.assertIn("titleStatusIcon = .premium", patch)
        self.assertIn("currentStatusIconContent = currentCredibilityIconContent", patch)

    def test_static_badge_assets_use_centerable_square_canvases(self):
        expected = {
            "extera_badge.png": (16, 16),
            "extera_badge@2x.png": (32, 32),
            "extera_badge@3x.png": (48, 48),
        }

        for name, size in expected.items():
            data = (ROOT / "assets" / "branding" / "ExteraBadge.imageset" / name).read_bytes()
            self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual(struct.unpack(">II", data[16:24]), size)
            self.assertIn(data[25], (4, 6), "badge PNG must retain an alpha channel")

        developer_expected = {
            "extera_developer_badge.png": (16, 16),
            "extera_developer_badge@2x.png": (32, 32),
            "extera_developer_badge@3x.png": (48, 48),
        }
        for name, size in developer_expected.items():
            data = (ROOT / "assets" / "branding" / "ExteraDeveloperBadge.imageset" / name).read_bytes()
            self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual(struct.unpack(">II", data[16:24]), size)
            self.assertIn(data[25], (4, 6), "developer badge PNG must retain an alpha channel")

    def test_developer_and_supporter_badges_use_distinct_assets(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()

        self.assertIn("case exteraDeveloper", patch)
        self.assertIn('case .developer:', patch)
        self.assertIn('AyuGram/ExteraDeveloperBadge', patch)
        self.assertIn('case .supporter:', patch)
        self.assertIn('AyuGram/ExteraBadge', patch)
        self.assertNotIn('case .developer, .supporter:', patch)
        self.assertNotIn('case let .developer(text), let .supporter(text):', patch)

    def test_remote_badge_roles_replace_stale_cached_roles(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()

        self.assertIn("self.developers = developers", patch)
        self.assertIn("self.supporters = supporters", patch)
        self.assertIn("self.customBadges = customBadges", patch)
        self.assertNotIn("self.developers.formUnion", patch)
        self.assertNotIn("self.supporters.formUnion", patch)

    def test_badge_tooltips_name_the_peer_and_preserve_verification(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()

        self.assertIn('(name) является членом команды разработчиков exteraGram.', patch)
        self.assertIn('(name) поддержал(а) разработку exteraGram или AyuGram', patch)
        self.assertGreaterEqual(patch.count('replacingOccurrences(of: "(name)"'), 3)

    def test_ios_developer_registry_has_unique_valid_entries(self):
        registry = json.loads((ROOT / "assets" / "ayugram_ios_badges.json").read_text())
        badges = registry["badges"]
        ids = [badge["id"] for badge in badges]

        self.assertEqual(registry["version"], 1)
        self.assertEqual(len(ids), len(set(ids)))
        # The owner's in-app badge desk adds entries, and entries may carry only a label.
        self.assertTrue(all(badge.get("documentId", 1) > 0 for badge in badges))
        self.assertTrue(all(badge.get("title") or badge.get("documentId") or badge.get("label", {}).get("text") for badge in badges))
        desktop_developers = set(json.loads((ROOT / "assets" / "ayu_supporters_seed.json").read_text())["developers"])
        ios_developers = {8276132300, 7556953433, 7864640050}
        self.assertTrue(ios_developers | {8202789099, 7754143736, 7591501540, 7856557891, 3965285630} <= set(ids))
        self.assertEqual(next({key: badge[key] for key in ("id", "documentId", "title") if key in badge} for badge in badges if badge["id"] == 8202789099), {"id": 8202789099, "documentId": 5416138353655458286, "title": "Сам еблан"})
        self.assertEqual(next({key: badge[key] for key in ("id", "documentId", "title") if key in badge} for badge in badges if badge["id"] == 7754143736), {"id": 7754143736, "documentId": 5203934945956879908, "title": "автостопом по фазе сна"})
        self.assertEqual(next({key: badge[key] for key in ("id", "documentId", "title") if key in badge} for badge in badges if badge["id"] == 7591501540), {"id": 7591501540, "documentId": 5341375767739642248, "title": "фембой-парень @asuka4scape_developer"})
        self.assertEqual(next({key: badge[key] for key in ("id", "documentId", "title") if key in badge} for badge in badges if badge["id"] == 7856557891), {"id": 7856557891, "documentId": 5384437509281324514, "title": "Основатель и главный разработчик Airis | Чат-менеджера"})
        self.assertEqual(next(badge for badge in badges if badge["id"] == 3965285630)["title"], "Офиц тгк")
        self.assertFalse(set(ids) & desktop_developers)
        by_id = {badge["id"]: badge for badge in badges}
        self.assertEqual(by_id[8276132300]["documentId"], 5341356487631448969)
        self.assertEqual(by_id[7556953433]["documentId"], 5427142467889702968)
        # The owner picks their own badge emoji in the app.
        self.assertIsInstance(by_id[7864640050]["documentId"], int)
        self.assertTrue(all("(name)" in by_id[user_id]["title"] for user_id in (8276132300, 7556953433, 7864640050)))

    def test_personal_star_is_never_assigned_to_other_developers(self):
        registry = json.loads((ROOT / "assets" / "ayugram_ios_badges.json").read_text())
        badges = registry["badges"]

        star_users = {item["id"] for item in badges if item.get("documentId") == 5341356487631448969}
        self.assertEqual(star_users, {8276132300})
        self.assertNotIn(5800413909, {item["id"] for item in badges})
        self.assertTrue(all("(name)" in item["title"] for item in badges if item["id"] in {8276132300, 7556953433, 7864640050}))

    def test_leading_badge_path_covers_chat_list_titles_and_profile(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()

        expected_files = (
            "submodules/ChatListUI/Sources/Node/ChatListItem.swift",
            "submodules/TelegramUI/Components/ChatTitleView/Sources/ChatTitleComponent.swift",
            "submodules/TelegramUI/Components/ChatTitleView/Sources/ChatTitleView.swift",
            "submodules/TelegramUI/Components/PeerInfo/PeerInfoScreen/Sources/PeerInfoHeaderNode.swift",
        )
        for path in expected_files:
            self.assertIn(path, patch)
        self.assertGreaterEqual(patch.count("case .ayuDeveloper"), 5)
        self.assertIn("if case .premium = credibilityIcon { statusIcon = credibilityIcon }", patch)

    def test_creator_badge_and_brand_capitalization(self):
        badges = json.loads((ROOT / "assets" / "ayugram_ios_badges.json").read_text())["badges"]
        creator = next(badge for badge in badges if badge["id"] == 7864640050)
        self.assertIn("создатель 100gram", creator["title"])
        self.assertNotIn("членом команды", creator["title"])
        self.assertIsInstance(creator["documentId"], int)
        self.assertTrue(all("100gram" in badge["title"] for badge in badges if badge["id"] in {8276132300, 7556953433, 7864640050}))
        self.assertFalse(any("ayugram-ios" in badge.get("title", "").lower() for badge in badges))

    def test_rgb_name_access_is_donor_scoped_but_rendered_for_every_viewer(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        name_style = patch[patch.index("public func nameStyle(peerId:"):patch.index("public func canChooseAvatarFrame(peerId:")]
        self.assertIn("canUseRGBName(peerId: peerId)", name_style)
        self.assertIn("donor || style.color == nil", name_style)
        self.assertIn('badge[\"donor\"]', patch)
        self.assertIn('badge[\"rgbName\"]', patch)
        self.assertIn('badge[\"tier\"] as? String) == \"donor\"', patch)
        editor = patch[patch.index("@objc private func colorPressed"):patch.index("@objc private func glowModeChanged")]
        self.assertIn("canUseRGBName(peerId: peerId)", editor)

    def test_round_video_picker_precedes_capture_and_configures_effect_quality(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        overlay_start = patch.index("final class AyuRoundVideoPreviewOverlay")
        overlay_end = patch.index("diff --git a/submodules/TelegramUI/Components/VideoMessageCameraScreen/Sources/VideoMessageCameraScreen.swift", overlay_start)
        overlay = patch[overlay_start:overlay_end]
        self.assertIn("Live camera; effect is applied to the recording", overlay)
        self.assertIn("Камера живая; эффект применится к записи", overlay)
        self.assertIn('forKey: \"ayu.media.mask\"', overlay)
        self.assertIn('forKey: \"ayu.media.studio\"', overlay)
        self.assertIn('forKey: \"ayu.media.resolution\"', overlay)
        self.assertIn('forKey: \"ayu.media.bitrate\"', overlay)
        self.assertIn('setTitleColor(.white', overlay)
        self.assertIn('self.startButton.backgroundColor = UIColor(rgb: 0x007AFF)', overlay)
        self.assertIn("controller.ayuPrepareRoundVideoRecording", patch)

    def test_registry_key_is_identical_in_every_client_and_the_signer(self):
        keys = {}
        for client, (relative, pattern) in REGISTRY_KEY_SOURCES.items():
            text = (ROOT / relative).read_text()
            found = re.findall(pattern, text)
            self.assertEqual(len(found), 1, f"{client} must pin the registry key exactly once")
            raw = base64.b64decode(found[0], validate=True)
            self.assertEqual(len(raw), 32, f"{client} registry key must be a raw Ed25519 key")
            keys[client] = found[0]

        self.assertEqual(len(set(keys.values())), 1, f"registry keys diverge: {keys}")

    def test_registry_signature_matches_the_pinned_key(self):
        text = (ROOT / "scripts" / "sign-badge-registry.js").read_text()
        public_key = re.search(REGISTRY_KEY_SOURCES["signer"][1], text).group(1)
        registry = (ROOT / "badges" / "registry.json").read_bytes()
        signature = base64.b64decode((ROOT / "badges" / "registry.sig").read_text().strip(), validate=True)

        self.assertEqual(len(signature), 64)
        try:
            from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
        except ImportError:  # stdlib has no Ed25519 verifier below 3.13
            self.skipTest("cryptography is not installed")
        Ed25519PublicKey.from_public_bytes(base64.b64decode(public_key)).verify(signature, registry)

    def test_position_setting_is_removed_and_ios_badges_always_lead(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()
        additions = "\n".join(line[1:] for line in patch.splitlines() if line.startswith("+") and not line.startswith("+++"))
        self.assertNotIn("supporterBadgesOnLeft", additions)
        self.assertGreaterEqual(additions.count("currentVerifiedIconContent = .animation"), 2)
        self.assertGreaterEqual(additions.count("titleVerifiedIcon = .emojiStatus"), 2)
        self.assertGreaterEqual(additions.count("verifiedIcon = .ayuDeveloper"), 1)

    def test_ios_developer_badges_use_the_leading_name_slot(self):
        patch = (ROOT / "patches" / "100gram-port.patch").read_text()

        self.assertIn("case ayuDeveloper(documentId: Int64, text: String?)", patch)
        self.assertIn("verifiedIcon = .ayuDeveloper", patch)
        self.assertIn("titleVerifiedIcon = .emojiStatus", patch)
        self.assertIn("currentVerifiedIconContent = .animation", patch)
        self.assertIn('replacingOccurrences(of: "(name)"', patch)


if __name__ == "__main__":
    unittest.main()
