#!/usr/bin/env python3
"""Apply the native port patches only to their pinned upstream source tree."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
from port_sources import missing_port_sources

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
source = args.source.resolve()
pin = json.loads((root / "upstream.json").read_text())
actual = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=source, text=True).strip()
if actual != pin["commit"]:
    raise SystemExit("Upstream commit differs from upstream.json; refusing to apply a mismatched patch")
patches = [
    root / "patches" / "100gram-port.patch",
    # Truthful local-first UI copy; the next overlay adds opt-in authenticated profile sync.
    root / "patches" / "100gram-profile-truthfulness.patch",
]
for patch in patches:
    # The port patch contains Git binary sections; --recount rewrites hunk boundaries
    # across those sections and makes Git misclassify later new-file diffs as depending
    # on old contents. Keep the original, generated hunk counts intact.
    # The follow-up has one zero-context hunk targeting a line inserted by the main patch.
    apply_flags = ["--unidiff-zero"] if patch.name == "100gram-profile-truthfulness.patch" else []
    subprocess.run(["git", "apply", *apply_flags, "--check", str(patch)], cwd=source, check=True)
    subprocess.run(["git", "apply", *apply_flags, str(patch)], cwd=source, check=True)

# Install the profile sync Swift sources and wire them into the generated tree using
# exact source anchors. This avoids brittle zero-context line-number patches.
subprocess.run(
    [sys.executable, str(root / "ci" / "apply_profile_sync.py"), str(source)],
    cwd=root,
    check=True,
)

# The legacy overlay depends on the profile settings row installed above.
legacy = root / "patches" / "100gram-legacy.patch"
for flags in (["--check"], []):
    subprocess.run(["git", "apply", *flags, str(legacy)], cwd=source, check=True)
for name, folder in (("AyuLegacy.swift", "Display/Source"), ("AyuLegacySettings.swift", "SettingsUI/Sources")):
    shutil.copy2(root / "ci" / "legacy" / name, source / "submodules" / folder / name)

# The largest in-app logo is 100 pt (AyuSettingsHeaderItem); the icon picker is
# at most 72 pt. Ship 300 px previews for 3x screens instead of decoding 1254 px
# launcher artwork in these rows. Icon Composer keeps its full-size originals.
for name in ("Brand", "Blue", "Graphite"):
    preview = root / "assets/branding/previews" / (name + ".png")
    image_set = source / "submodules/TelegramUI/Images.xcassets/AyuGram" / (name + ".imageset")
    shutil.copy2(preview, image_set / "AyuGram.png")
    contents_path = image_set / "Contents.json"
    contents = json.loads(contents_path.read_text())
    contents["images"][0]["scale"] = "3x"
    contents_path.write_text(json.dumps(contents, indent=2) + "\n")

# 100gram artwork replaces the launcher icons the patches ship: the full-bleed
# Icon Composer layers and the glass icons' backdrop and glass logo.
ayugram = root / "assets/branding/100gram"
icons = source / "Telegram/Telegram-iOS"
for name, folder in (("Brand", "Telegram"), ("Blue", "AyuBlue"), ("Graphite", "AyuGraphite")):
    shutil.copy2(ayugram / (name + ".png"), icons / (folder + ".icon") / "Assets" / "AyuGram.png")
for name in ("GlassBlue", "GlassGraphite"):
    for layer in ("Background", "Logo"):
        shutil.copy2(ayugram / f"{name}-{layer}.png", icons / f"Ayu{name}.icon" / "Assets" / f"{layer}.png")
    shutil.copy2(ayugram / f"{name}-Preview.png", source / "submodules/TelegramUI/Images.xcassets/AyuGram" / f"{name}.imageset" / "AyuGram.png")

# The classic styles, redrawn with the 100gram mark (assets/branding/100gram/styles.py), and
# the MeiMei mascot in the Chibi slot. Each is one full-bleed layer on its own background colour;
# the picker shows a 300 px preview. Chibi2 is gone.
classic_fills = {
    "Default": "#2B2242", "Alt": "#9C7CFF", "Discord": "#5865F2", "Spotify": "#121212",
    "Extera": "#E53935", "Nothing": "#F4F4F4", "Bard": "#FFFFFF", "Yaplus": "#FBF4F8",
    "Win95": "#008080", "Chibi": "#2A282A", "Extera2": "#E53935",
}
classic_art = {"Chibi": "MeiMei"}
shutil.rmtree(icons / "AyuOriginalChibi2.icon")
shutil.rmtree(source / "submodules/TelegramUI/Images.xcassets/AyuGram/OriginalChibi2.imageset")
for name, fill in classic_fills.items():
    art = classic_art.get(name, name)
    bundle = icons / f"AyuOriginal{name}.icon"
    for old in (bundle / "Assets").iterdir():
        old.unlink()
    shutil.copy2(ayugram / "classic" / f"{art}.png", bundle / "Assets" / "AyuGram.png")
    icon = json.loads((bundle / "icon.json").read_text())
    red, green, blue = (int(fill[i:i + 2], 16) / 255 for i in (1, 3, 5))
    icon["fill"] = {"solid": f"extended-srgb:{red:.5f},{green:.5f},{blue:.5f},1.00000"}
    for group in icon["groups"]:
        for layer in group["layers"]:
            layer["image-name"] = "AyuGram.png"
            layer["name"] = f"100gram {art}"
            layer.pop("position", None)
    (bundle / "icon.json").write_text(json.dumps(icon, indent=2) + "\n")

    image_set = source / "submodules/TelegramUI/Images.xcassets/AyuGram" / f"Original{name}.imageset"
    for old in image_set.iterdir():
        old.unlink()
    shutil.copy2(ayugram / "classic" / f"{art}-Preview.png", image_set / "AyuGram.png")
    contents = {"images": [{"idiom": "universal", "filename": "AyuGram.png", "scale": "3x"}], "info": {"author": "xcode", "version": 1}}
    (image_set / "Contents.json").write_text(json.dumps(contents, indent=2) + "\n")

# iOS caches each alternate icon's flat rendering by its name, so MeiMei under the old
# AyuOriginalChibi name kept showing the chibi outside the clear appearance. A new name
# makes SpringBoard render it afresh.
(icons / "AyuOriginalChibi.icon").rename(icons / "AyuMeiMei.icon")

# Easter egg (Settings → 100gram → More → Other): @natsuk1n_dev's music, played from the bundle.
shutil.copy2(root / "assets/easter/NatsukinMusic.mp3", source / "submodules/TelegramUI/Resources/NatsukinMusic.mp3")

for badge_name in ("ExteraBadge", "ExteraDeveloperBadge"):
    badge_src = root / "assets" / "branding" / f"{badge_name}.imageset"
    if badge_src.is_dir():
        badge_dst = source / "submodules" / "TelegramUI" / "Images.xcassets" / "AyuGram" / f"{badge_name}.imageset"
        badge_dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(badge_src, badge_dst, dirs_exist_ok=True)

app_badge_src = root / "assets" / "branding" / "AppBadge@3x.png"
if app_badge_src.is_file():
    app_badge_dst = source / "submodules" / "TelegramUI" / "Images.xcassets" / "Components" / "AppBadge.imageset" / "AppBadge@3x.png"
    app_badge_dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(app_badge_src, app_badge_dst)

# TelegramUIResources includes Resources/**/* in the application bundle.
font_src = root / "assets" / "fonts" / "YSMusic-HeadlineBold.ttf"
font_dst = source / "submodules" / "TelegramUI" / "Resources" / font_src.name
font_dst.parent.mkdir(parents=True, exist_ok=True)
shutil.copy2(font_src, font_dst)

# 100gram settings pull-down easter egg image, bundled the same way.
eblan_src = root / "assets" / "easter" / "AyuEblan.png"
if eblan_src.is_file():
    shutil.copy2(eblan_src, source / "submodules" / "TelegramUI" / "Resources" / eblan_src.name)

# Creator badge artwork provided for the owner profile. It has a transparent background.
creator_badge = root / "assets" / "branding" / "100gram" / "donor-badge-image-1.png"
shutil.copy2(creator_badge, source / "submodules" / "TelegramUI" / "Resources" / "100gramCreatorBadge.png")

# Bubble skins (AyuBubbleSkin.swift): the gold frame's 9-slice and ornaments and the grey
# skin's pattern tile, loaded from the bundle by name. Rebuilt by assets/bubbles/*.py.
for bubble_asset in sorted((root / "assets" / "bubbles").glob("100gramBubble*@3x.png")):
    shutil.copy2(bubble_asset, source / "submodules" / "TelegramUI" / "Resources" / bubble_asset.name)
# The first screen's logo and the wallpapers offered in Themes, colours & badges, by name too.
shutil.copy2(root / "assets" / "welcome" / "100gramWelcomeLogo@3x.png", source / "submodules" / "TelegramUI" / "Resources" / "100gramWelcomeLogo@3x.png")
for wallpaper in sorted((root / "assets" / "wallpapers").glob("100gramWallpaper*.jpg")):
    shutil.copy2(wallpaper, source / "submodules" / "TelegramUI" / "Resources" / wallpaper.name)

missing = missing_port_sources(source)
if missing:
    raise SystemExit("Port patch is missing required native source files:\n" + "\n".join(missing))
print("Applied native 100gram changes to " + actual)
