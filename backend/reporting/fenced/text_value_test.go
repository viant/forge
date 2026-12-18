package fenced

import (
	"encoding/json"
	"fmt"
	"math"
	"testing"
)

// These scalar examples are independently authored. New-format expectations
// were checked against src/utils/formatValue.js with en-US; unit tests require
// neither a JavaScript runtime nor live report data.
func TestFormatTextValueNewFormatGoldens(t *testing.T) {
	negativeZero := math.Copysign(0, -1)
	for index, test := range []struct {
		value  float64
		format string
		want   string
	}{
		{1.25, "number1", "1.3"},
		{-1.25, "number1", "-1.3"},
		{1.005, "currency2", "$1.01"},
		{-1.005, "currency2", "-$1.01"},
		{1.125, "currency2", "$1.13"},
		{-.125, "currency2", "-$0.13"},
		{1.015, "number2", "1.02"},
		{2.675, "number2", "2.68"},
		{12.345, "number2", "12.35"},
		{-12.345, "number2", "-12.35"},
		{999.995, "currency2", "$1,000.00"},
		{999.95, "number1", "1,000.0"},
		{1234.5, "number2", "1,234.5"},
		{1234, "number1", "1,234.0"},
		{1234, "number0", "1,234"},
		{1000, "number0", "1,000"},
		{.05, "number1", "0.1"},
		{.00005, "percentFraction2", "0.01%"},
		{.00015, "percentFraction2", "0.01%"},
		{.00035, "percentFraction2", "0.03%"},
		{-.00015, "percentFraction2", "-0.01%"},
		{1e19, "percentFraction2", "1e+21%"},
		{-1e19, "percentFraction2", "-1e+21%"},
		{1e18, "percentFraction2", "100000000000000000000.00%"},
		{negativeZero, "currency2", "-$0.00"},
		{negativeZero, "number0", "-0"},
		{negativeZero, "number1", "-0.0"},
		{negativeZero, "number2", "-0"},
		{negativeZero, "percentFraction2", "0.00%"},
		{-.0001, "currency2", "-$0.00"},
		{-.0001, "number2", "-0"},
		{-.000001, "percentFraction2", "-0.00%"},
		{0, "currency2", "$0.00"},
		{0, "number0", "0"},
		{0, "number1", "0.0"},
		{0, "number2", "0"},
		{0, "percentFraction2", "0.00%"},
		{math.SmallestNonzeroFloat64, "percentFraction2", "0.00%"},
		{-math.SmallestNonzeroFloat64, "percentFraction2", "-0.00%"},
	} {
		t.Run(fmt.Sprintf("%s/%02d", test.format, index), func(t *testing.T) {
			got, ok := FormatTextValue(test.value, test.format)
			if !ok || got != test.want {
				t.Fatalf("value %g: got %q, supported=%t; want %q", test.value, got, ok, test.want)
			}
		})
	}
}

func TestFormatTextValueRetainsLegacyPrecisionWithGrouping(t *testing.T) {
	for _, test := range []struct {
		value  float64
		format string
		want   string
	}{
		{1234.5678, "currency", "$1,234.57"},
		{-1234.5678, "currency", "$-1,234.57"},
		{12.345, "percent", "12.3%"},
		{.12345, "percentFraction", "12.3%"},
		{1234.5, "integer", "1,234"},
		{1234567, "compact", "1.23M"},
		{1234567, "compactNumber", "1.23M"},
		{1234567.123456, "number", "1,234,567.123"},
		{-1234567.123456, "number", "-1,234,567.123"},
		{1234567.1256789, "number5", "1,234,567.12568"},
		{1234000, "number5", "1,234,000"},
		{0, "number", "0"},
		{math.Copysign(0, -1), "number5", "-0"},
	} {
		t.Run(test.format+"/"+fmt.Sprint(test.value), func(t *testing.T) {
			got, ok := FormatTextValue(test.value, test.format)
			if !ok || got != test.want {
				t.Fatalf("got %q, supported=%t; want %q", got, ok, test.want)
			}
		})
	}
}

func TestFormatTextValueLiteralScalarsAndKnownNil(t *testing.T) {
	for _, format := range []string{"", "text", "id", "raw", "plain"} {
		for _, test := range []struct {
			value any
			want  string
		}{
			{"00017.00", "00017.00"},
			{"a|b\nα & <value>", "a|b\nα & <value>"},
			{"", ""},
			{"  ", "  "},
			{"NaN", "NaN"},
			{"1e400", "1e400"},
			{json.Number("9007199254740993"), "9007199254740993"},
			{json.Number("1.234567890123456789"), "1.234567890123456789"},
			{json.Number("1e+07"), "1e+07"},
			{json.Number("1e400"), "1e400"},
			{json.Number("-0"), "-0"},
			{int64(9007199254740993), "9007199254740993"},
			{uint64(18446744073709551615), "18446744073709551615"},
			{true, "true"},
			{false, "false"},
		} {
			got, ok := FormatTextValue(test.value, format)
			if !ok || got != test.want {
				t.Fatalf("literal %q %#v: got %q, supported=%t; want %q", format, test.value, got, ok, test.want)
			}
		}
	}
	for _, format := range []string{"", "text", "currency", "percent", "percentFraction", "integer", "compact", "compactNumber", "number", "number5", "percentFraction2", "currency2", "number0", "number1", "number2"} {
		got, ok := FormatTextValue(nil, format)
		if !ok || got != "—" {
			t.Fatalf("known format %q must support nil preflight: %q, %t", format, got, ok)
		}
	}
}

func TestFormatTextValueNumericStringsAndPlaceholders(t *testing.T) {
	for _, test := range []struct {
		value  any
		format string
		want   string
	}{
		{"  -1.125  ", "currency2", "-$1.13"},
		{"1234.50", "number2", "1,234.5"},
		{json.Number("1234.50"), "number2", "1,234.5"},
		{json.Number("-0"), "number1", "-0.0"},
		{12.345, "  PeRcEnTfRaCtIoN2  ", "1234.50%"},
		{true, "currency2", "true"},
		{false, "number5", "false"},
	} {
		got, ok := FormatTextValue(test.value, test.format)
		if !ok || got != test.want {
			t.Fatalf("%q %#v: got %q, supported=%t; want %q", test.format, test.value, got, ok, test.want)
		}
	}
	for _, format := range []string{"currency", "number", "number5", "percentFraction2", "currency2", "number0", "number1", "number2"} {
		for _, value := range []string{"not supplied", "  pending  ", "", "   "} {
			got, ok := FormatTextValue(value, format)
			if !ok || got != value {
				t.Fatalf("%q placeholder %q: got %q, supported=%t", format, value, got, ok)
			}
		}
	}
}

func TestFormatTextValueRejectsUnsupportedFormatsAndValues(t *testing.T) {
	for _, format := range []string{"date", "unknown", "currency9"} {
		for _, value := range []any{nil, true, "pending", 42, json.Number("42")} {
			if text, ok := FormatTextValue(value, format); ok || text != "" {
				t.Fatalf("unsupported format %q accepted %#v: %q", format, value, text)
			}
		}
	}
	for _, format := range []string{"", "id", "currency2", "number5"} {
		for _, value := range []any{map[string]any{"count": 1}, []any{1}, map[string]any(nil), []any(nil), struct{ Count int }{1}, json.RawMessage(`7`), complex(1, 2), func() {}} {
			if text, ok := FormatTextValue(value, format); ok || text != "" {
				t.Fatalf("format %q accepted non-scalar %T: %q", format, value, text)
			}
		}
		for _, value := range []any{math.NaN(), math.Inf(1), math.Inf(-1), float32(math.Inf(1))} {
			if text, ok := FormatTextValue(value, format); ok || text != "" {
				t.Fatalf("format %q accepted non-finite or invalid number %#v: %q", format, value, text)
			}
		}
	}
	for _, format := range []string{"number", "number1", "currency2", "percentFraction2"} {
		for _, value := range []json.Number{"1e309", "-1e400", "NaN", "invalid"} {
			if text, ok := FormatTextValue(value, format); ok || text != "" {
				t.Fatalf("format %q accepted non-finite or invalid number %q: %q", format, value, text)
			}
		}
	}
	for _, value := range []string{"NaN", "Inf", "Infinity", "-Inf", "+Inf", "1e309", "-1e400"} {
		for _, format := range []string{"number", "number1", "currency2", "percentFraction2"} {
			if text, ok := FormatTextValue(value, format); ok || text != "" {
				t.Fatalf("format %q accepted non-finite numeric text %q: %q", format, value, text)
			}
		}
	}
	for _, value := range []float64{math.MaxFloat64, -math.MaxFloat64} {
		if text, ok := FormatTextValue(value, "percentFraction2"); ok || text != "" {
			t.Fatalf("scaled overflow accepted %g: %q", value, text)
		}
	}
}

func TestFormatValueCompatibilityAfterTextProjection(t *testing.T) {
	// The opt-in API must not change the old export's units, precision, signs,
	// fallback or unknown-format behavior, including names new to the text API.
	for _, test := range []struct {
		value  any
		format string
		want   string
	}{
		{1234.5, "currency", "$1,234.50"},
		{-1234.5, "currency", "$-1,234.50"},
		{math.Copysign(0, -1), "currency", "$-0.00"},
		{1234.123456, "number", "1234.123"},
		{1234, "number5", "1234"},
		{1234.5, "unknown", "1234.5"},
		{1000, "number0", "1,000"},
		{1.25, "number1", "1.25"},
		{-12.75, "currency2", "-12.75"},
		{.12345, "percentFraction2", "0.123"},
		{"pending", "unknown", "pending"},
		{nil, "unknown", "—"},
	} {
		if got := FormatValue(test.value, test.format); got != test.want {
			t.Fatalf("old FormatValue(%#v, %q): got %q; want %q", test.value, test.format, got, test.want)
		}
	}
}
