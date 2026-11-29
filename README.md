# Uncharted Waters

Tools and notes for the Uncharted Waters game. The main part is a prototype that reads market screenshots with OCR and turns them into structured price data (city, goods, price, price %, weight, stock), so prices no longer have to be copied by hand. It is meant to become the core of a server API later.

## About Uncharted Waters

Uncharted Waters is a sea-trading game. You sail a ship between port cities across Europe, Africa, the Americas and Asia, buy goods in one port and sell them in another for a profit.

- Every city has a market with a Purchase tab and a Sell tab. Each good shows its price as an absolute value and as a percentage of its base price, plus its weight.
- Prices change constantly, and each city has goods it sells cheaply (see the table below). The profit comes from buying where a good is cheap and selling where its percentage is high. The prices are in range 85% to 110% of the base price.
- Your ship's cargo capacity limits how much weight you can carry, and market stock is limited: goods can sell out.
- The Products Info popup shows the current prices of goods across several cities at once, which helps plan a route.
- The list of goods and cities is fixed. Each city has a specialty good that is guaranteed to be sold at a low price (<= 90%).

| City           | Cheap Good |
| -------------- | ---------- |
| Stockholm      | Carpets    |
| Copenhagen     | Pearls     |
| Hamburg        | Porcelain  |
| Amsterdam      | Cloth      |
| London         | Firearms   |
| Nantes         | Alcohol    |
| Marseille      | Firearms   |
| Lisbon         | Medicine   |
| Seville        | Tobacco    |
| Venice         | Porcelain  |
| Istanbul       | Dye        |
| Nassau         | Tin        |
| Boston         | Leather    |
| Jamaica        | Tobacco    |
| Panama City    | Bananas    |
| Cayenne        | Dye        |
| Rio de Janeiro | Leather    |
| Buenos Aires   | Meat       |
| Las Palmas     | Fish       |
| St. George’s   | Diamonds   |
| Tunis          | Peanuts    |
| Alexandria     | Medicine   |
| Luanda         | Tin        |
| Cape Town      | Gold       |
| Mozambique     | Agate      |
| Kolkata        | Agate      |
| Calicut        | Diamonds   |
| Basrah         | Carpets    |
| Aden           | Pearls     |
| Ceylon         | Tea Leaves |
| Hangzhou       | Paper      |
| Quanzhou       | Cloth      |
| Manila         | Gold       |
| Edo            | Alcohol    |
| Brunei         | Fish       |
| Malacca        | Bananas    |
| Pinjarra       | Meat       |
| Darwin         | Tea Leaves |
| Santo Domingo  | Peanuts    |
| Athens         | Paper      |

## Screenshot OCR prototype

Setup (Python 3.12+), from the repository root:

```sh
python -m venv .venv
.venv/Scripts/python -m pip install -e ".[rapidocr,tesseract,dev]"   # Linux: .venv/bin/python
.venv/Scripts/python scripts/download_models.py
```

Install only the extra of the engine you need. `rapidocr` covers `--engine rapidocr`; `tesseract` covers `--engine tessdata_best` and `--engine tessdata_fast`.

Run (one JSON line per image on stdout, logs on stderr):

```sh
python -m uncharted_waters_ocr --engine {rapidocr,tessdata_best,tessdata_fast} [-o results.jsonl] [-v] [--debug-dir debug] FILE [FILE ...]
```

### Model files

`scripts/download_models.py` puts every model at a pinned version, checked by SHA-256, into `./models` (git-ignored, relative to the working directory). Re-running it skips files that are already correct.

| Engine | File | Source |
| --- | --- | --- |
| `rapidocr` | `models/rapidocr/ch_PP-OCRv5_det_mobile.onnx`, `en_PP-OCRv5_rec_mobile.onnx` | RapidOCR model repo, tag v3.10.0 (the same files and hashes rapidocr 3.10 pins) |
| `tessdata_best` | `models/tessdata_best/eng.traineddata` | tesseract-ocr/tessdata_best, tag 4.1.0 |
| `tessdata_fast` | `models/tessdata_fast/eng.traineddata` | tesseract-ocr/tessdata_fast, tag 4.1.0 |

The engines never download anything at run time. If a file is missing, the program exits with code 2 and tells you to run the script.

Packaging findings (checked on rapidocr 3.10.0 and tesserocr 2.13.0):

- **rapidocr 3.x downloads models at first use** if you give it only a model folder (`Global.model_root_dir`). It fetches each missing ONNX file from modelscope.cn at engine construction. The adapter therefore passes explicit `Det.model_path` / `Rec.model_path`; with those set, rapidocr downloads nothing. The angle classifier is disabled and never loaded. The English recognition model carries its character dictionary inside the ONNX file, so no dictionary is fetched either.
- **The tesserocr wheels bundle libtesseract but not tessdata**, on both Windows (`win_amd64`: Tesseract 5.5 and Leptonica DLLs, plus the MSVC OpenMP runtime) and Linux (`manylinux_2_28_x86_64`: libtesseract 5.5.4, Leptonica). You don't need a system Tesseract package, but you do need `eng.traineddata`. The download script provides it, and each engine loads it from its own `models/tessdata_*` folder, so a system `TESSDATA_PREFIX` doesn't matter.
- Tesseract's thread count is capped with `OMP_THREAD_LIMIT=1` (and `OMP_NUM_THREADS=1`), set before tesserocr loads. On the Windows wheel, recognition uses about one core even without the cap. The cap is meant for OpenMP builds of libtesseract. The Linux wheel's libtesseract isn't one (it neither links nor bundles libgomp), so there the cap changes nothing; it stays in case the wheel's build changes.

### Comparing engines

Run the CLI once per engine over the test images, writing each engine's records to its own file (`*.jsonl` is git-ignored). Then score each file against the hand-labelled ground truth in `tests/ground_truth`:

```sh
for engine in rapidocr tessdata_best tessdata_fast; do
  python -m uncharted_waters_ocr --engine $engine -o results-$engine.jsonl tests/imgs/*
  python scripts/score.py results-$engine.jsonl
done
```

`scripts/score.py RESULTS [--ground-truth FOLDER] [--json SUMMARY]` prints:

- **Per-field accuracy:** image fields (`screen`, `city_matched`), market card fields (`item_matched`, `price`, `price_pct`, `weight`, `partial`, …), and for the Products Info popup city row fields (`city_matched`, `partial`) and priced goods fields (`item_matched`, `price`, `price_pct`). Every field present in a ground-truth file is scored, so newly labelled fields such as `stock` count as soon as they are in the files. A ground-truth `null` means the value can't be read from the image, so the output must be `null` too. A missed card, city row or good counts as wrong in each of its fields; a missed city row also misses all its goods.
- **Cards found, missed and spurious.** Cards are paired by `item_matched` first, each with the first unpaired card of the same name. The cards left between two name-paired cards (or above the first, or below the last) then pair by their position within that gap. Above the first named card, positions count upwards from it, since that's where the header cuts cards off. A positional pair needs at least one of the two cards to have no name, so two cards with different names never pair.
- **City rows and priced goods found, missed and spurious** (popup images). City rows pair the same way as cards, by `city_matched`; within a pair of rows, the goods pair by `item_matched`.
- **Time per image:** mean, median and max of `timings.total` over every image in the file, labelled or not.
- **Mismatches per image,** expected against actual. A wrong `*_matched` also shows the raw text that was read.
- **Coverage problems:** images missing from the output, records without ground truth, unreadable lines and duplicate records. These are listed rather than treated as failures.

`--json SUMMARY` also writes the same summary as JSON. Keep that file out of the repository, e.g. next to the `.jsonl` files outside it. `--ground-truth` defaults to `tests/ground_truth`, and records are matched to it by image file name. Timing figures from Windows aren't representative; compare engine speed in the Docker image.

Tests: `python -m pytest`. Typecheck: `python -m mypy`.

### Docker image

Linux is the production platform, so the official engine comparison (accuracy, time and peak RAM) runs in the Docker image. The image is Debian slim (`python:3.14.10-slim-trixie`, pinned by digest) with both extras installed at the exact versions in `docker/constraints.txt`. Tesseract is the libtesseract 5.5.4 bundled in the pinned tesserocr 2.13.0 wheel; the build fails if it's another version. The build runs `scripts/download_models.py`, so the image holds the same model files at the same versions and hashes as a local setup, in `/app/models`. A run downloads nothing and works with networking disabled. The image also contains the tracked test images and ground truth, the scoring script and GNU `time`.

Build, from the repository root:

```sh
docker build -t uw-ocr .
```

Smoke tests, all three engines, no network (the image's default command):

```sh
docker run --rm --network none uw-ocr
```

Compare the engines: run each one over `tests/imgs`, measure each run's peak RAM and time, and score its output. Everything goes to the mounted folder `out` (`results-ENGINE.jsonl`, `time-ENGINE.txt`, `summary-ENGINE.json`); the scores also go to stderr:

```sh
mkdir -p out
docker run --rm --network none -v "$PWD/out:/out" uw-ocr sh docker/compare_engines.sh /out
```

On Linux, add `--user "$(id -u):$(id -g)"` so that the files in `out` belong to you. In Git Bash on Windows, prefix the command with `MSYS_NO_PATHCONV=1` so the `/out` paths aren't rewritten. To process other screenshots, mount their folder and name it after the output folder: `-v "$PWD/shots:/shots:ro" … sh docker/compare_engines.sh /out /shots` (scoring then only covers the files that have ground truth).

The same steps for one engine, by hand (`sh -c` so that the container, not your shell, expands `tests/imgs/*`):

```sh
docker run --rm --network none -v "$PWD/out:/out" uw-ocr sh -c \
  '/usr/bin/time -f "peak RSS %M KB, wall %e s" python -m uncharted_waters_ocr --engine tessdata_best -o /out/results-tessdata_best.jsonl tests/imgs/*'
docker run --rm --network none -v "$PWD/out:/out" uw-ocr \
  python scripts/score.py /out/results-tessdata_best.jsonl --json /out/summary-tessdata_best.json
```

**Peak RAM** is GNU time's maximum resident set size (`%M`, in KB) of the whole CLI process over the whole run: Python, OpenCV, the engine and its loaded models. It's the figure that matters for a server worker that keeps one engine loaded. Per-image time comes from the score (`timings.total`); wall time also includes start-up and model loading. To check that an engine fits a memory budget, add e.g. `--memory 256m --memory-swap 256m` to `docker run`. A run that exceeds it is killed: on its own with exit code 137, under `compare_engines.sh` with "Command terminated by signal 9" in its `time-ENGINE.txt`. The limit is looser than peak RSS suggests, because RSS also counts shared libraries and model files that the kernel can drop and reload under pressure. For example, rapidocr peaked at about 200 MB RSS and still ran within a 150 MB limit.
