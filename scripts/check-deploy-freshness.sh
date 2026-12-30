#!/usr/bin/env bash
set -euo pipefail

workflow_file="${WORKFLOW_FILE:-.github/workflows/ci.yml}"
ignored_patterns=()

load_paths_ignore() {
  if [ ! -f "$workflow_file" ]; then
    echo "::error::Workflow file not found: ${workflow_file}"
    exit 1
  fi

  local in_on=0
  local in_push=0
  local push_indent=0
  local in_paths_ignore=0
  local pi_indent=0
  local line trimmed leading indent raw pat

  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [[ "$line" =~ ^[[:space:]]*(#.*)?$ ]]; then
      continue
    fi

    leading="${line%%[! ]*}"
    indent="${#leading}"

    if [ "$in_on" -eq 0 ]; then
      if [[ "$line" =~ ^on:[[:space:]]*(#.*)?$ ]]; then
        in_on=1
      fi
      continue
    fi

    if [ "$indent" -eq 0 ]; then
      break
    fi

    if [ "$in_push" -eq 0 ]; then
      if [[ "$line" =~ ^[[:space:]]+push:[[:space:]]*(#.*)?$ ]]; then
        in_push=1
        push_indent="$indent"
      fi
      continue
    fi

    if [ "$indent" -le "$push_indent" ]; then
      in_push=0
      in_paths_ignore=0
      continue
    fi

    if [ "$in_paths_ignore" -eq 0 ]; then
      if [[ "$line" =~ ^[[:space:]]+paths-ignore:[[:space:]]*(#.*)?$ ]]; then
        in_paths_ignore=1
        pi_indent="$indent"
      fi
      continue
    fi

    if [ "$indent" -le "$pi_indent" ]; then
      break
    fi

    if [[ "$line" =~ ^[[:space:]]+-[[:space:]]+(.+)$ ]]; then
      raw="${BASH_REMATCH[1]}"
      # Trim leading and trailing whitespace
      trimmed="${raw#"${raw%%[![:space:]]*}"}"
      trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
      if [[ "$trimmed" =~ ^\'([^\']*)\'([[:space:]]*(#.*)?)?$ ]]; then
        pat="${BASH_REMATCH[1]}"
      elif [[ "$trimmed" =~ ^\"([^\"]*)\"([[:space:]]*(#.*)?)?$ ]]; then
        pat="${BASH_REMATCH[1]}"
      else
        pat="${trimmed%%[[:space:]]#*}"
        pat="${pat%"${pat##*[![:space:]]}"}"
      fi

      if [ -z "$pat" ]; then
        echo "::error::Failed to parse empty on.push.paths-ignore entry in ${workflow_file}"
        exit 1
      fi

      # In bash glob matching, `*` matches across `/`, so trailing `/**` maps to `/*`.
      if [[ "$pat" == *'/**' ]]; then
        pat="${pat%/\*\*}/*"
      fi
      ignored_patterns+=("$pat")
    fi
  done < "$workflow_file"

  if [ "${#ignored_patterns[@]}" -eq 0 ]; then
    echo "::error::Failed to parse on.push.paths-ignore from ${workflow_file}"
    exit 1
  fi
}

is_ignored_path() {
  local path="$1"
  local pat
  for pat in "${ignored_patterns[@]}"; do
    # shellcheck disable=SC2053
    if [[ "$path" == $pat ]]; then
      return 0
    fi
  done
  return 1
}

skip_deploy() {
  local msg="$1"
  echo "$msg"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    echo "$msg" >> "$GITHUB_STEP_SUMMARY"
  fi
  echo "should_deploy=false" >> "$GITHUB_OUTPUT"
  exit 0
}

load_paths_ignore

head_sha="$(gh api "repos/${GITHUB_REPOSITORY}/git/ref/heads/main" --jq '.object.sha')"
if [[ ! "$head_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "::error::Failed to resolve refs/heads/main SHA (got: '${head_sha}')"
  exit 1
fi

if [ "$head_sha" = "$GITHUB_SHA" ]; then
  echo "Commit ${GITHUB_SHA} matches refs/heads/main; proceeding with deploy."
  echo "should_deploy=true" >> "$GITHUB_OUTPUT"
  exit 0
fi

# main advanced past GITHUB_SHA. Fetch commit/tree metadata (no blobs)
# and compare the exact final trees with a two-dot diff (matching
# GitHub Actions' on.push path-filtering semantics:
# https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/triggering-a-workflow#using-filters)
# without Compare API file/commit truncation limits. If the net diff
# is empty or only touches paths-ignore files (e.g., a combined push
# where B changes code and C reverts B plus edits README.md), GitHub
# does not trigger a workflow for head_sha, so this run must still
# deploy.
server_url="${GITHUB_SERVER_URL:-https://github.com}"
repo_url="${server_url}/${GITHUB_REPOSITORY}.git"
basic_auth="$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')"
printf '::add-mask::%s\n' "$basic_auth"
tmp_git="$(mktemp -d)"
trap 'rm -rf "$tmp_git"' EXIT
git init --bare -q "$tmp_git"
git -C "$tmp_git" remote add origin "$repo_url"
GIT_TERMINAL_PROMPT=0 \
GIT_CONFIG_COUNT=1 \
GIT_CONFIG_KEY_0="http.${server_url}/.extraheader" \
GIT_CONFIG_VALUE_0="AUTHORIZATION: basic ${basic_auth}" \
  git -C "$tmp_git" fetch --quiet --no-tags --filter=blob:none origin "$head_sha"
if ! git -C "$tmp_git" cat-file -e "${GITHUB_SHA}^{commit}" 2>/dev/null \
  || ! git -C "$tmp_git" merge-base --is-ancestor "$GITHUB_SHA" "$head_sha"; then
  skip_deploy "Skipping deploy: commit ${GITHUB_SHA} is not an ancestor of refs/heads/main (${head_sha})."
fi
paths_file="${tmp_git}/changed_paths.nul"
git -C "$tmp_git" diff --name-only --no-renames -z "$GITHUB_SHA" "$head_sha" > "$paths_file"
deploy_relevant_file=""
while IFS= read -r -d '' changed_path; do
  [ -z "$changed_path" ] && continue
  if ! is_ignored_path "$changed_path"; then
    deploy_relevant_file="$changed_path"
    break
  fi
done < "$paths_file"
if [ -n "$deploy_relevant_file" ]; then
  skip_deploy "Skipping deploy: commit ${GITHUB_SHA} is behind deploy-relevant changes on refs/heads/main (${head_sha}; e.g. ${deploy_relevant_file})."
fi
echo "Commit ${GITHUB_SHA} is behind refs/heads/main (${head_sha}), but no deploy-relevant files changed; proceeding with deploy."
echo "should_deploy=true" >> "$GITHUB_OUTPUT"
