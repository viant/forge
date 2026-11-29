package types

import (
	"encoding/json"
	"fmt"
	"reflect"
	"regexp"
	"strings"

	identity "github.com/viant/forge/backend/resource"
)

// Fast rejection only. Compatibility requires both structural and fingerprint verification.
var legacyEmptySource = regexp.MustCompile(`"dataSourceRef"[[:space:]]*:[[:space:]]*""`)

type legacyReference struct {
	Resource           identity.ResourceRef `json:"resource"`
	ContentFingerprint string               `json:"contentFingerprint"`
	ProviderIdentity   string               `json:"providerIdentity"`
}

type storedVariantShape struct {
	Window     json.RawMessage            `json:"window"`
	References map[string]legacyReference `json:"dataSourceResources"`
}

func (s storedVariantShape) hasLegacyReferences() bool {
	for _, ref := range s.References {
		if ref.ContentFingerprint != "" {
			return true
		}
	}
	return false
}

// verifyOriginal authenticates the original representation before the caller
// uses a current fingerprint. It is only needed for historical keys.
func (s storedVariantShape) verifyOriginal(key string, variant WindowResourceVariant, legacyRefs bool) error {
	if variant.Window == nil {
		return fmt.Errorf("missing window")
	}
	window := *variant.Window
	window.SelectionBinding = nil
	var err error
	var refs json.RawMessage
	if len(s.References) > 0 {
		if legacyRefs {
			refs, err = json.Marshal(s.References)
		} else {
			refs, err = json.Marshal(variant.DataSourceResources)
		}
		if err != nil {
			return err
		}
	}
	currentWindow, err := json.Marshal(&window)
	if err != nil {
		return err
	}
	original := struct {
		Window      json.RawMessage            `json:"window"`
		DataSources map[string]json.RawMessage `json:"dataSources"`
		References  json.RawMessage            `json:"dataSourceResources,omitempty"`
	}{currentWindow, variant.DataSources, refs}
	if legacyRefs {
		encoded, err := json.Marshal(original)
		if err != nil {
			return err
		}
		if identity.ContentFingerprint(encoded) == key {
			return nil
		}
	}
	if legacyEmptySource.Match(s.Window) {
		original.Window = s.Window
		encoded, err := json.Marshal(original)
		if err != nil {
			return err
		}
		if identity.ContentFingerprint(encoded) == key && sameLegacyCommandWindow(s.Window, currentWindow) {
			return nil
		}
	}
	return fmt.Errorf("window variant fingerprint mismatch")
}

// normalizeLegacyReferenceKeys validates historical variant keys and rewrites
// their target bindings. Resource authorization remains with the caller.
func normalizeLegacyReferenceKeys(raw json.RawMessage, envelope *WindowResourceEnvelope) error {
	var stored struct {
		Variants map[string]storedVariantShape `json:"variants"`
	}
	if err := json.Unmarshal(raw, &stored); err != nil {
		return err
	}
	replacements := map[string]string{}
	for key, variant := range envelope.Variants {
		s := stored.Variants[key]
		legacyRefs := s.hasLegacyReferences()
		if !legacyRefs && !legacyEmptySource.Match(s.Window) {
			continue
		}
		canonical, normalized, err := canonicalVariantFingerprint(variant)
		if err != nil {
			return err
		}
		if !legacyRefs && normalized == key {
			continue
		}
		if err = s.verifyOriginal(key, canonical, legacyRefs); err != nil {
			return err
		}
		replacements[key] = normalized
	}
	// A canonical and a historical entry can converge on the same key.
	// Validate the occupant before overwriting it during normalization.
	for _, key := range replacements {
		if occupant, ok := envelope.Variants[key]; ok {
			actual, err := WindowVariantFingerprint(occupant)
			if err != nil || actual != key {
				return fmt.Errorf("window variant fingerprint mismatch")
			}
		}
	}
	for old, key := range replacements {
		variant := envelope.Variants[old]
		delete(envelope.Variants, old)
		envelope.Variants[key] = variant
	}
	for i := range envelope.Targets {
		if key, ok := replacements[envelope.Targets[i].Variant]; ok {
			envelope.Targets[i].Variant = key
		}
	}
	return nil
}

// Old MutationCommand encoders emitted an empty dataSourceRef. Accept the
// authenticated original window only if removing those exact typed properties
// accounts for the entire difference from the current representation.
func sameLegacyCommandWindow(stored, current json.RawMessage) bool {
	var oldValue, newValue map[string]any
	if decodeWindowResourceJSON(stored, &oldValue) != nil || decodeWindowResourceJSON(current, &newValue) != nil {
		return false
	}
	return omitLegacyCommandSources(oldValue, reflect.TypeFor[Window]()) && reflect.DeepEqual(oldValue, newValue)
}

func omitLegacyCommandSources(value any, t reflect.Type) bool {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	changed := false
	switch node := value.(type) {
	case map[string]any:
		if t == reflect.TypeFor[MutationCommand]() && node["dataSourceRef"] == "" {
			delete(node, "dataSourceRef")
			changed = true
		}
		switch t.Kind() {
		case reflect.Struct:
			for _, field := range reflect.VisibleFields(t) {
				name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
				if name == "" {
					name = field.Name
				}
				if child, ok := node[name]; ok && omitLegacyCommandSources(child, field.Type) {
					changed = true
				}
			}
		case reflect.Map:
			for _, child := range node {
				if omitLegacyCommandSources(child, t.Elem()) {
					changed = true
				}
			}
		}
	case []any:
		if t.Kind() == reflect.Slice || t.Kind() == reflect.Array {
			for _, child := range node {
				if omitLegacyCommandSources(child, t.Elem()) {
					changed = true
				}
			}
		}
	}
	return changed
}

// NormalizeWindowReferenceVariant reads an internally stored variant, verifies
// its original content key, and removes obsolete consumer reference hashes.
// The caller must separately authorize the owning stored resource.
func NormalizeWindowReferenceVariant(raw json.RawMessage, expected string) (*WindowResourceVariant, error) {
	var variant WindowResourceVariant
	if err := decodeWindowResourceJSON(raw, &variant); err != nil {
		return nil, err
	}
	canonical, fingerprint, err := canonicalVariantFingerprint(variant)
	if err != nil {
		return nil, err
	}
	if fingerprint != expected {
		var stored storedVariantShape
		if err = json.Unmarshal(raw, &stored); err != nil {
			return nil, err
		}
		if err = stored.verifyOriginal(expected, canonical, stored.hasLegacyReferences()); err != nil {
			return nil, err
		}
	}
	variant.Fingerprint = fingerprint
	return &variant, nil
}
