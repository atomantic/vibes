#!/usr/bin/env bash
set -euo pipefail

workflow_file="${WORKFLOW_FILE:-.github/workflows/ci.yml}"
ignored_literals=()
ignored_prefixes=()

validate_and_add_pattern() {
  local pat="$1"
  local literal_part=""
  local is_prefix=0

  if [[ "$pat" == *'/**' ]]; then
    is_prefix=1
    literal_part="${pat%/\*\*}"
  else
    literal_part="$pat"
  fi

  if [ -z "$literal_part" ] \
    || [[ "$literal_part" == /* ]] \
    || [[ "$literal_part" == */ ]] \
    || [[ "$literal_part" == *//* ]] \
    || [[ "$literal_part" == '!'* ]]; then
    echo "::error::Unsupported on.push.paths-ignore pattern '${pat}' in ${workflow_file} (only exact literal paths and trailing '/**' directory globs are supported)"
    exit 1
  fi

  case "$literal_part" in
    *'*'*|*'?'*|*'['*|*']'*|*'+'*|*'\'*)
      echo "::error::Unsupported on.push.paths-ignore pattern '${pat}' in ${workflow_file} (only exact literal paths and trailing '/**' directory globs are supported)"
      exit 1
      ;;
  esac

  if [ "$is_prefix" -eq 1 ]; then
    ignored_prefixes+=("$literal_part")
  else
    ignored_literals+=("$literal_part")
  fi
}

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
  local item_indent=-1
  local found_paths_ignore=0
  local line trimmed leading indent raw pat

  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [[ "$line" =~ ^[[:space:]]*(#.*)?$ ]]; then
      continue
    fi

    leading="${line%%[! ]*}"
    indent="${#leading}"

    if [ "$in_on" -eq 0 ]; then
      if [[ "$line" =~ ^on:(.*)$ ]]; then
        if [[ ! "${BASH_REMATCH[1]}" =~ ^[[:space:]]*(#.*)?$ ]]; then
          echo "::error::Unsupported inline 'on:' syntax in ${workflow_file}"
          exit 1
        fi
        in_on=1
      fi
      continue
    fi

    if [ "$indent" -eq 0 ]; then
      if [[ "$line" == $'\t'* ]]; then
        echo "::error::Unsupported tab indentation in ${workflow_file}"
        exit 1
      fi
      break
    fi

    if [[ "${line:$indent:1}" == $'\t' ]]; then
      echo "::error::Unsupported tab indentation in ${workflow_file}"
      exit 1
    fi

    if [ "$in_push" -eq 0 ]; then
      if [[ "$line" =~ ^[[:space:]]+push:(.*)$ ]]; then
        if [[ ! "${BASH_REMATCH[1]}" =~ ^[[:space:]]*(#.*)?$ ]]; then
          echo "::error::Unsupported inline 'on.push:' syntax in ${workflow_file}"
          exit 1
        fi
        in_push=1
        push_indent="$indent"
      fi
      continue
    fi

    if [ "$indent" -le "$push_indent" ]; then
      if [ "$found_paths_ignore" -eq 1 ]; then
        break
      fi
      in_push=0
      in_paths_ignore=0
      continue
    fi

    if [ "$in_paths_ignore" -eq 0 ]; then
      if [[ "$line" =~ ^[[:space:]]+paths-ignore:(.*)$ ]]; then
        if [[ ! "${BASH_REMATCH[1]}" =~ ^[[:space:]]*(#.*)?$ ]]; then
          echo "::error::Unsupported inline on.push.paths-ignore syntax in ${workflow_file} (expected YAML block sequence)"
          exit 1
        fi
        in_paths_ignore=1
        found_paths_ignore=1
        pi_indent="$indent"
      fi
      continue
    fi

    if [ "$indent" -lt "$pi_indent" ]; then
      break
    fi
    if [ "$indent" -eq "$pi_indent" ] && [[ ! "$line" =~ ^[[:space:]]*-[[:space:]]*$ ]] && [[ ! "$line" =~ ^[[:space:]]*-[[:space:]] ]]; then
      break
    fi

    if [[ ! "$line" =~ ^[[:space:]]+-[[:space:]]+(.+)$ ]]; then
      echo "::error::Unsupported YAML entry in on.push.paths-ignore in ${workflow_file}: ${line}"
      exit 1
    fi

    if [ "$item_indent" -eq -1 ]; then
      item_indent="$indent"
    elif [ "$indent" -ne "$item_indent" ]; then
      echo "::error::Inconsistent indentation in on.push.paths-ignore in ${workflow_file}: ${line}"
      exit 1
    fi

    raw="${BASH_REMATCH[1]}"
    # Trim leading and trailing whitespace
    trimmed="${raw#"${raw%%[![:space:]]*}"}"
    trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"

    if [[ "$trimmed" == \'* ]]; then
      if [[ "$trimmed" =~ ^\'([^\']*)\'([[:space:]]*(#.*)?)?$ ]]; then
        pat="${BASH_REMATCH[1]}"
      else
        echo "::error::Unsupported single-quoted YAML entry in on.push.paths-ignore in ${workflow_file}: ${trimmed}"
        exit 1
      fi
    elif [[ "$trimmed" == \"* ]]; then
      if [[ "$trimmed" =~ ^\"([^\"\\]*)\"([[:space:]]*(#.*)?)?$ ]]; then
        pat="${BASH_REMATCH[1]}"
      else
        echo "::error::Unsupported double-quoted YAML entry in on.push.paths-ignore in ${workflow_file}: ${trimmed}"
        exit 1
      fi
    else
      case "$trimmed" in
        '|'*|'>'*|'['*|'{'*|'&'*|'*'*|'!'*|'%'*|'@'*|'`'*|','*|'?'*|':'*|'-'*|'#'*)
          echo "::error::Unsupported YAML scalar in on.push.paths-ignore in ${workflow_file}: ${trimmed}"
          exit 1
          ;;
      esac
      pat="${trimmed%%[[:space:]]#*}"
      pat="${pat%"${pat##*[![:space:]]}"}"
      if [[ "$pat" =~ :([[:space:]]|$) ]]; then
        echo "::error::Unsupported YAML mapping in on.push.paths-ignore in ${workflow_file}: ${trimmed}"
        exit 1
      fi
    fi

    if [ -z "$pat" ]; then
      echo "::error::Failed to parse empty on.push.paths-ignore entry in ${workflow_file}"
      exit 1
    fi

    validate_and_add_pattern "$pat"
  done < "$workflow_file"

  if [ "$(( ${#ignored_literals[@]} + ${#ignored_prefixes[@]} ))" -eq 0 ]; then
    echo "::error::Failed to parse on.push.paths-ignore from ${workflow_file}"
    exit 1
  fi
}

is_ignored_path() {
  local path="$1"
  local item
  if [ "${#ignored_literals[@]}" -gt 0 ]; then
    for item in "${ignored_literals[@]}"; do
      if [ "$path" = "$item" ]; then
        return 0
      fi
    done
  fi
  if [ "${#ignored_prefixes[@]}" -gt 0 ]; then
    for item in "${ignored_prefixes[@]}"; do
      if [[ "$path" == "${item}/"* ]]; then
        return 0
      fi
    done
  fi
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
