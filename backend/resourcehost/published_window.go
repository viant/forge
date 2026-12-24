// SPDX-License-Identifier: Apache-2.0
package resource

import (
	"bytes"
	"context"
	"encoding/json"
	"sync"

	"github.com/tiendc/go-deepcopy"

	primitive "github.com/viant/forge/backend/provider/contract"
	identity "github.com/viant/forge/backend/resource"
	"github.com/viant/forge/backend/types"
)

type windowDefinitionRead struct {
	result      *Result[json.RawMessage]
	variant     *types.WindowResourceVariant
	independent bool
}

// publishedWindowTemplate is immutable representation metadata, never authority.
// Publication already validated the closure; the original content hash keys it.
type publishedWindowTemplate struct {
	historical bool
	targets    []types.WindowTargetBinding
	variants   map[string]func() (*types.WindowResourceVariant, error)
}

// A published hash can contain several profiles that select the same variant.
// Decode only selected variants, once per entry in the gateway's bounded cache.
// The closure has no request context, principal, selection token or authority.
func publishedVariant(raw json.RawMessage, historical bool) func() (*types.WindowResourceVariant, error) {
	return sync.OnceValues(func() (*types.WindowResourceVariant, error) {
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.UseNumber()
		var variant types.WindowResourceVariant
		var dest any = &variant
		if historical {
			dest = &variant.Window
		}
		if err := decoder.Decode(dest); err != nil {
			return nil, err
		}
		if variant.Window == nil {
			return nil, identity.ErrResourceDenied
		}
		return &variant, nil
	})
}

// OpenPublishedWindowVariantForProvider adapts the shared typed loader to
// browser delivery while retaining the binding's trusted producer identity.
// Returned variants and descriptor bytes belong to the caller; only immutable
// producer representations are cached. A covered failure never falls back.
func (g *Gateway) OpenPublishedWindowVariantForProvider(ctx context.Context, expectedProvider, uriText string, target *types.WindowTarget) (*types.WindowResourceVariant, string, error) {
	if g == nil || ctx == nil || ctx.Err() != nil || expectedProvider == "" {
		return nil, "", identity.ErrResourceDenied
	}
	uri, err := identity.ParseResourceURI(uriText)
	if err != nil || uri.Kind != "window" {
		return nil, "", identity.ErrResourceDenied
	}
	source, claimed := g.publishedNamespace(uri.Namespace)
	if !claimed || source.connection.ProviderIdentity != expectedProvider {
		return nil, "", identity.ErrResourceDenied
	}
	connection := source.connection
	connection.Generation = g.generation(connection.Name)
	selected, err := g.readPublishedWindow(ctx, connection, identity.ResourceRef{URI: uriText}, nil, target)
	if err != nil {
		return nil, "", err
	}
	return selected.variant, selected.result.ResolvedResource.ContentFingerprint, nil
}

func (c *WindowCatalog) readWindow(ctx context.Context, connection Connection, ref identity.ResourceRef, pin *identity.ResolvedResource, target *types.WindowTarget) (*windowDefinitionRead, error) {
	uri, err := identity.ParseResourceURI(ref.URI)
	if err != nil {
		return nil, err
	}
	if _, covered := c.Gateway.publishedNamespace(uri.Namespace); covered {
		return c.Gateway.readPublishedWindow(ctx, connection, ref, pin, target)
	}
	got, err := GetWithCodec[*types.CompiledWindowResource](ctx, c.Gateway, connection, ref, pin, DefinitionCodec[*types.CompiledWindowResource]{ID: "forge.window.resource.v1", Parse: types.CompileWindowResource})
	if err != nil {
		return nil, err
	}
	variant, err := got.Definition.Select(target)
	if err != nil {
		return nil, err
	}
	return &windowDefinitionRead{result: &Result[json.RawMessage]{GetResult: got.GetResult, definitionCache: got.definitionCache}, variant: variant, independent: got.Definition.IndependentDefinitions()}, nil
}
func (g *Gateway) readPublishedWindow(ctx context.Context, connection Connection, ref identity.ResourceRef, pin *identity.ResolvedResource, target *types.WindowTarget) (*windowDefinitionRead, error) {
	uri, err := identity.ParseResourceURI(ref.URI)
	if err != nil || uri.Kind != "window" || ref.Revision != "" {
		return nil, identity.ErrResourceDenied
	}
	if _, covered, err := g.publishedForURI(connection, uri); !covered || err != nil {
		if err != nil {
			return nil, err
		}
		return nil, identity.ErrResourceDenied
	}
	loaded, err := Load[*publishedWindowTemplate](ctx, g, ref.URI, PublishedCodec[*publishedWindowTemplate]{ID: "forge.published-window.v1", Immutable: true, CaptureVersion: true, Decode: func(_ context.Context, _ string, raw json.RawMessage) (*publishedWindowTemplate, error) {
		var envelope struct {
			Format   string                      `json:"format"`
			Targets  []types.WindowTargetBinding `json:"targets"`
			Variants map[string]json.RawMessage  `json:"variants"`
		}
		if err := json.Unmarshal(raw, &envelope); err != nil {
			return nil, err
		}
		template := &publishedWindowTemplate{historical: envelope.Format == "", targets: envelope.Targets,
			variants: make(map[string]func() (*types.WindowResourceVariant, error), len(envelope.Variants))}
		if template.historical {
			template.variants[""] = publishedVariant(raw, true)
		} else {
			for id, body := range envelope.Variants {
				template.variants[id] = publishedVariant(body, false)
			}
		}
		return template, nil
	}})
	if err != nil {
		return nil, err
	}
	template := loaded.Value
	selected := *loaded.Resource
	if pin != nil {
		if pin.URI != selected.URI || pin.ProviderIdentity != selected.ProviderIdentity || pin.ResourceCandidate != selected.ResourceCandidate || pin.AuthorityBinding != selected.AuthorityBinding {
			return nil, identity.ErrResourceDenied
		}
		selected = *pin
	}
	normalized := types.WindowTarget{}
	if target != nil {
		normalized = *target
	}
	normalized, err = normalized.Normalize()
	if err != nil {
		return nil, err
	}
	var id string
	if template.historical {
		presentation := normalized
		presentation.SelectionToken = ""
		presentation.ExecutionProof = nil
		if !types.SameWindowTarget(&presentation, nil) {
			return nil, identity.ErrResourceDenied
		}
	} else {
		binding, err := types.SelectWindowTargetBinding(template.targets, normalized)
		if err != nil {
			return nil, err
		}
		id = binding.Variant
	}
	load := template.variants[id]
	if load == nil {
		return nil, identity.ErrResourceDenied
	}
	original, err := load()
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	// Match CompiledWindowResource.Select. Projection and binding may mutate
	// nested metadata and descriptor bytes, so a shallow copy is insufficient.
	var variant types.WindowResourceVariant
	if err := deepcopy.Copy(&variant, original, deepcopy.CopyViaCopyingMethod(false)); err != nil {
		return nil, err
	}
	variant.Fingerprint = id
	if template.historical {
		variant.Fingerprint = selected.ContentFingerprint
	}
	variant.Window.ResourceTarget = &normalized
	variant.PublishedVersion = loaded.Version
	if err = g.verifyPublishedPin(ctx, connection, selected); err != nil {
		return nil, err
	}
	state := primitive.ResourceState{URI: ref.URI, Kind: uri.Kind, Namespace: uri.Namespace, Name: uri.Name, Lifecycle: identity.PublishedCandidate, ContentFingerprint: selected.ContentFingerprint}
	if sequence := sequenceFromContext(ctx); sequence != nil {
		sequence.constrainLease(selected.ValidUntil)
	}
	return &windowDefinitionRead{result: &Result[json.RawMessage]{GetResult: primitive.GetResult{Resource: &state, ResolvedResource: &selected}}, variant: &variant}, nil
}
