package artifactrelease

import (
	"math"
	"strings"
	"time"

	"github.com/viant/authz"
	"github.com/viant/forge/backend/artifactcohort"
	identity "github.com/viant/forge/backend/resource"
)

// These methods use the existing authenticated MCP tools/call boundary. A
// producer derives tenant, account and workspace from its verified actor;
// none of the request DTOs accepts those authority fields.
const (
	Capability       = "io.viant/artifact-releases/v1"
	MethodList       = "releases/list"
	MethodCandidates = "releases/candidates"
	MethodPublish    = "releases/publish"
	MethodPromote    = "releases/promote"
	MethodHistory    = "releases/history"
)

// Methods returns the authenticated MCP management tools in display order.
// Callers register typed input/output schemas from the DTOs below.
func Methods() []string {
	return []string{MethodList, MethodCandidates, MethodPublish, MethodPromote, MethodHistory}
}

const (
	StatusInactive = "inactive"
	StatusPending  = "pending"
	StatusActive   = "active"
	StatusFailed   = "failed"
)

const (
	ScopeGlobal    = "global"
	ScopeNamespace = "namespace"
)

func validReleaseScope(scope string) bool {
	return scope == "" || scope == ScopeGlobal || scope == ScopeNamespace
}

type ListInput struct {
	// Name reads one channel in the specified namespace, including its active graph.
	Name string `json:"name,omitempty"`
	// Optional exact component identity. Omit scope to follow the active family.
	ComponentID string `json:"componentId,omitempty"`
	Scope       string `json:"scope,omitempty"`
	Namespace   string `json:"namespace"`
}

func (in ListInput) Validate() error {
	if in.Name != "" && (!validName(in.Name) || in.ComponentID != "") {
		return ErrInvalid
	}
	if in.ComponentID != "" && (!validName(in.ComponentID) || in.Scope != "") {
		return ErrInvalid
	}
	if !validReleaseScope(in.Scope) || !validName(in.Namespace) {
		return ErrInvalid
	}
	return nil
}

type CandidatesInput struct {
	// URI and Version together request exactly one validated candidate.
	URI       string `json:"uri,omitempty"`
	Version   uint64 `json:"version,omitempty"`
	Scope     string `json:"scope,omitempty"`
	Namespace string `json:"namespace"`
}

func (in CandidatesInput) Validate() error {
	if in.URI != "" || in.Version != 0 {
		uri, err := identity.ParseResourceURI(in.URI)
		if err != nil || uri.Namespace != in.Namespace || !artifactcohort.RootKind(uri.Kind) || uri.String() != in.URI || in.Version == 0 || in.Version > math.MaxInt64 {
			return ErrInvalid
		}
	}
	if !validReleaseScope(in.Scope) || !validName(in.Namespace) {
		return ErrInvalid
	}
	return nil
}

// Publish stages one exact immutable bundle and a channel revision. The
// trusted adapter resolves root bytes and named policy heads, then calls
// NewBundle and PrepareChannelUpdate inside its publication lifecycle.
type PublishInput struct {
	Inactive         bool                     `json:"inactive,omitempty"`
	Scope            string                   `json:"scope,omitempty"`
	Public           bool                     `json:"public,omitempty"`
	Namespace        string                   `json:"namespace"`
	Name             string                   `json:"name"`
	Description      string                   `json:"description,omitempty"`
	Policies         []authz.NamedReference   `json:"policies"`
	Roots            []artifactcohort.RootRef `json:"roots"`
	ExpectedRevision uint64                   `json:"expectedRevision"`
}

func (in PublishInput) Validate() error {
	if !validReleaseScope(in.Scope) || !validName(in.Namespace) || !validName(in.Name) || strings.TrimSpace(in.Description) != in.Description || len(in.Description) > 4096 || in.ExpectedRevision > math.MaxInt64 || (in.Public && len(in.Policies) != 0 || !in.Public && len(in.Policies) == 0) || in.Inactive != (len(in.Roots) == 0) || in.Inactive && (in.ExpectedRevision == 0 || in.Public || in.Roots == nil) {
		return ErrInvalid
	}
	priorPolicies := map[string]bool{}
	for _, ref := range in.Policies {
		key := policyKey(ref)
		if !ref.Valid() || priorPolicies[key] {
			return ErrInvalid
		}
		priorPolicies[key] = true
	}
	priorRoots := map[string]bool{}
	for _, root := range in.Roots {
		if validateRoot(in.Namespace, root) != nil || priorRoots[root.URI] {
			return ErrInvalid
		}
		priorRoots[root.URI] = true
	}
	return nil
}

// Promote selects a previously retained bundle. Rollback uses the same
// operation with an older bundle hash; no producer source is rebuilt.
type PromoteInput struct {
	Scope            string `json:"scope,omitempty"`
	SourceNamespace  string `json:"sourceNamespace,omitempty"`
	Namespace        string `json:"namespace"`
	Name             string `json:"name"`
	BundleHash       string `json:"bundleHash"`
	ExpectedRevision uint64 `json:"expectedRevision"`
}

func (in PromoteInput) Validate() error {
	if !validReleaseScope(in.Scope) || (in.SourceNamespace != "" && (in.Scope != ScopeGlobal || !validName(in.SourceNamespace))) || !validName(in.Namespace) || !validName(in.Name) || !validHash(in.BundleHash) || in.ExpectedRevision > math.MaxInt64 {
		return ErrInvalid
	}
	return nil
}

type HistoryInput struct {
	Scope           string `json:"scope,omitempty"`
	SourceNamespace string `json:"sourceNamespace,omitempty"`
	Namespace       string `json:"namespace"`
	Name            string `json:"name"`
}

func (in HistoryInput) Validate() error {
	if !validReleaseScope(in.Scope) || (in.SourceNamespace != "" && (in.Scope != ScopeGlobal || !validName(in.SourceNamespace))) || !validName(in.Namespace) || !validName(in.Name) {
		return ErrInvalid
	}
	return nil
}

// Result is returned by publication/promote and listed channels. Status
// "active" and Activated=true are legal only after the producer completed
// Publisher projection and the durable channel CAS. A pending result is not
// an authority to serve the candidate release.
type Result struct {
	Channel     Channel `json:"channel"`
	Bundle      *Bundle `json:"bundle,omitempty"`
	Status      string  `json:"status"`
	Activated   bool    `json:"activated"`
	OperationID string  `json:"operationId,omitempty"`
}

func (out Result) Validate() error {
	if err := ValidateChannel(out.Channel); err != nil {
		return err
	}
	switch out.Status {
	case StatusInactive:
		if out.Activated || out.Bundle == nil || !out.Bundle.Inactive || out.Channel.ActiveBundleHash != out.Bundle.Hash || out.Channel.Public || out.Channel.Revision == 0 {
			return ErrInvalid
		}
	case StatusActive:
		if out.Bundle != nil && out.Bundle.Inactive {
			return ErrInvalid
		}
		if !out.Activated || out.Channel.ActiveBundleHash == "" {
			return ErrInvalid
		}
	case StatusPending, StatusFailed:
		if out.Activated {
			return ErrInvalid
		}
	default:
		return ErrInvalid
	}
	if out.Bundle != nil {
		if err := ValidateBundle(*out.Bundle); err != nil || out.Bundle.Namespace != out.Channel.Key.Namespace || out.Status == StatusActive && out.Bundle.Hash != out.Channel.ActiveBundleHash {
			return ErrInvalid
		}
	}
	return nil
}

// ComponentAudience describes an active assignment, not an execution grant.
// Selected identifies the highest matching release of the signed-in caller.
type ComponentAudience struct {
	Name     string                `json:"name"`
	Version  uint64                `json:"version"`
	Priority int                   `json:"priority"`
	Public   bool                  `json:"public,omitempty"`
	Policy   *authz.NamedReference `json:"policy,omitempty"`
	Selected bool                  `json:"selected"`
}

type ListOutput struct {
	ComponentAudiences []ComponentAudience `json:"componentAudiences,omitempty"`
	ComponentID        string              `json:"componentId,omitempty"`
	Channels           []Result            `json:"channels"`
}

type Candidate struct {
	// Only returned by an authorized exact revision read. Never part of a
	// published component descriptor or an authorization credential.
	RevisionAuthor string                 `json:"revisionAuthor,omitempty"`
	SourceRevision int64                  `json:"sourceRevision,omitempty"`
	Root           artifactcohort.RootRef `json:"root"`
	Title          string                 `json:"title,omitempty"`
}

type CandidatesOutput struct {
	Artifacts []Candidate `json:"artifacts"`
}

// History is an audit projection of applied or pending channel revisions.
// It never supplies grants or a replacement for the current active channel.
type HistoryEntry struct {
	Revision    uint64     `json:"revision"`
	BundleHash  string     `json:"bundleHash"`
	Description string     `json:"description,omitempty"`
	Status      string     `json:"status"`
	CreatedAt   *time.Time `json:"createdAt,omitempty"`
}

type HistoryOutput struct {
	Entries []HistoryEntry `json:"entries"`
}
