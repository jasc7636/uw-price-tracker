#!/bin/sh
# Run every engine, and tessdata_fast with the RapidOCR fallback as the worker runs
# it, over the tracked test images; measure each run's peak RAM and time, and score
# its output. Meant for the Docker image (see README.md):
#
#   sh docker/compare_engines.sh OUT_DIR [IMAGE_DIR]
#
# Reads the .png/.jpg/.jpeg files in IMAGE_DIR (default: tests/imgs). Writes to
# OUT_DIR, per ENGINE (an engine name, or tessdata_fast+rapidocr for the fallback run):
#   results-ENGINE.jsonl   the CLI's records
#   time-ENGINE.txt        peak RSS and wall/CPU time of the whole run (GNU time)
#   summary-ENGINE.json    the scoring summary
set -u

out=${1:?usage: compare_engines.sh OUT_DIR [IMAGE_DIR]}
images=${2:-tests/imgs}
[ -d "$images" ] || { echo "error: no such folder: $images" >&2; exit 2; }
# Globbed here, inside the container, not by the shell that runs docker.
set --
for file in "$images"/*; do
    case $file in
        *.png | *.PNG | *.jpg | *.JPG | *.jpeg | *.JPEG) [ -f "$file" ] && set -- "$@" "$file" ;;
    esac
done
[ $# -gt 0 ] || { echo "error: no .png/.jpg/.jpeg files in $images" >&2; exit 2; }
mkdir -p "$out" || exit 2
engines=$(python -c "from uncharted_waters_ocr.ocr import ENGINE_NAMES; print(*ENGINE_NAMES)") || exit 2

status=0
for engine in $engines tessdata_fast+rapidocr; do
    echo "== $engine" >&2
    case $engine in
        *+*) options="--engine ${engine%%+*} --fallback-engine ${engine#*+}" ;;
        *) options="--engine $engine" ;;
    esac
    # Exit code 1 means some images failed; they show up in the records and the
    # score, so carry on with the other engines. A run killed for exceeding
    # docker run --memory shows as "Command terminated by signal 9" in time-ENGINE.txt.
    /usr/bin/time -o "$out/time-$engine.txt" \
        -f "$engine: peak RSS %M KB, wall %e s, user %U s, sys %S s" \
        python -m uncharted_waters_ocr $options -o "$out/results-$engine.jsonl" "$@" || status=1
    cat "$out/time-$engine.txt" >&2
    python scripts/score.py "$out/results-$engine.jsonl" --json "$out/summary-$engine.json" || status=1
done
exit $status
