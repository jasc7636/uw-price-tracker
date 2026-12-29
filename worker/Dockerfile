# syntax=docker/dockerfile:1
# Linux image of the OCR worker, also for the official engine comparison (accuracy,
# time and peak RAM). Everything a run needs is built in; no run downloads anything.
#
#   docker build -f worker/Dockerfile -t uw-ocr .   # from the repository root
#   docker run --rm --network none uw-ocr            # smoke tests, all three engines
#
# The build context is the repository root so that the image can copy the shared
# rules file (rules/); worker/Dockerfile.dockerignore limits what is sent.
#
# See worker/README.md, "Docker image".
FROM python:3.14.10-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604

# GNU time reports each run's peak RAM (/usr/bin/time -f %M).
RUN apt-get update \
    && apt-get install -y --no-install-recommends time \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app

# Model files first, so that code changes don't download them again. The engines
# load them from ./models relative to the working directory, i.e. /app/models.
COPY worker/scripts/download_models.py scripts/
RUN python scripts/download_models.py

# Both engine extras plus dev (pytest), at the exact versions of the constraints
# file. No system Tesseract: the tesserocr wheel bundles libtesseract.
COPY worker/docker/constraints.txt docker/
COPY worker/pyproject.toml ./
COPY worker/src src
# The shared rules file and its schema, as the package's bundled default game data.
COPY rules/rules.json rules/rules.schema.json src/uncharted_waters_ocr/data/
# The shared result-document schema, the contract with the server's complete_job.
COPY api/result-document.schema.json src/uncharted_waters_ocr/data/
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -c docker/constraints.txt ".[rapidocr,tesseract,dev]"

# Fail the build if the bundled Tesseract isn't the pinned one.
RUN python -c "import sys, tesserocr; v = tesserocr.tesseract_version(); print(v); sys.exit(0 if v.startswith('tesseract 5.5.4') else 'expected tesseract 5.5.4')"

# Scoring script, tracked test images and ground truth, comparison script.
COPY worker/scripts scripts
COPY worker/tests tests
COPY worker/docker docker

CMD ["python", "-m", "pytest", "-p", "no:cacheprovider"]
