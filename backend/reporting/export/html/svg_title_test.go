package html

import "testing"

func TestMapShapeTitles(t *testing.T) {
	if err := ValidateEmbeddedSVG(`<svg><path><title>A &amp; B</title></path><circle><title>Island</title></circle></svg>`); err != nil {
		t.Fatal(err)
	}
	for _, markup := range []string{
		`<title>unscoped</title>`,
		`<rect><title>unrelated</title></rect>`,
		`<circle><title fill="red">attribute</title></circle>`,
		`<path><title><text>nested</text></title></path>`,
		`<path><title onclick="run()">event</title></path>`,
		`<path><title><script/></title></path>`,
		`<path>bare text</path>`,
	} {
		if err := ValidateEmbeddedSVG("<svg>" + markup + "</svg>"); err == nil {
			t.Errorf("unexpectedly accepted %s", markup)
		}
	}
}
