package types

// MutationPreparationStep supplies an acknowledged receipt before the terminal writer.
type MutationPreparationStep struct {
	When    map[string]interface{} `json:"when,omitempty" yaml:"when,omitempty"`
	Command *MutationCommand       `json:"command" yaml:"command"`
	Cleanup *MutationCommand       `json:"cleanup,omitempty" yaml:"cleanup,omitempty"`
	// ReuseReceiptForFile names a top-level source form file field. A retry may
	// reuse the confirmed upload receipt for the same draft, selection and request.
	// A confirmed root write clears the matching field.
	ReuseReceiptForFile string `json:"reuseReceiptForFile,omitempty" yaml:"reuseReceiptForFile,omitempty"`
}

// MutationGroupMember is an independent writer in a single confirmed operation.
type MutationGroupMember struct {
	When    map[string]interface{} `json:"when,omitempty" yaml:"when,omitempty"`
	Command *MutationCommand       `json:"command" yaml:"command"`
}

// ReceiptIdentity requires returned row identities to match this invocation.
type ReceiptIdentity struct {
	// EnvelopeField permits one wrapper containing the returned rows in this field.
	EnvelopeField   string `json:"envelopeField,omitempty" yaml:"envelopeField,omitempty"`
	Field           string `json:"field" yaml:"field"`
	SubmittedValues string `json:"submittedValues,omitempty" yaml:"submittedValues,omitempty"`
	SubmittedRows   string `json:"submittedRows,omitempty" yaml:"submittedRows,omitempty"`
	SubmittedField  string `json:"submittedField,omitempty" yaml:"submittedField,omitempty"`
	Generated       bool   `json:"generated,omitempty" yaml:"generated,omitempty"`
}

// ReviewedScopeMatch compares a value from the original dialog launch arguments
// with a live window or datasource value immediately before writer dispatch.
type ReviewedScopeMatch struct {
	Parameter     string `json:"parameter" yaml:"parameter"`
	Source        string `json:"source" yaml:"source"`
	Field         string `json:"field" yaml:"field"`
	DataSourceRef string `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
}

// MutationCommand describes the generic mutation lifecycle shared by workflow
// primitives. Business validation and persistence remain owned by the target
// datasource; Forge owns pending/success/error state and reconciliation.
type MutationCommand struct {
	// ReviewedScope binds a dialog footer command to the original actor and named launch values.
	// Its preparation steps, group members and cleanup inherit the same dispatch boundary.
	ReviewedScope []ReviewedScopeMatch `json:"reviewedScope,omitempty" yaml:"reviewedScope,omitempty"`
	// Group replaces the terminal writer with independently acknowledged writers.
	// An optional root prepare returns parameter maps keyed by member command ID.
	Group           []MutationGroupMember `json:"group,omitempty" yaml:"group,omitempty"`
	ReceiptIdentity *ReceiptIdentity      `json:"receiptIdentity,omitempty" yaml:"receiptIdentity,omitempty"`
	// ClearFormFields clears the named draft fields after an acknowledged root write if their submitted values are still current.
	ClearFormFields []string `json:"clearFormFields,omitempty" yaml:"clearFormFields,omitempty"`
	// ReceiptWhen requires the invocation's normalized rows to confirm the requested operation.
	ReceiptWhen map[string]interface{} `json:"receiptWhen,omitempty" yaml:"receiptWhen,omitempty"`
	// RejectedWhen identifies a definitive producer rejection on a root or preparation command with ReceiptWhen.
	RejectedWhen map[string]interface{} `json:"rejectedWhen,omitempty" yaml:"rejectedWhen,omitempty"`
	// Recovery checks the original write through an authoritative reader when its receipt is unknown.
	Recovery     *MutationRecovery         `json:"recovery,omitempty" yaml:"recovery,omitempty"`
	Before       []MutationPreparationStep `json:"before,omitempty" yaml:"before,omitempty"`
	CleanupState map[string]interface{}    `json:"cleanupState,omitempty" yaml:"cleanupState,omitempty"`

	// SerializationGroup optionally serializes commands in the same context/window, across writers.
	SerializationGroup  string                      `json:"serializationGroup,omitempty" yaml:"serializationGroup,omitempty"`
	ClassName           string                      `json:"className,omitempty" yaml:"className,omitempty"`
	CommandID           string                      `json:"commandId,omitempty" yaml:"commandId,omitempty"`
	Label               string                      `json:"label,omitempty" yaml:"label,omitempty"`
	Icon                string                      `json:"icon,omitempty" yaml:"icon,omitempty"`
	HideLabel           bool                        `json:"hideLabel,omitempty" yaml:"hideLabel,omitempty"`
	Intent              string                      `json:"intent,omitempty" yaml:"intent,omitempty"`
	Confirm             string                      `json:"confirm,omitempty" yaml:"confirm,omitempty"`
	ConfirmSelection    *SelectionConfirmation      `json:"confirmSelection,omitempty" yaml:"confirmSelection,omitempty"`
	InvalidMessage      string                      `json:"invalidMessage,omitempty" yaml:"invalidMessage,omitempty"`
	TimeoutMs           int                         `json:"timeoutMs,omitempty" yaml:"timeoutMs,omitempty"`
	InvocationParameter string                      `json:"invocationParameter,omitempty" yaml:"invocationParameter,omitempty"`
	DataSourceRef       string                      `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
	Parameters          []*Parameter                `json:"parameters,omitempty" yaml:"parameters,omitempty"`
	Payload             *ResourcePayloadPreparation `json:"payload,omitempty" yaml:"payload,omitempty"`
	ValidateWhen        map[string]interface{}      `json:"validateWhen,omitempty" yaml:"validateWhen,omitempty"`
	PendingState        map[string]interface{}      `json:"pendingState,omitempty" yaml:"pendingState,omitempty"`
	// ResultState maps window form fields to ordered selectors in this invocation's normalized writer rows.
	ResultState map[string][]string `json:"resultState,omitempty" yaml:"resultState,omitempty"`
	// SettledFormPatch names the action that projects verified evidence into the submitting dialog.
	SettledFormPatch string `json:"settledFormPatch,omitempty" yaml:"settledFormPatch,omitempty"`
	// SettledFormPatchSource opts into a confirmed writer receipt instead of verified readback.
	SettledFormPatchSource string `json:"settledFormPatchSource,omitempty" yaml:"settledFormPatchSource,omitempty"`
	// SettledFormPatchFields protects submitted form values and file choices through receipt settlement.
	SettledFormPatchFields []string `json:"settledFormPatchFields,omitempty" yaml:"settledFormPatchFields,omitempty"`
	// SuccessFormState patches the submitting dialog's form after acknowledgement if
	// its presentation, authorization and submitted field values are still current.
	SuccessFormState   map[string]interface{} `json:"successFormState,omitempty" yaml:"successFormState,omitempty"`
	SuccessState       map[string]interface{} `json:"successState,omitempty" yaml:"successState,omitempty"`
	ErrorState         map[string]interface{} `json:"errorState,omitempty" yaml:"errorState,omitempty"`
	IndeterminateState map[string]interface{} `json:"indeterminateState,omitempty" yaml:"indeterminateState,omitempty"`
	Reconcile          *ReconcileSpec         `json:"reconcile,omitempty" yaml:"reconcile,omitempty"`
	Refresh            []RefreshSpec          `json:"refresh,omitempty" yaml:"refresh,omitempty"`
	// FailureHandler names a namespace-qualified action on a reviewed dialog footer
	// with one writer and an explicit receipt check. Static failure states still apply.
	FailureHandler *string `json:"failureHandler,omitempty" yaml:"failureHandler,omitempty"`
	// Prepare names an optional async handler that returns the final parameter map
	// after confirmation and before the writer is invoked.
	Prepare string `json:"prepare,omitempty" yaml:"prepare,omitempty"`
	// PrepareRead supplies fresh rows to the named prepare hook before a single writer.
	PrepareRead *MutationPrepareRead `json:"prepareRead,omitempty" yaml:"prepareRead,omitempty"`
}

type MutationPrepareRead struct {
	DataSourceRef string                     `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
	Parameters    []*Parameter               `json:"parameters,omitempty" yaml:"parameters,omitempty"`
	Checks        []MutationPrepareReadCheck `json:"checks,omitempty" yaml:"checks,omitempty"`
}

// MutationPrepareReadCheck names one reader whose rows belong to the submitting command.
type MutationPrepareReadCheck struct {
	Name          string       `json:"name" yaml:"name"`
	DataSourceRef string       `json:"dataSourceRef" yaml:"dataSourceRef"`
	Parameters    []*Parameter `json:"parameters,omitempty" yaml:"parameters,omitempty"`
}

type MutationRecovery struct {
	DataSourceRef string `json:"dataSourceRef" yaml:"dataSourceRef"`
	// Parameter names the same scalar correlation parameter on the writer and the reader.
	Parameter string `json:"parameter" yaml:"parameter"`
}

type SelectionConfirmation struct {
	Action        string `json:"action,omitempty" yaml:"action,omitempty"`
	SingularLabel string `json:"singularLabel,omitempty" yaml:"singularLabel,omitempty"`
	PluralLabel   string `json:"pluralLabel,omitempty" yaml:"pluralLabel,omitempty"`
	LabelField    string `json:"labelField,omitempty" yaml:"labelField,omitempty"`
	IdentityField string `json:"identityField,omitempty" yaml:"identityField,omitempty"`
	MaxItems      int    `json:"maxItems,omitempty" yaml:"maxItems,omitempty"`
	Suffix        string `json:"suffix,omitempty" yaml:"suffix,omitempty"`
}

type ReconcileSpec struct {
	Mode           string   `json:"mode,omitempty" yaml:"mode,omitempty"` // replace|merge|remove|refetch
	DataSourceRef  string   `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
	IdentityField  string   `json:"identityField,omitempty" yaml:"identityField,omitempty"`
	IdentityFields []string `json:"identityFields,omitempty" yaml:"identityFields,omitempty"`
	ResultPath     string   `json:"resultPath,omitempty" yaml:"resultPath,omitempty"`
	RowsPath       string   `json:"rowsPath,omitempty" yaml:"rowsPath,omitempty"`
	// Verify checks an authoritative refetch before applying the submitting command's success effects.
	Verify *ReadbackVerification `json:"verify,omitempty" yaml:"verify,omitempty"`
}

type ReadbackVerification struct {
	// IDsParameter names the reader parameter that receives the acknowledged IDs.
	IDsParameter string          `json:"idsParameter" yaml:"idsParameter"`
	Scope        []ReadbackScope `json:"scope" yaml:"scope"`
	// Fields maps submitted row selectors to reader row selectors. Omitted submitted fields are skipped.
	Fields map[string]string `json:"fields,omitempty" yaml:"fields,omitempty"`
	// SubmittedRows can locate the original row values when the writer returns a generated ID.
	SubmittedRows string `json:"submittedRows,omitempty" yaml:"submittedRows,omitempty"`
}

type ReadbackScope struct {
	Field     string     `json:"field" yaml:"field"`
	Parameter *Parameter `json:"parameter" yaml:"parameter"`
	// PassToReader includes this named scope parameter in the reader request.
	PassToReader bool `json:"passToReader,omitempty" yaml:"passToReader,omitempty"`
}

type RefreshSpec struct {
	DataSourceRef  string `json:"dataSourceRef" yaml:"dataSourceRef"`
	BypassCache    bool   `json:"bypassCache,omitempty" yaml:"bypassCache,omitempty"`
	ClearSelection bool   `json:"clearSelection,omitempty" yaml:"clearSelection,omitempty"`
	// ResetPageOnSuccess starts the declared refresh at page one after a confirmed write.
	ResetPageOnSuccess bool `json:"resetPageOnSuccess,omitempty" yaml:"resetPageOnSuccess,omitempty"`
	// ClearSubmittedSelection removes only selected identities from the final prepared
	// writer parameters after success. Use submittedValues or submittedRows.
	ClearSubmittedSelection *ReceiptIdentity `json:"clearSubmittedSelection,omitempty" yaml:"clearSubmittedSelection,omitempty"`
	// AfterDialogAction defers this refresh until the named footer dismisses the verified presentation.
	AfterDialogAction string `json:"afterDialogAction,omitempty" yaml:"afterDialogAction,omitempty"`
}

type EditableCollection struct {
	DataSourceRef   string                        `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
	IdentityFields  []string                      `json:"identityFields,omitempty" yaml:"identityFields,omitempty"`
	Selection       *PrimitiveSelection           `json:"selection,omitempty" yaml:"selection,omitempty"`
	SelectionStatus bool                          `json:"selectionStatus,omitempty" yaml:"selectionStatus,omitempty"`
	SelectionPrompt string                        `json:"selectionPrompt,omitempty" yaml:"selectionPrompt,omitempty"`
	Operations      []EditableCollectionOperation `json:"operations,omitempty" yaml:"operations,omitempty"`
	Mutation        *MutationCommand              `json:"mutation,omitempty" yaml:"mutation,omitempty"`
}

type PrimitiveSelection struct {
	Mode         string                 `json:"mode,omitempty" yaml:"mode,omitempty"`
	Min          int                    `json:"min,omitempty" yaml:"min,omitempty"`
	Max          int                    `json:"max,omitempty" yaml:"max,omitempty"`
	DisabledWhen map[string]interface{} `json:"disabledWhen,omitempty" yaml:"disabledWhen,omitempty"`
	Every        map[string]interface{} `json:"every,omitempty" yaml:"every,omitempty"`
	Any          map[string]interface{} `json:"any,omitempty" yaml:"any,omitempty"`
	None         map[string]interface{} `json:"none,omitempty" yaml:"none,omitempty"`
}

// SelectionPreparation reads an operation's selected records before opening its draft dialog.
type SelectionPreparation struct {
	DataSourceRef string `json:"dataSourceRef" yaml:"dataSourceRef"`
	// ReviewParameters retains named launch values as private evidence for reviewedScope.
	ReviewParameters []string          `json:"reviewParameters,omitempty" yaml:"reviewParameters,omitempty"`
	IDsParameter     string            `json:"idsParameter,omitempty" yaml:"idsParameter,omitempty"`
	ParentParameter  string            `json:"parentParameter,omitempty" yaml:"parentParameter,omitempty"`
	IdentityField    string            `json:"identityField" yaml:"identityField"`
	ScopeFields      map[string]string `json:"scopeFields,omitempty" yaml:"scopeFields,omitempty"`
	MappingRef       string            `json:"mappingRef,omitempty" yaml:"mappingRef,omitempty"`
	CommonFields     bool              `json:"commonFields,omitempty" yaml:"commonFields,omitempty"`
	Prepare          string            `json:"prepare" yaml:"prepare"`
	PendingField     string            `json:"pendingField,omitempty" yaml:"pendingField,omitempty"`
	ErrorField       string            `json:"errorField,omitempty" yaml:"errorField,omitempty"`
}

type EditableCollectionOperation struct {
	PrepareSelection  *SelectionPreparation  `json:"prepareSelection,omitempty" yaml:"prepareSelection,omitempty"`
	Icon              string                 `json:"icon,omitempty" yaml:"icon,omitempty"`
	HideLabel         *bool                  `json:"hideLabel,omitempty" yaml:"hideLabel,omitempty"`
	AriaLabel         string                 `json:"ariaLabel,omitempty" yaml:"ariaLabel,omitempty"`
	ID                string                 `json:"id" yaml:"id"`
	Label             string                 `json:"label" yaml:"label"`
	Tooltip           string                 `json:"tooltip,omitempty" yaml:"tooltip,omitempty"`
	Intent            string                 `json:"intent,omitempty" yaml:"intent,omitempty"`
	DialogID          string                 `json:"dialogId,omitempty" yaml:"dialogId,omitempty"`
	Handler           string                 `json:"handler,omitempty" yaml:"handler,omitempty"`
	RequiresSelection bool                   `json:"requiresSelection,omitempty" yaml:"requiresSelection,omitempty"`
	Selection         *PrimitiveSelection    `json:"selection,omitempty" yaml:"selection,omitempty"`
	VisibleWhen       map[string]interface{} `json:"visibleWhen,omitempty" yaml:"visibleWhen,omitempty"`
	DisabledWhen      map[string]interface{} `json:"disabledWhen,omitempty" yaml:"disabledWhen,omitempty"`
	Parameters        []*Parameter           `json:"parameters,omitempty" yaml:"parameters,omitempty"`
	Mutation          *MutationCommand       `json:"mutation,omitempty" yaml:"mutation,omitempty"`
}

type AssignmentPicker struct {
	AvailableDataSourceRef string           `json:"availableDataSourceRef" yaml:"availableDataSourceRef"`
	AssignedDataSourceRef  string           `json:"assignedDataSourceRef" yaml:"assignedDataSourceRef"`
	IdentityFields         []string         `json:"identityFields,omitempty" yaml:"identityFields,omitempty"`
	LabelField             string           `json:"labelField,omitempty" yaml:"labelField,omitempty"`
	Assign                 *MutationCommand `json:"assign,omitempty" yaml:"assign,omitempty"`
	Unassign               *MutationCommand `json:"unassign,omitempty" yaml:"unassign,omitempty"`
	AllowMultiple          *bool            `json:"allowMultiple,omitempty" yaml:"allowMultiple,omitempty"`
}

type StatusWorkflow struct {
	Appearance  string                     `json:"appearance,omitempty" yaml:"appearance,omitempty"`
	Label       string                     `json:"label,omitempty" yaml:"label,omitempty"`
	ActiveState interface{}                `json:"activeState,omitempty" yaml:"activeState,omitempty"`
	StateLabels map[string]string          `json:"stateLabels,omitempty" yaml:"stateLabels,omitempty"`
	StateField  string                     `json:"stateField" yaml:"stateField"`
	Transitions []StatusWorkflowTransition `json:"transitions" yaml:"transitions"`
}

type StatusWorkflowTransition struct {
	ID            string                 `json:"id" yaml:"id"`
	From          []interface{}          `json:"from,omitempty" yaml:"from,omitempty"`
	To            interface{}            `json:"to" yaml:"to"`
	Label         string                 `json:"label" yaml:"label"`
	Confirm       string                 `json:"confirm,omitempty" yaml:"confirm,omitempty"`
	AvailableWhen map[string]interface{} `json:"availableWhen,omitempty" yaml:"availableWhen,omitempty"`
	Command       *MutationCommand       `json:"command" yaml:"command"`
}

type TreeEditorSpec struct {
	DataSourceRef        string                     `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
	LazyChildren         *TreeEditorLazyChildren    `json:"lazyChildren,omitempty" yaml:"lazyChildren,omitempty"`
	ChildrenField        string                     `json:"childrenField,omitempty" yaml:"childrenField,omitempty"`
	IdentityField        string                     `json:"identityField,omitempty" yaml:"identityField,omitempty"`
	LabelField           string                     `json:"labelField,omitempty" yaml:"labelField,omitempty"`
	SearchFields         []string                   `json:"searchFields,omitempty" yaml:"searchFields,omitempty"`
	SelectionMode        string                     `json:"selectionMode,omitempty" yaml:"selectionMode,omitempty"`
	SelectedField        string                     `json:"selectedField,omitempty" yaml:"selectedField,omitempty"`
	ExcludedField        string                     `json:"excludedField,omitempty" yaml:"excludedField,omitempty"`
	Searchable           *bool                      `json:"searchable,omitempty" yaml:"searchable,omitempty"`
	Collapsible          *bool                      `json:"collapsible,omitempty" yaml:"collapsible,omitempty"`
	DefaultExpandedDepth int                        `json:"defaultExpandedDepth,omitempty" yaml:"defaultExpandedDepth,omitempty"`
	InitialExpandedField string                     `json:"initialExpandedField,omitempty" yaml:"initialExpandedField,omitempty"`
	Cascade              string                     `json:"cascade,omitempty" yaml:"cascade,omitempty"`
	SelectionPolicy      *TreeEditorSelectionPolicy `json:"selectionPolicy,omitempty" yaml:"selectionPolicy,omitempty"`
	EmptyMessage         string                     `json:"emptyMessage,omitempty" yaml:"emptyMessage,omitempty"`
	Mutation             *MutationCommand           `json:"mutation,omitempty" yaml:"mutation,omitempty"`
}

type TreeEditorLazyChildren struct {
	DataSourceRef    string      `json:"dataSourceRef" yaml:"dataSourceRef"`
	ParentParameter  string      `json:"parentParameter" yaml:"parentParameter"`
	HasChildrenField string      `json:"hasChildrenField" yaml:"hasChildrenField"`
	Parameters       []Parameter `json:"parameters,omitempty" yaml:"parameters,omitempty"`
}

type TreeEditorSelectionPolicy struct {
	IncludeWhen           map[string]interface{}   `json:"includeWhen,omitempty" yaml:"includeWhen,omitempty"`
	ExcludeWhen           map[string]interface{}   `json:"excludeWhen,omitempty" yaml:"excludeWhen,omitempty"`
	ShownActions          bool                     `json:"shownActions,omitempty" yaml:"shownActions,omitempty"`
	AllActions            bool                     `json:"allActions,omitempty" yaml:"allActions,omitempty"`
	SearchFilterField     string                   `json:"searchFilterField,omitempty" yaml:"searchFilterField,omitempty"`
	BindDraft             bool                     `json:"bindDraft,omitempty" yaml:"bindDraft,omitempty"`
	DraftRows             *TreeEditorDraftRows     `json:"draftRows,omitempty" yaml:"draftRows,omitempty"`
	DisabledIDsField      string                   `json:"disabledIdsField,omitempty" yaml:"disabledIdsField,omitempty"`
	OpenedBranchesOnly    bool                     `json:"openedBranchesOnly,omitempty" yaml:"openedBranchesOnly,omitempty"`
	StoreOppositeChildren bool                     `json:"storeOppositeChildren,omitempty" yaml:"storeOppositeChildren,omitempty"`
	InheritSelection      bool                     `json:"inheritSelection,omitempty" yaml:"inheritSelection,omitempty"`
	LeafSelection         *TreeEditorLeafSelection `json:"leafSelection,omitempty" yaml:"leafSelection,omitempty"`
}

type TreeEditorDraftRows struct {
	Field      string   `json:"field" yaml:"field"`
	Projection []string `json:"projection" yaml:"projection"`
}

type TreeEditorLeafSelection struct {
	ExclusiveGroupField  string `json:"exclusiveGroupField,omitempty" yaml:"exclusiveGroupField,omitempty"`
	ExclusiveBranchField string `json:"exclusiveBranchField,omitempty" yaml:"exclusiveBranchField,omitempty"`
	CycleIncludeExclude  bool   `json:"cycleIncludeExclude,omitempty" yaml:"cycleIncludeExclude,omitempty"`
}

type WizardSpec struct {
	StateKey string           `json:"stateKey,omitempty" yaml:"stateKey,omitempty"`
	Steps    []WizardStep     `json:"steps" yaml:"steps"`
	Submit   *MutationCommand `json:"submit,omitempty" yaml:"submit,omitempty"`
}

type WizardStep struct {
	ExternalAdvance bool                   `json:"externalAdvance,omitempty" yaml:"externalAdvance,omitempty"`
	Terminal        bool                   `json:"terminal,omitempty" yaml:"terminal,omitempty"`
	Validate        string                 `json:"validate,omitempty" yaml:"validate,omitempty"`
	ID              string                 `json:"id" yaml:"id"`
	Label           string                 `json:"label" yaml:"label"`
	ContainerID     string                 `json:"containerId,omitempty" yaml:"containerId,omitempty"`
	VisibleWhen     map[string]interface{} `json:"visibleWhen,omitempty" yaml:"visibleWhen,omitempty"`
	ValidWhen       map[string]interface{} `json:"validWhen,omitempty" yaml:"validWhen,omitempty"`
}

type UploadCollectionSpec struct {
	Accept              []string         `json:"accept,omitempty" yaml:"accept,omitempty"`
	Multiple            *bool            `json:"multiple,omitempty" yaml:"multiple,omitempty"`
	MaxFiles            int              `json:"maxFiles,omitempty" yaml:"maxFiles,omitempty"`
	MaxBytes            int64            `json:"maxBytes,omitempty" yaml:"maxBytes,omitempty"`
	Transport           string           `json:"transport,omitempty" yaml:"transport,omitempty"` // mcpBlob
	BlobField           string           `json:"blobField,omitempty" yaml:"blobField,omitempty"`
	MetadataField       string           `json:"metadataField,omitempty" yaml:"metadataField,omitempty"`
	EmptyMessage        string           `json:"emptyMessage,omitempty" yaml:"emptyMessage,omitempty"`
	ReplaceConfirmation string           `json:"replaceConfirmation,omitempty" yaml:"replaceConfirmation,omitempty"`
	RetainOnSuccess     bool             `json:"retainOnSuccess,omitempty" yaml:"retainOnSuccess,omitempty"`
	UploadOnSelect      bool             `json:"uploadOnSelect,omitempty" yaml:"uploadOnSelect,omitempty"`
	Upload              *MutationCommand `json:"upload" yaml:"upload"`
}

type DerivedDataSourceSpec struct {
	Version         string            `json:"version,omitempty" yaml:"version,omitempty"`
	MaxRows         int               `json:"maxRows,omitempty" yaml:"maxRows,omitempty"`
	Sources         []string          `json:"sources" yaml:"sources"`
	OptionalSources []string          `json:"optionalSources,omitempty" yaml:"optionalSources,omitempty"`
	Pipeline        []DerivedDataStep `json:"pipeline" yaml:"pipeline"`
}

type DerivedDataStep struct {
	Operation       string                 `json:"operation" yaml:"operation"` // select|map|filter|sort|group|union|join
	Source          string                 `json:"source,omitempty" yaml:"source,omitempty"`
	On              []string               `json:"on,omitempty" yaml:"on,omitempty"`
	Fields          map[string]interface{} `json:"fields,omitempty" yaml:"fields,omitempty"` // legacy shorthand
	Projections     []DerivedProjection    `json:"projections,omitempty" yaml:"projections,omitempty"`
	GroupBy         []string               `json:"groupBy,omitempty" yaml:"groupBy,omitempty"`
	Measures        []DerivedMeasure       `json:"measures,omitempty" yaml:"measures,omitempty"`
	JoinType        string                 `json:"joinType,omitempty" yaml:"joinType,omitempty"`
	JoinCardinality string                 `json:"joinCardinality,omitempty" yaml:"joinCardinality,omitempty"`
	When            map[string]interface{} `json:"when,omitempty" yaml:"when,omitempty"`
	OrderBy         []TableSort            `json:"orderBy,omitempty" yaml:"orderBy,omitempty"`
}

type DerivedProjection struct {
	Target string      `json:"target" yaml:"target"`
	Source string      `json:"source,omitempty" yaml:"source,omitempty"`
	Value  interface{} `json:"value,omitempty" yaml:"value,omitempty"`
}

type DerivedMeasure struct {
	Target    string `json:"target" yaml:"target"`
	Source    string `json:"source,omitempty" yaml:"source,omitempty"`
	Operation string `json:"operation" yaml:"operation"` // count|sum|min|max|first|list
}

type PermissionBoundarySpec struct {
	Mode          string                 `json:"mode,omitempty" yaml:"mode,omitempty"` // resource|row|selection
	DataSourceRef string                 `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
	IdentityField string                 `json:"identityField,omitempty" yaml:"identityField,omitempty"`
	Capability    string                 `json:"capability,omitempty" yaml:"capability,omitempty"`
	VisibleWhen   map[string]interface{} `json:"visibleWhen,omitempty" yaml:"visibleWhen,omitempty"`
	DeniedMessage string                 `json:"deniedMessage,omitempty" yaml:"deniedMessage,omitempty"`
}

type ResponsiveDataGridSpec struct {
	IdentityColumns []string                           `json:"identityColumns,omitempty" yaml:"identityColumns,omitempty"`
	Breakpoints     map[string]ResponsiveDataGridState `json:"breakpoints,omitempty" yaml:"breakpoints,omitempty"`
}

type ResponsiveDataGridState struct {
	Columns         []string                          `json:"columns,omitempty" yaml:"columns,omitempty"`
	StickyColumns   []string                          `json:"stickyColumns,omitzero" yaml:"stickyColumns,omitempty"` // nil inherits; an empty list clears authored stickiness.
	ColumnOverrides map[string]map[string]interface{} `json:"columnOverrides,omitempty" yaml:"columnOverrides,omitempty"`
	Density         string                            `json:"density,omitempty" yaml:"density,omitempty"`
	RowLayout       string                            `json:"rowLayout,omitempty" yaml:"rowLayout,omitempty"`
	ReadOnlyCards   bool                              `json:"readOnlyCards,omitempty" yaml:"readOnlyCards,omitempty"`
	Style           map[string]interface{}            `json:"style,omitempty" yaml:"style,omitempty"`
}

type HistoryDiffSpec struct {
	DataSourceRef    string            `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
	IdentityField    string            `json:"identityField,omitempty" yaml:"identityField,omitempty"`
	BeforeField      string            `json:"beforeField,omitempty" yaml:"beforeField,omitempty"`
	AfterField       string            `json:"afterField,omitempty" yaml:"afterField,omitempty"`
	IgnoreFields     []string          `json:"ignoreFields,omitempty" yaml:"ignoreFields,omitempty"`
	FieldLabels      map[string]string `json:"fieldLabels,omitempty" yaml:"fieldLabels,omitempty"`
	RedactFields     []string          `json:"redactFields,omitempty" yaml:"redactFields,omitempty"`
	ArrayStrategy    string            `json:"arrayStrategy,omitempty" yaml:"arrayStrategy,omitempty"` // ordered|set
	RecordLabelField string            `json:"recordLabelField,omitempty" yaml:"recordLabelField,omitempty"`
}

type ScheduleEditorSpec struct {
	DataSourceRef       string           `json:"dataSourceRef,omitempty" yaml:"dataSourceRef,omitempty"`
	StartField          string           `json:"startField,omitempty" yaml:"startField,omitempty"`
	EndField            string           `json:"endField,omitempty" yaml:"endField,omitempty"`
	TimeZoneField       string           `json:"timeZoneField,omitempty" yaml:"timeZoneField,omitempty"`
	AllowOverlap        *bool            `json:"allowOverlap,omitempty" yaml:"allowOverlap,omitempty"`
	MinDuration         string           `json:"minDuration,omitempty" yaml:"minDuration,omitempty"`
	AllowAdd            *bool            `json:"allowAdd,omitempty" yaml:"allowAdd,omitempty"`
	AllowRemove         *bool            `json:"allowRemove,omitempty" yaml:"allowRemove,omitempty"`
	AmbiguousTimePolicy string           `json:"ambiguousTimePolicy,omitempty" yaml:"ambiguousTimePolicy,omitempty"`
	Mutation            *MutationCommand `json:"mutation,omitempty" yaml:"mutation,omitempty"`
}
