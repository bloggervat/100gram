# Native build baseline

The iOS port targets Telegram-iOS 13.2 at commit `24638bc69bd083981b178dd1e7f921eebbf7fc46`. Source preparation and portable checks were verified on Linux on 2026-11-30. Native compilation requires macOS and Xcode; results are tracked in TEST_RESULTS.md.

## Configured GitHub pipeline

Repository: https://github.com/neosay-dev/VoidGram . The pipeline uses the xcode-27 ARM runner and explicitly selects Xcode_27.1.app. The runner-images manifest lists macOS 27 and Xcode 27.1; the actual job independently checks these versions.

Run `Native iOS port` from Actions. It applies the port, runs Python tests, checks changed Swift and actual model sources, then builds the patched app. Device release_arm64 is the default; debug_arm64 and debug_sim_arm64 are available manually. Changes to the port on main also trigger the release build. TELEGRAM_API_ID and TELEGRAM_API_HASH must be configured in Actions Secrets. Outputs are unsigned native compilation artifacts; installation requires a separate signing process.

The repository contains upstream.json plus the consolidated patches/voidgram-port.patch; ci/prepare.py checks the pinned commit before applying it and copies the app resources. The patch replaces the earlier sequence of feature patches. Port Make.py exposes unsigned packaging through --disableProvisioningProfiles.

For unsigned device compilation, ci/build.py applies unsigned-build-rules.patch to the exact pinned rules_apple submodule. An explicit `ayu_unsigned_compilation` feature skips profile embedding, paired with rules_apple's existing `disable_legacy_signing` feature. Normal signed builds do not enable these features. App sources remain unchanged in the baseline, but its packaging is deliberately unsigned. No fabricated provisioning profile is generated. iOS still requires legitimate signing for installation.

## Exact current upstream pins

`versions.json` at the pinned upstream commit: app 13.2, Xcode 27.1, macOS 27, Bazel 9.2.0. Bazel pin includes SHA-256 `dd466352a3e4d3581b8898740ee1ff208866ccbe25f8d367c5dcb950219587e6`. `Telegram/BUILD` sets minimum iOS to 15.0. Do not use version-check overrides as evidence of compatibility.

## Own configuration

On a macOS machine matching the pins, work inside Telegram-iOS. Copy `build-system/template_minimal_development_configuration.json` to an ignored local configuration. Set your own bundle_id, api_id/api_hash (https://my.telegram.org/apps), and team_id. Never commit credentials, certificates or profiles. Keep extension bundle IDs, app groups and entitlements consistent with your own identity. APNs and distribution capabilities require separate validation.

Upstream project-generation command, with local placeholders:

```sh
python3 build-system/Make/Make.py \
  --cacheDir="$HOME/telegram-bazel-cache" \
  generateProject \
  --configurationPath=/absolute/path/own-development.json \
  --xcodeManagedCodesigning
```

Upstream device release build pattern (not yet executed):

```sh
python3 build-system/Make/Make.py \
  --cacheDir="$HOME/telegram-bazel-cache" \
  build \
  --configurationPath=/absolute/path/own-distribution.json \
  --codesigningInformationPath=/absolute/path/own-signing-directory \
  --buildNumber=1 \
  --configuration=release_arm64
```

Follow README.md for profile layout and simulator provisioning options. Inspect all application/extension entitlements before configuring signing. Initialize the pinned dependencies with `git submodule update --init --recursive`. The recovered checkout has 13 Git submodule entries, including Bazel rules and native engines; many other directories named submodules are ordinary tracked source trees. The first cloud build established that omitting these dependencies fails at rules_swift resolution.

## Windows and CI

Windows is the editing/orchestration environment. Compilation, simulator verification and signing run on macOS with Xcode. The CI workflow checks toolchain pins and reports available disk resources. This task uses the user's existing remote repository.

Before release: verify the produced arm64 device bundle, signature/profiles/entitlements, install on the target iPhone, exercise real authentication and messaging, and record artifact hash plus test results. An unsigned archive or simulator bundle is not a verified installable IPA.
