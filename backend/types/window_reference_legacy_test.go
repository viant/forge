package types

import (
	"encoding/json"
	"fmt"
	identity "github.com/viant/forge/backend/resource"
	"strings"
	"testing"
)

func TestLegacyStoredVariantNormalizesConsumerHashes(t *testing.T) {
	// This synthetic stored shape predates logical datasource references.
	raw := json.RawMessage(`{"window":{"view":{"content":{"id":"root"}}},"dataSources":{},"dataSourceResources":{"rows":{"resource":{"uri":"datasource://example/rows","revision":"1"},"contentFingerprint":"legacy-private-hash","providerIdentity":"provider"}}}`)
	var stored struct {
		Window      *Window                    `json:"window"`
		DataSources map[string]json.RawMessage `json:"dataSources"`
		References  map[string]json.RawMessage `json:"dataSourceResources"`
	}
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	canonical, err := json.Marshal(stored)
	if err != nil {
		t.Fatal(err)
	}
	original := identity.ContentFingerprint(canonical)
	variant, err := NormalizeWindowReferenceVariant(raw, original)
	if err != nil {
		t.Fatal(err)
	}
	if variant.DataSourceResources["rows"].ContentFingerprint != "" {
		t.Fatal("legacy consumer hash retained")
	}
	if _, err = NormalizeWindowReferenceVariant(raw, identity.ContentFingerprint([]byte("forged"))); err == nil {
		t.Fatal("stored content integrity bypassed")
	}
}

// Generated with WindowVariantFingerprint on Forge 97216d0c, before an
// unbound MutationCommand datasource became omitempty.
const legacyCommandVariant = `{"window":{"windowKey":"catalog","dataSource":null,"view":{"layout":{"orientation":"","rows":0},"content":{"id":"root"}},"dialogs":[{"id":"dialog","title":"","content":null,"actions":[{"id":"archive","label":"","mutationCommand":{"commandId":"archive","dataSourceRef":"","prepare":"Archive.prepare"}}]}]},"dataSources":{}}`
const legacyCommandKey = "86edbd6e81774aab06b2a3d996047afff4d67f163985faf784c0f0c010c8b9f8"

func TestLegacyEmptyMutationSource(t *testing.T) {
	raw := json.RawMessage(legacyCommandVariant)
	if identity.ContentFingerprint(raw) != legacyCommandKey {
		t.Fatal("fixture differs from historical encoder")
	}
	v, err := NormalizeWindowReferenceVariant(raw, legacyCommandKey)
	if err != nil {
		t.Fatal(err)
	}
	cmd := v.Window.Dialogs[0].Actions[0].MutationCommand
	if cmd.CommandID != "archive" || cmd.Prepare != "Archive.prepare" || cmd.DataSourceRef != "" {
		t.Fatal("changed mutation command")
	}
	current, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	key := identity.ContentFingerprint(current)
	if key == legacyCommandKey || v.Fingerprint != key {
		t.Fatal("incorrect normalized fingerprint")
	}
	if _, err := NormalizeWindowReferenceVariant(current, key); err != nil {
		t.Fatal(err)
	}
	envelope := fmt.Sprintf(`{"schemaVersion":2,"format":"window.bundle","targets":[{"target":{},"variant":%q}],"variants":{%q:%s}}`, legacyCommandKey, legacyCommandKey, raw)
	compiled, err := CompileWindowResource([]byte(envelope))
	if err != nil {
		t.Fatal(err)
	}
	selected, err := compiled.Select(nil)
	if err != nil {
		t.Fatal(err)
	}
	if selected.Fingerprint != key {
		t.Fatal("target still uses historical fingerprint")
	}
	for name, tc := range map[string]struct {
		raw string
		key string
	}{
		"edited command":               {strings.Replace(legacyCommandVariant, "Archive.prepare", "Other.prepare", 1), legacyCommandKey},
		"edited datasource":            {strings.Replace(legacyCommandVariant, `"dataSourceRef":""`, `"dataSourceRef":"other"`, 1), legacyCommandKey},
		"removed original empty field": {string(current), legacyCommandKey},
		"forged hash":                  {legacyCommandVariant, identity.ContentFingerprint([]byte("untrusted"))},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := NormalizeWindowReferenceVariant([]byte(tc.raw), tc.key); err == nil {
				t.Fatal("accepted modified input")
			}
		})
	}
	// A mismatched canonical entry must not be hidden by a converging
	// historical variant in the envelope.
	var bundle map[string]json.RawMessage
	if err := json.Unmarshal([]byte(envelope), &bundle); err != nil {
		t.Fatal(err)
	}
	var variants map[string]json.RawMessage
	if err := json.Unmarshal(bundle["variants"], &variants); err != nil {
		t.Fatal(err)
	}
	variants[key] = json.RawMessage(strings.Replace(string(current), "Archive.prepare", "Other.prepare", 1))
	bundle["variants"], err = json.Marshal(variants)
	if err != nil {
		t.Fatal(err)
	}
	conflicting, err := json.Marshal(bundle)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := CompileWindowResource(conflicting); err == nil {
		t.Fatal("accepted a conflicting occupant")
	}
	unsupported := strings.Replace(legacyCommandVariant, `"commandId":"archive"`, `"commandId":"archive","unknownLegacyField":true`, 1)
	if _, err := NormalizeWindowReferenceVariant([]byte(unsupported), identity.ContentFingerprint([]byte(unsupported))); err == nil {
		t.Fatal("accepted unrelated schema change")
	}
}
