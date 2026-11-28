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

Setup (Python 3.12+):

```sh
python -m venv .venv
.venv/Scripts/python -m pip install -e ".[rapidocr,dev]"   # Linux: .venv/bin/python
```

Run (one JSON line per image on stdout, logs on stderr):

```sh
python -m uncharted_waters_ocr --engine rapidocr [-o results.jsonl] [-v] [--debug-dir debug] FILE [FILE ...]
```

Model files live in `./models`, relative to the working directory. For now RapidOCR downloads its models there on first use.

Tests: `python -m pytest`. Typecheck: `python -m mypy`.
