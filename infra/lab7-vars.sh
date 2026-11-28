#!/usr/bin/env bash
# Lab 7 style environment restore. Source it to get API_ID and API_URL back:
#   source infra/lab7-vars.sh
# When executed directly it prints the export lines instead. No secrets here.

# config.sh turns on `set -euo pipefail` for the deploy scripts. When this file
# is sourced into an interactive Git Bash, keep the user's own shell options,
# otherwise the next failing command would close the terminal.
if [ "${BASH_SOURCE[0]}" != "$0" ]; then _bdo_saved_opts="$(set +o)"; fi

source "$(dirname "${BASH_SOURCE[0]}")/config.sh"
load_state

export API_ID="${API_ID:-}"
export API_URL="${API_URL:-}"

if [ "${BASH_SOURCE[0]}" != "$0" ]; then
  eval "$_bdo_saved_opts"
  unset _bdo_saved_opts
  echo "Restored API_ID=$API_ID and API_URL=$API_URL in this shell."
else
  echo "export API_ID='$API_ID'"
  echo "export API_URL='$API_URL'"
fi
