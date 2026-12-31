#!/bin/bash
# Called only by the main-branch app-store-connect job.
set -euo pipefail

current_main() {
  local sha
  sha=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
  expected=${EXPECTED_MAIN_SHA:-$GITHUB_SHA}
  if [[ "$sha" != "$expected" ]]; then
    echo "App Store submission skipped for superseded commit $expected. TestFlight upload succeeded." | tee -a "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
}
read_versions() {
  asc versions list --app "$ASC_APP_ID" --platform IOS --paginate |
    jq -c '[.data[].attributes | {version: .versionString, state: (.appVersionState // .appStoreState)}]'
}
latest_live() {
  jq -r '[.[] | select(.state == "READY_FOR_DISTRIBUTION" or .state == "READY_FOR_SALE")]
    | max_by(.version | split(".") | map(tonumber)) | .version // empty' <<< "$1"
}

asc apps view --id "$ASC_APP_ID" | jq -e '.data.attributes.bundleId == "com.asherlc.crux"'
versions=$(read_versions)
live=$(latest_live "$versions")
version=1.0
if [[ -n "$live" ]]; then version="1.0.$GITHUB_RUN_NUMBER"; fi
build=$((GITHUB_RUN_NUMBER * 1000 + GITHUB_RUN_ATTEMPT))

phone=$(jq -er '.[0].udid' <<< "$PHONE_PROFILES")
watch=$(jq -er '.[0].udid' <<< "$WATCH_PROFILES")
archive="$RUNNER_TEMP/Crux.xcarchive"
entitlements=Crux.entitlements
if [[ -n "${DOFEK_CLIENT_ID:-}" || -n "${DOFEK_HOST:-}" ]]; then
  : "${DOFEK_CLIENT_ID:?Missing Dofek public client ID}" "${DOFEK_HOST:?Missing Dofek callback host}"
  entitlements=Dofek.entitlements
fi
time xcodebuild archive -project Apple/Crux.xcodeproj -scheme Crux \
  -destination 'generic/platform=iOS' -resultBundlePath "$RUNNER_TEMP/Crux.xcresult" -archivePath "$archive" \
  DOFEK_CLIENT_ID="${DOFEK_CLIENT_ID:-}" DOFEK_HOST="${DOFEK_HOST:-}" CRUX_PHONE_ENTITLEMENTS="$entitlements" \
  MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$build" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="Apple Distribution" \
  CRUX_PHONE_PROFILE="$phone" CRUX_WATCH_PROFILE="$watch" \
  COMPILATION_CACHE_ENABLE_CACHING=YES -quiet -showBuildTimingSummary
app="$archive/Products/Applications/Crux.app"
codesign --verify --deep --strict "$app"
test -x "$app/Watch/CruxWatch.app/CruxWatch"
for bundle in "$app" "$app/Watch/CruxWatch.app"; do
  test "$(plutil -extract CFBundleShortVersionString raw "$bundle/Info.plist")" = "$version"
  test "$(plutil -extract CFBundleVersion raw "$bundle/Info.plist")" = "$build"
  test "$(plutil -extract DTPlatformVersion raw "$bundle/Info.plist" | cut -d. -f1)" -ge 27
  test "$(plutil -extract ITSAppUsesNonExemptEncryption raw "$bundle/Info.plist")" = false
done

options="$RUNNER_TEMP/ExportOptions.plist"
plutil -create xml1 "$options"
plutil -insert method -string app-store-connect "$options"
plutil -insert signingStyle -string manual "$options"
plutil -insert teamID -string "$APPLE_TEAM_ID" "$options"
plutil -insert manageAppVersionAndBuildNumber -bool NO "$options"
plutil -insert provisioningProfiles -json "$(jq -n --arg phone "$phone" --arg watch "$watch" \
  '{"com.asherlc.crux":$phone,"com.asherlc.crux.watchkitapp":$watch}')" "$options"
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$options" -exportPath "$RUNNER_TEMP/export"
ipa="$RUNNER_TEMP/export/Crux.ipa"
build_id=$(asc builds upload --app "$ASC_APP_ID" --ipa "$ipa" --wait | jq -er '.buildId')
echo "Uploaded Crux $version ($build) to TestFlight as $build_id." >> "$GITHUB_STEP_SUMMARY"
current_main
versions=$(read_versions)
latest_live_after_upload=$(latest_live "$versions")
if [[ "$latest_live_after_upload" != "$live" ]]; then
  echo "TestFlight upload succeeded. App Store submission deferred because the live version changed during upload." | tee -a "$GITHUB_STEP_SUMMARY"
  exit 0
fi

# Never replace another draft or interrupt an existing review.
if jq -e --arg version "$version" 'any(.[];
    (.state | IN("READY_FOR_DISTRIBUTION", "READY_FOR_SALE", "REPLACED_WITH_NEW_VERSION",
      "REMOVED_FROM_SALE", "DEVELOPER_REMOVED_FROM_SALE") | not)
    and (.version != $version or .state != "PREPARE_FOR_SUBMISSION"))' <<< "$versions" >/dev/null; then
  echo "TestFlight upload complete. App Store submission deferred because an existing App Store version needs review or approval." | tee -a "$GITHUB_STEP_SUMMARY"
  exit 0
fi

if [[ -n "$live" ]]; then
  stage=(asc release stage --app "$ASC_APP_ID" --version "$version" --platform IOS
         --build-id "$build_id" --copy-metadata-from "$live" --checkpoint-file "$RUNNER_TEMP/stage.json")
  "${stage[@]}" --dry-run
  "${stage[@]}" --confirm
else
  # The first version already exists with the listing and its launch metadata.
  asc versions attach-build --app "$ASC_APP_ID" --version "$version" --platform IOS --build-id "$build_id"
fi
version_id=$(asc versions list --app "$ASC_APP_ID" --platform IOS --version "$version" |
  jq -er '.data | select(length == 1) | .[0] | select((.attributes.appVersionState // .attributes.appStoreState) == "PREPARE_FOR_SUBMISSION") | .id')
asc versions update --version-id "$version_id" --release-type AFTER_APPROVAL
asc validate --app "$ASC_APP_ID" --version-id "$version_id" --platform IOS --ipa "$ipa"
review=(asc review submit --app "$ASC_APP_ID" --version-id "$version_id" --build-id "$build_id")
"${review[@]}" --dry-run
"${review[@]}" --confirm
echo "Submitted Crux $version ($build) for automatic release after approval." >> "$GITHUB_STEP_SUMMARY"
