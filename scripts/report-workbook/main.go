//go:build js && wasm

// A single invocation in a disposable browser worker. The host owns dataset
// admission and download. Never evaluate request hooks or fetch data here.
package main

import (
	"syscall/js"

	"github.com/viant/forge/backend/reporting/export/xlsx"
)

func main() {
	global := js.Global()
	fill, print := global.Get("reportFillJSON"), global.Get("reportPrintJSON")
	if fill.Type() != js.TypeString || print.Type() != js.TypeString {
		return
	}
	// This is an interactive builder request. Keep typed filters and paging
	// checks, and use the matched print for visibility, not its page grid.
	data, err := xlsx.RenderDashboardWithVisibility([]byte(fill.String()), []byte(print.String()))
	if err != nil {
		// Renderer errors can include row values or producer diagnostics.
		return
	}
	output := global.Get("Uint8Array").New(len(data))
	js.CopyBytesToJS(output, data)
	global.Set("reportWorkbook", output)
}
