// Package rules loads the shared rules file (the game's cities and goods
// and the plausibility limits) and checks readings against it.
//
// The file is the repository's rules/rules.json, described by
// rules/rules.schema.json; the OCR worker reads the same file. The package
// embeds a copy of both (a test fails while the copies differ, and the image
// copies the shared files over them), so the server works without
// configuration. RULES_FILE selects another rules file; the schema is
// always the embedded one.
package rules

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

//go:embed rules.json
var bundledRules []byte

//go:embed rules.schema.json
var bundledSchema []byte

// Rules is the contents of a rules file; see the schema for what each field
// means.
type Rules struct {
	Cities             []string
	Items              map[string]Item
	PricePct           Range
	PriceCheck         string // "rounded_pct", the only mode
	Stock              Range
	NameMatchThreshold float64
}

// Item is what is known about a good. Nil while unknown, which skips the
// checks that need it.
type Item struct {
	Weight    *int
	BasePrice *int
}

// ItemNames returns the names of the goods, sorted.
func (r *Rules) ItemNames() []string {
	return slices.Sorted(maps.Keys(r.Items))
}

// Weights returns the weight of every good, nil while unknown.
func (r *Rules) Weights() map[string]*int {
	out := make(map[string]*int, len(r.Items))
	for name, item := range r.Items {
		out[name] = item.Weight
	}
	return out
}

// Range is an inclusive range of integers.
type Range struct {
	Min int `json:"min"`
	Max int `json:"max"`
}

// Contains reports whether v lies in the range.
func (r Range) Contains(v int) bool { return r.Min <= v && v <= r.Max }

// file is the JSON of a rules file.
type file struct {
	Cities []string `json:"cities"`
	Items  []struct {
		Name      string `json:"name"`
		Weight    *int   `json:"weight"`
		BasePrice *int   `json:"base_price"`
	} `json:"items"`
	PricePct           Range   `json:"price_pct"`
	PriceCheck         string  `json:"price_check"`
	Stock              Range   `json:"stock"`
	NameMatchThreshold float64 `json:"name_match_threshold"`
}

// Load reads and checks the rules file at path, or the embedded copy when
// path is empty. The error names the file and every problem found.
func Load(path string) (*Rules, error) {
	data, source := bundledRules, "the bundled rules file"
	if path != "" {
		var err error
		if data, err = os.ReadFile(path); err != nil {
			return nil, fmt.Errorf("rules file: %w", err)
		}
		source = "rules file " + path
	}
	r, err := parse(data)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", source, err)
	}
	return r, nil
}

func parse(data []byte) (*Rules, error) {
	schema, err := compileSchema()
	if err != nil {
		return nil, err
	}
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("not valid JSON: %w", err)
	}
	if err := schema.Validate(doc); err != nil {
		return nil, fmt.Errorf("doesn't match rules.schema.json: %w", err)
	}

	var f file
	if err := json.Unmarshal(data, &f); err != nil {
		return nil, err
	}
	// What the schema can't express: unique item names, ranges in order.
	var problems []error
	r := &Rules{
		Cities:             f.Cities,
		Items:              make(map[string]Item, len(f.Items)),
		PricePct:           f.PricePct,
		PriceCheck:         f.PriceCheck,
		Stock:              f.Stock,
		NameMatchThreshold: f.NameMatchThreshold,
	}
	for _, it := range f.Items {
		if _, dup := r.Items[it.Name]; dup {
			problems = append(problems, fmt.Errorf("item %q is listed twice", it.Name))
		}
		r.Items[it.Name] = Item{Weight: it.Weight, BasePrice: it.BasePrice}
	}
	for name, rg := range map[string]Range{"price_pct": f.PricePct, "stock": f.Stock} {
		if rg.Min > rg.Max {
			problems = append(problems, fmt.Errorf("%s: min %d is above max %d", name, rg.Min, rg.Max))
		}
	}
	if err := errors.Join(problems...); err != nil {
		return nil, err
	}
	return r, nil
}

func compileSchema() (*jsonschema.Schema, error) {
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(bundledSchema))
	if err != nil {
		return nil, fmt.Errorf("the bundled rules schema: %w", err)
	}
	c := jsonschema.NewCompiler()
	const url = "rules.schema.json"
	if err := c.AddResource(url, doc); err != nil {
		return nil, fmt.Errorf("the bundled rules schema: %w", err)
	}
	s, err := c.Compile(url)
	if err != nil {
		return nil, fmt.Errorf("the bundled rules schema: %w", err)
	}
	return s, nil
}

// Values are the fields of a reading to check; nil when the reading has
// none.
type Values struct {
	City, Item             *string
	Price, PricePct, Stock *int
}

// Problem is one failed check. Fields are the fields involved, the one
// most likely wrong first.
type Problem struct {
	Fields []string
	Detail string
}

// Check returns the ways v fails the rules: a city and a good of the game,
// a price and a percentage, the percentage in the plausible range, the
// price consistent with the good's base price and the percentage, and a
// plausible stock (or none, or 0 for sold out). A good's unknown base price
// skips the price check. Readings carry no weight, so there is no weight
// check here.
func (r *Rules) Check(v Values) []Problem {
	var problems []Problem
	add := func(detail string, fields ...string) {
		problems = append(problems, Problem{Fields: fields, Detail: detail})
	}

	switch {
	case v.City == nil:
		add("The reading has no city.", "city")
	case !slices.Contains(r.Cities, *v.City):
		add(fmt.Sprintf("%q isn't a city of the game.", *v.City), "city")
	}
	item, known := Item{}, false
	switch {
	case v.Item == nil:
		add("The reading has no good.", "item")
	default:
		if item, known = r.Items[*v.Item]; !known {
			add(fmt.Sprintf("%q isn't a good of the game.", *v.Item), "item")
		}
	}

	priceOK, pctOK := false, false
	switch {
	case v.Price == nil:
		add("The reading has no price.", "price")
	case *v.Price < 1:
		add(fmt.Sprintf("The price %d isn't a positive number.", *v.Price), "price")
	default:
		priceOK = true
	}
	switch {
	case v.PricePct == nil:
		add("The reading has no percentage.", "price_pct")
	case !r.PricePct.Contains(*v.PricePct):
		add(fmt.Sprintf("The percentage %d %% is outside the plausible %d–%d %%.",
			*v.PricePct, r.PricePct.Min, r.PricePct.Max), "price_pct")
	default:
		pctOK = true
	}
	if priceOK && pctOK && known && item.BasePrice != nil {
		// price_check "rounded_pct": the game shows the percentage rounded.
		if !pctFits(*v.Price, *v.PricePct, *item.BasePrice) {
			add(fmt.Sprintf("The price %d is %d %% of the base price %d of %s, not %d %%.",
				*v.Price, roundedPct(*v.Price, *item.BasePrice), *item.BasePrice, *v.Item, *v.PricePct), "price", "price_pct")
		}
	}

	if s := v.Stock; s != nil && *s != 0 && !r.Stock.Contains(*s) {
		add(fmt.Sprintf("The stock %d is outside the plausible %d–%d (0 means sold out).",
			*s, r.Stock.Min, r.Stock.Max), "stock")
	}
	return problems
}

// pctFits reports whether price × 100 ÷ basePrice is at most 0.51 away from
// pct; in integers, so exactly. So an exact half fits both percentages beside
// it: the game rounds some halves down, probably because it calculates with
// floating-point numbers (812 of 800 is 101.5 %, shown as 101 %). The worker
// checks the same (validation.py).
func pctFits(price, pct, basePrice int) bool {
	off := 100*price - pct*basePrice
	return 100*max(off, -off) <= 51*basePrice
}

// roundedPct is price × 100 ÷ basePrice rounded to an integer, halves up;
// in integers, so exactly.
func roundedPct(price, basePrice int) int {
	return (2*100*price + basePrice) / (2 * basePrice)
}
