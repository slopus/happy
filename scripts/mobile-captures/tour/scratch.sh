# Sourced by render scripts in a checkout or in the standalone tour copy.
tour_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd) || exit 1
mkdir -p "$tour_dir/.context" || exit 1
tour_scratch=$(mktemp -d "$tour_dir/.context/render.XXXXXXXX") || exit 1
trap 'rm -rf -- "$tour_scratch"' EXIT
export TMPDIR="$tour_scratch" TEMP="$tour_scratch" TMP="$tour_scratch"
