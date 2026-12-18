package fenced

import (
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"strconv"
	"strings"
)

// FormatTextValue formats a scalar for a static text projection. Unknown formats,
// non-scalar values return false; numeric formats reject non-finite numbers.
// Nil in a known format returns an em dash. Literal formats preserve text and
// JSON number tokens without numeric conversion.
// Existing numeric formats retain FormatValue's precision; number and number5
// additionally group thousands. The explicit number0/1/2, currency2 and
// percentFraction2 formats follow the corresponding en-US web display rules.
func FormatTextValue(value any, format string) (string, bool) {
	format = strings.ToLower(strings.TrimSpace(format))
	literal := false
	switch format {
	case "", "text", "id", "raw", "plain":
		literal = true
	case "currency", "percent", "percentfraction", "integer", "compact", "compactnumber", "number", "number5",
		"percentfraction2", "currency2", "number0", "number1", "number2":
	default:
		return "", false
	}

	isText := false
	isNumberToken := false
	switch actual := value.(type) {
	case nil:
		return "—", true
	case bool:
		return strconv.FormatBool(actual), true
	case string:
		isText = true
	case json.Number:
		isNumberToken = true
	case float64, float32, int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, uintptr:
	default:
		return "", false
	}
	text := fmt.Sprint(value)
	if literal && (isText || isNumberToken) {
		return text, true
	}
	number, numeric := numberValue(value)
	if math.IsNaN(number) || math.IsInf(number, 0) {
		return "", false
	}
	if !numeric {
		// Existing text placeholders, including empty strings, stay literal.
		// A json.Number or Go number must instead be finite and representable.
		if isText {
			return text, true
		}
		return "", false
	}
	if literal {
		return text, true
	}
	return formatTextNumber(number, format)
}

func formatTextNumber(number float64, format string) (string, bool) {
	switch format {
	case "number", "number5":
		return groupDecimalText(FormatValue(number, format)), true
	case "number0":
		return formatTextDecimal(number, 0, 0)
	case "number1":
		return formatTextDecimal(number, 1, 1)
	case "number2":
		return formatTextDecimal(number, 0, 2)
	case "currency2":
		text, ok := formatTextDecimal(number, 2, 2)
		if !ok {
			return "", false
		}
		if strings.HasPrefix(text, "-") {
			return "-$" + strings.TrimPrefix(text, "-"), true
		}
		return "$" + text, true
	case "percentfraction2":
		scaled := number * 100
		if math.IsNaN(scaled) || math.IsInf(scaled, 0) {
			return "", false
		}
		// Number.toFixed switches to Number.toString at this magnitude. Below
		// it, the exact binary value is rounded, unlike Intl decimal rounding.
		if math.Abs(scaled) >= 1e21 {
			return strconv.FormatFloat(scaled, 'g', -1, 64) + "%", true
		}
		value := new(big.Rat).SetFloat64(math.Abs(scaled))
		return roundTextDecimal(value, scaled < 0, 2, 2) + "%", true
	case "percentfraction":
		if scaled := number * 100; math.IsNaN(scaled) || math.IsInf(scaled, 0) {
			return "", false
		}
	}
	return FormatValue(number, format), true
}

func formatTextDecimal(number float64, minimum, maximum int) (string, bool) {
	// Intl rounds the shortest decimal representation of the Number, with
	// halfway values expanded away from zero. Returning through float64 after
	// rounding would reintroduce binary rounding or lose large integer digits.
	value, ok := new(big.Rat).SetString(strconv.FormatFloat(math.Abs(number), 'g', -1, 64))
	if !ok {
		return "", false
	}
	return groupDecimalText(roundTextDecimal(value, math.Signbit(number), minimum, maximum)), true
}

func roundTextDecimal(value *big.Rat, negative bool, minimum, maximum int) string {
	scale := int64(1)
	for range maximum {
		scale *= 10
	}
	scaled := new(big.Rat).Mul(value, new(big.Rat).SetInt64(scale))
	whole, remainder := new(big.Int), new(big.Int)
	whole.QuoRem(scaled.Num(), scaled.Denom(), remainder)
	if remainder.Lsh(remainder, 1).Cmp(scaled.Denom()) >= 0 {
		whole.Add(whole, big.NewInt(1))
	}
	digits := whole.String()
	if len(digits) <= maximum {
		digits = strings.Repeat("0", maximum+1-len(digits)) + digits
	}
	text := digits
	if maximum > 0 {
		integer, fraction := digits[:len(digits)-maximum], digits[len(digits)-maximum:]
		for len(fraction) > minimum && strings.HasSuffix(fraction, "0") {
			fraction = strings.TrimSuffix(fraction, "0")
		}
		text = integer
		if fraction != "" {
			text += "." + fraction
		}
	}
	if negative {
		text = "-" + text
	}
	return text
}
