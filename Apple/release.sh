#!/bin/bash
# Called only by the main-branch app-store-connect job.
set -euo pipefail

current_main() {
  local sha
  sha=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
  if [[ "$sha" != "$GITHUB_SHA" ]]; then
    echo "Skipping superseded commit $GITHUB_SHA." | tee -a "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
}
current_main
asc apps view --id "$ASC_APP_ID" | jq -e '.data.attributes.bundleId == "com.asherlc.crux"'
versions=$(asc versions list --app "$ASC_APP_ID" --platform IOS --paginate |
  jq -c '[.data[].attributes | {version: .versionString, state: (.appVersionState // .appStoreState)}]')
live=$(jq -r '[.[] | select(.state == "READY_FOR_DISTRIBUTION" or .state == "READY_FOR_SALE")]
  | max_by(.version | split(".") | map(tonumber)) | .version // empty' <<< "$versions")
version=1.0
if [[ -n "$live" ]]; then version="1.0.$GITHUB_RUN_NUMBER"; fi
build=$((GITHUB_RUN_NUMBER * 1000 + GITHUB_RUN_ATTEMPT))

# Never replace another draft or interrupt an existing review.
if jq -e --arg version "$version" 'any(.[];
    (.state | IN("READY_FOR_DISTRIBUTION", "READY_FOR_SALE", "REPLACED_WITH_NEW_VERSION",
      "REMOVED_FROM_SALE", "DEVELOPER_REMOVED_FROM_SALE") | not)
    and (.version != $version or .state != "PREPARE_FOR_SUBMISSION"))' <<< "$versions" >/dev/null; then
  echo "Release deferred. An existing App Store version needs review or approval." | tee -a "$GITHUB_STEP_SUMMARY"
  exit 0
fi

phone=$(jq -er '.[0].udid' <<< "$PHONE_PROFILES")
watch=$(jq -er '.[0].udid' <<< "$WATCH_PROFILES")
archive="$RUNNER_TEMP/Crux.xcarchive"
xcodebuild archive -quiet -project Apple/Crux.xcodeproj -scheme Crux \
  -destination 'generic/platform=iOS' -archivePath "$archive" \
  MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$build" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="Apple Distribution" \
  CRUX_PHONE_PROFILE="$phone" CRUX_WATCH_PROFILE="$watch"
app="$archive/Products/Applications/Crux.app"
codesign --verify --deep --strict "$app"
for bundle in "$app" "$app/Watch/CruxWatch.app"; do
  test "$(plutil -extract CFBundleShortVersionString raw "$bundle/Info.plist")" = "$version"
  test "$(plutil -extract CFBundleVersion raw "$bundle/Info.plist")" = "$build"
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
current_main
build_id=$(asc builds upload --app "$ASC_APP_ID" --ipa "$ipa" --wait | jq -er '.buildId')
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
