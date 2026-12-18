#!/usr/bin/env bash
set -euo pipefail

repo=G1NYU/TSUGI
tag=v0.9.1
branch=research/tsugi-0.9.1-rc
manifest=.github/tsugi-release-v0.9.1.json
notes=docs/releases/v0.9.1.md
test "$GITHUB_REPOSITORY" = "$repo"
test "$GITHUB_REF" = refs/heads/release-preparation/v0.9.1

jq -e --arg tag "$tag" '
  (keys|sort)==(["tag","commit","run_id","run_attempt","setup_artifact_id","setup_archive_sha256",
    "portable_artifact_id","portable_archive_sha256","installer_sha256"]|sort) and .tag==$tag and
  (.commit|type=="string" and test("^[0-9a-f]{40}$")) and
  ([.run_id,.run_attempt,.setup_artifact_id,.portable_artifact_id]|all(.[];type=="string" and test("^[1-9][0-9]{0,19}$"))) and
  ([.setup_archive_sha256,.portable_archive_sha256,.installer_sha256]|all(.[];type=="string" and test("^[0-9a-f]{64}$")))
' "$manifest" >/dev/null
commit=$(jq -er .commit "$manifest")
run=$(jq -er .run_id "$manifest")
attempt=$(jq -er .run_attempt "$manifest")
setup_id=$(jq -er .setup_artifact_id "$manifest")
setup_digest=$(jq -er .setup_archive_sha256 "$manifest")
portable_id=$(jq -er .portable_artifact_id "$manifest")
portable_digest=$(jq -er .portable_archive_sha256 "$manifest")
exe_digest=$(jq -er .installer_sha256 "$manifest")
test "$(git rev-parse HEAD^)" = "$commit"
test "$(git rev-parse "$commit^{tree}")" = "$(git rev-parse "$commit^1^{tree}")"
diff -u <(printf '%s\n' .github/scripts/tsugi-publish-v0.9.1.sh "$manifest" .github/workflows/tsugi-publish-v0.9.1.yml "$notes") <(git diff --name-only "$commit" HEAD)
[[ "$PREVIOUS_COMMIT" =~ ^[0-9a-f]{40}$ ]]
git merge-base --is-ancestor "$PREVIOUS_COMMIT" "$commit"
test "$PREVIOUS_COMMIT" != "$commit"
# The desktop updater uses this REST comparison, rather than a version guess.
gh api "repos/$repo/compare/$PREVIOUS_COMMIT...$commit?per_page=1" |
  jq -e --arg old "$PREVIOUS_COMMIT" '
    .status=="ahead" and .base_commit.sha==$old and .merge_base_commit.sha==$old and .behind_by==0 and .ahead_by>0
  ' >/dev/null

gh api "repos/$repo/actions/runs/$run" | jq -e --arg commit "$commit" --arg branch "$branch" --arg attempt "$attempt" '
  .head_sha==$commit and .head_branch==$branch and (.run_attempt|tostring)==$attempt and
  .path==".github/workflows/tsugi-windows-release-candidate.yml" and .status=="completed" and .conclusion=="success"
' >/dev/null
gh api "repos/$repo/actions/runs/$run/attempts/$attempt/jobs?per_page=100" > jobs.json
jq -e '
  ([.jobs[]|select(.conclusion=="success")|.name]|sort)==["installer","media-tools","package","web","windows-x64"] and
  ([.jobs[]|select(.name=="web")|.steps[]|select(.conclusion=="success")|.name] |
   contains(["Verify the release candidate is the Windows-approved app tree","Run pnpm -F @aiostreams/web typecheck","Run pnpm -F @aiostreams/web lint","Browser interaction smoke (no desktop packaging)"])) and
  ([.jobs[]|select(.name=="package")|.steps[]|select(.conclusion=="success")|.name] |
   index("Verify downloadable portable ZIP and build identity") != null) and
  ([.jobs[]|select(.name=="installer")|.steps[]|select(.conclusion=="success")|.name] |
   contains(["Verify current-user installation, native tools, upgrade and uninstall","Verify all-users Program Files installation and Reader preparation","Verify upgrade from the current public TSUGI release","Verify downloadable setup EXE"]))
' jobs.json >/dev/null
installer_job=$(jq -er '.jobs[]|select(.name=="installer")|.id' jobs.json)
gh api --allow-escape-sequences "repos/$repo/actions/jobs/$installer_job/logs" > windows.log
grep -Fq "PASS: downloadable installer matches the verified install test. SHA256=$exe_digest" windows.log
grep -Fq "PASS: preserved data upgrading TSUGI 0.9.0-beta.2 to 0.9.1 in the same folder and scope." windows.log

fetch_artifact() {
  local id="$1" name="$2" digest="$3" file="$4"
  gh api "repos/$repo/actions/artifacts/$id" | jq -e --arg name "$name" --arg run "$run" --arg commit "$commit" --arg branch "$branch" --arg digest "sha256:$digest" '
    .name==$name and .expired==false and .digest==$digest and
    (.workflow_run.id|tostring)==$run and .workflow_run.head_sha==$commit and .workflow_run.head_branch==$branch
  ' >/dev/null
  gh api "repos/$repo/actions/artifacts/$id/zip" > "$file"
  printf '%s  %s\n' "$digest" "$file" | sha256sum --strict -c
}
fetch_artifact "$setup_id" Tsugi-Windows-x64-Setup "$setup_digest" setup.zip
fetch_artifact "$portable_id" Tsugi-Windows-x64-test "$portable_digest" portable-wrapper.zip
export repo tag branch commit run attempt exe_digest
python - <<'PY2'
from hashlib import file_digest
import json
import os
from pathlib import Path
from zipfile import ZipFile

vars = os.environ
setup_names = {"Tsugi-windows-x64-setup.exe", "SHA256SUMS.txt", "INSTALLER-INFO.json"}
portable_name = "Tsugi-windows-x64-test.zip"
with ZipFile("setup.zip") as z:
    assert sorted(z.namelist()) == sorted(setup_names)
    z.extractall("accepted", sorted(setup_names))
with ZipFile("portable-wrapper.zip") as z:
    assert z.namelist() == [portable_name]
    z.extract(portable_name)
root = Path("accepted")
def digest(path):
    with open(path, "rb") as f:
        return file_digest(f,"sha256").hexdigest()
info = json.loads((root / "INSTALLER-INFO.json").read_text(encoding="utf-8-sig"))
assert info["tag"] == vars["tag"]
assert info["installer_sha256"] == digest(root / "Tsugi-windows-x64-setup.exe") == vars["exe_digest"]
assert info["portable_payload_sha256"] == digest(portable_name)
with (root / "Tsugi-windows-x64-setup.exe").open("rb") as f:
    assert f.read(2) == b"MZ"
assert (root / "SHA256SUMS.txt").read_text(encoding="utf-8-sig").strip() == vars["exe_digest"] + "  Tsugi-windows-x64-setup.exe"
with ZipFile(portable_name) as z:
    assert z.namelist().count("BUILD-INFO.json") == 1
    packaged = json.loads(z.read("BUILD-INFO.json").decode("utf-8-sig"))
    assert set([
        "LICENSE", "current/vault-tools/source/COPYING",
        "current/vault-tools/source/aria2-next-3.1.2-source.tar.gz",
        "current/media-tools/source/ffmpeg-8.1.2-source.tar.gz",
        "current/reader-redo-source/kotatsu-redo-upstream.zip",
    ]) <= set(z.namelist())
for record in (info, packaged):
    for field, value in {"repository":vars["repo"],"commit":vars["commit"],"run_id":vars["run"],
                         "run_attempt":vars["attempt"],"architecture":"windows-x64"}.items():
        assert str(record[field]) == value, (field, record[field], value)
assert packaged["ref"] == "refs/heads/" + vars["branch"]
print("Verified exact setup, corresponding-source payload and BUILD-INFO.")
PY2

# Require an exact lightweight tag. Refuse to replace an existing tag or asset.
validate_tag() {
  gh api "repos/$repo/git/ref/tags/$tag" |
    jq -e --arg commit "$commit" '.object.type=="commit" and .object.sha==$commit' >/dev/null
}
tmp_notes=$(mktemp)
cat "$notes" > "$tmp_notes"
printf '\n\nWindows validation: https://github.com/%s/actions/runs/%s\n' "$repo" "$run" >> "$tmp_notes"
[[ $(wc -m <"$tmp_notes") -lt 12000 ]]
check_latest() { gh api "repos/$repo/releases/latest" | jq -er .tag_name; }
verify_live_updater_metadata() {
  gh api "repos/$repo/releases/latest" |
    jq -e --arg tag "$tag" --arg commit "$commit" --arg base "https://github.com/$repo/releases/download/$tag/" --arg exe "sha256:$exe_digest" '
      .tag_name==$tag and .target_commitish==$commit and .draft==false and .prerelease==false and
      any(.assets[];.name=="Tsugi-windows-x64-setup.exe" and .browser_download_url==($base+.name) and .size>0 and .size<=2147483648 and .digest==$exe) and
      any(.assets[];.name=="SHA256SUMS.txt" and .browser_download_url==($base+.name) and .size>0 and .size<=16384)
    ' >/dev/null
}
latest=$(check_latest)
[[ "$latest" = v0.9.0 || "$latest" = "$tag" ]]

gh api --paginate --slurp "repos/$repo/releases?per_page=100" |
  jq -e --arg tag "$tag" '[.[][]|select(.tag_name==$tag)] | select(length<=1)' > existing.json
if [[ $(jq length existing.json) = 0 ]]; then
  jq -n --arg tag "$tag" --arg commit "$commit" --rawfile body "$tmp_notes" '
    {tag_name:$tag,target_commitish:$commit,name:("TSUGI "+$tag),body:$body,draft:true,prerelease:false}
  ' | gh api --method POST "repos/$repo/releases" --input - > release.json
else
  jq -e '.[0]' existing.json > release.json
fi
release_id=$(jq -er --arg tag "$tag" --arg commit "$commit" --rawfile notes "$tmp_notes" '
  select(.tag_name==$tag and .target_commitish==$commit and .prerelease==false and .body==$notes)|.id
' release.json)
api="repos/$repo/releases/$release_id"
upload="https://uploads.github.com/$api/assets"
sha_file_digest=$(sha256sum accepted/SHA256SUMS.txt | cut -d' ' -f1)
verify_assets() {
  gh api "$api" | jq -e --arg exe "sha256:$exe_digest" --arg sums "sha256:$sha_file_digest" --argjson draft "$1" '
    .draft==$draft and .prerelease==false and
    ([.assets[].name]|sort)==["SHA256SUMS.txt","Tsugi-windows-x64-setup.exe"] and
    any(.assets[];.name=="Tsugi-windows-x64-setup.exe" and .state=="uploaded" and .digest==$exe) and
    any(.assets[];.name=="SHA256SUMS.txt" and .state=="uploaded" and .digest==$sums)
  ' >/dev/null
}
if jq -e '.draft==false' release.json >/dev/null; then
  validate_tag
  verify_assets false
  verify_live_updater_metadata
  exit 0
fi
gh api "$api" | jq -e --arg url "$upload{?name,label}" '
  .draft==true and .upload_url==$url and
  all(.assets[]; .name=="Tsugi-windows-x64-setup.exe" or .name=="SHA256SUMS.txt")
' >/dev/null
upload_asset() {
  local file="$1" digest="$2" mime="$3" existing
  existing=$(gh api "$api" | jq -ce --arg file "$file" '[.assets[]|select(.name==$file)]|select(length<=1)')
  if [[ $(jq length <<<"$existing") = 1 ]]; then
    jq -e --arg digest "sha256:$digest" '.[0]|.state=="uploaded" and .digest==$digest' <<<"$existing" >/dev/null
  else
    curl -fsS --connect-timeout 25 --max-time 600 \
      -H "Authorization: Bearer $GH_TOKEN" -H "Content-Type: $mime" \
      --data-binary "@accepted/$file" "$upload?name=$file" |
      jq -e --arg file "$file" --arg digest "sha256:$digest" \
        '.name==$file and .state=="uploaded" and .digest==$digest' >/dev/null
  fi
}
upload_asset Tsugi-windows-x64-setup.exe "$exe_digest" application/octet-stream
upload_asset SHA256SUMS.txt "$sha_file_digest" text/plain
for ((i=0;i<12;i++)); do verify_assets true && break; sleep 5; done
verify_assets true
test "$(check_latest)" = v0.9.0
if ! gh api "repos/$repo/git/matching-refs/tags/$tag" |
      jq -e --arg ref "refs/tags/$tag" 'any(.[];.ref==$ref)' >/dev/null; then
  gh api --method POST "repos/$repo/git/refs" -f ref="refs/tags/$tag" -f sha="$commit" >/dev/null
fi
validate_tag
gh api --method PATCH "$api" -F draft=false -f make_latest=true >/dev/null
for ((i=0;i<12;i++)); do
  if verify_assets false && [[ $(check_latest) = "$tag" ]]; then break; fi
  sleep 5
done
validate_tag
verify_assets false
verify_live_updater_metadata
echo "Published https://github.com/$repo/releases/tag/$tag, setup SHA-256 $exe_digest"
