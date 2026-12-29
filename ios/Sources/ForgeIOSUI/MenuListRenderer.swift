import SwiftUI
import ForgeIOSRuntime

private let hostedWorkspaceDidOpenNotification = Notification.Name("forgeHostedWorkspaceDidOpen")

public struct MenuListRenderer: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.forgeDialogPresentation) private var dialogPresentation
    @Environment(\.openURL) private var openURL
    @Environment(\.forgePresentationDensity) private var presentationDensity

    private let runtime: ForgeRuntime?
    private let window: WindowContext?
    private let container: ContainerDef
    private let items: [ItemDef]
    @State private var predicateScope: MutationScope?

    @State private var pendingBlurEdits: [String: Task<Void, Never>] = [:]
    @State private var windowFormValues: [String: JSONValue] = [:]
    @State private var authorizationValues: [String: JSONValue] = [:]
    @State private var formValuesByDataSource: [String: [String: JSONValue]] = [:]
    @State private var inputValuesByDataSource: [String: InputState] = [:]
    @State private var metricsValuesByDataSource: [String: [String: JSONValue]] = [:]
    @State private var collectionValuesByDataSource: [String: [[String: JSONValue]]] = [:]
    @State private var eventVisibilityByItemID: [String: Bool] = [:]
    @State private var expandedSummaryValue: ExpandedMenuSummaryValue?
    @State private var displayProjectionRevision = 0
    @State private var projectedLabelValues: [String: JSONValue] = [:]

    public init(runtime: ForgeRuntime? = nil, window: WindowContext? = nil, container: ContainerDef, items: [ItemDef]) {
        self.runtime = runtime
        self.window = window
        self.container = container
        self.items = items
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if shouldUseCompactSelectGrid {
                LazyVGrid(
                    columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)],
                    spacing: 8
                ) {
                    ForEach(visibleItems) { item in
                        renderedItem(item)
                    }
                }
            } else if shouldUseInlineRow {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(visibleItems) { item in
                            renderedItem(item)
                        }
                    }
                }
            } else if shouldUseSummaryGrid {
                if summaryItems.isEmpty {
                    emptyStateCard("No data available for this section yet.")
                } else {
                    LazyVGrid(columns: summaryColumns, spacing: presentationDensity == .compact ? 8 : 12) {
                        ForEach(summaryItems) { item in
                            summaryCard(item)
                        }
                    }
                    if summaryItems.count < visibleItems.count {
                        Text("Some values are unavailable for this view.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            } else {
                ForEach(visibleItems) { item in
                    renderedItem(item)
                }
            }
        }
        .task(id: dataTaskKey) {
            await loadValues()
        }
        .onChange(of: inputValuesByDataSource) { _, _ in displayProjectionRevision += 1 }
        .onChange(of: formValuesByDataSource) { _, _ in displayProjectionRevision += 1 }
        .onChange(of: metricsValuesByDataSource) { _, _ in displayProjectionRevision += 1 }
        .onChange(of: collectionValuesByDataSource) { _, _ in displayProjectionRevision += 1 }
        .onChange(of: windowFormValues) { _, _ in displayProjectionRevision += 1 }
        .task(id: "\(dataTaskKey):labels:\(displayProjectionRevision)") {
            await projectLabelValues()
        }
        .task(id: dataSubscriptionKey) {
            await observeDataSources()
        }
        .task(id: [window?.windowID ?? "": predicateSources]) {
            predicateScope = nil
            guard let runtime, let window else { return }
            let sources = predicateSources
            let refs = Set(sources.keys)
            await observeWorkflowPredicateSources(runtime: runtime, windowID: window.windowID, sources: sources) {
                let snapshot = await runtime.workflowPredicateScope(windowID: window.windowID,
                    source: container.dataSourceRef ?? "", referencedDataSources: refs)
                guard !Task.isCancelled else { return }
                await MainActor.run { predicateScope = snapshot }
            }
        }
        .task(id: "authorization:\(window?.windowID ?? "")") {
            if let runtime, let window {
                authorizationValues = await runtime.windowMetadata(id: window.windowID)?.authorizationSnapshot ?? [:]
                let updates = await runtime.windowMetadataUpdates(id: window.windowID)
                for await metadata in updates {
                    guard !Task.isCancelled else { return }
                    authorizationValues = metadata?.authorizationSnapshot ?? [:]
                }
            }
        }
        .task(id: window?.windowID ?? "") {
            await observeWindowForm()
        }
        .task(id: itemVisibilityTaskKey) {
            await evaluateEventVisibility()
        }
        .alert(item: $expandedSummaryValue) { expanded in
            Alert(
                title: Text(expanded.label),
                message: Text(expanded.value),
                dismissButton: .default(Text("Done"))
            )
        }
    }

    private var dataTaskKey: String {
        [
            window?.windowID ?? "",
            container.id ?? "",
            relevantDataSourceRefs.joined(separator: "|"),
            items.map { $0.id ?? $0.label ?? "" }.joined(separator: "|")
        ].joined(separator: ":")
    }

    private var dataSubscriptionKey: String {
        [
            window?.windowID ?? "",
            relevantDataSourceRefs.joined(separator: "|"),
            "data"
        ].joined(separator: ":")
    }

    private var predicateSources: [String: Set<String>] {
        menuListPredicateSources(items) { resolveItemDataSourceRef($0) ?? "" }
    }

    private var visibleItems: [ItemDef] {
        items.filter { item in
            isVisible(item) && eventVisibilityByItemID[item.id ?? item.label ?? ""] != false
        }
    }

    private var itemVisibilityTaskKey: String {
        [
            window?.windowID ?? "",
            windowFormValues.signature,
            String(displayProjectionRevision),
            items.map { $0.id ?? $0.label ?? "" }.joined(separator: "|")
        ].joined(separator: ":")
    }

    private var summaryItems: [ItemDef] {
        visibleItems.filter { item in
            item.valueMap != nil || item.properties["emptyText"] != nil || !isPlaceholderSummaryValue(resolvedItemDisplayValue(item) ?? item.value?.displayString)
        }
    }

    private var shouldUseCompactSelectGrid: Bool {
        menuItemsUseCompactSelectGrid(visibleItems)
    }

    private var relevantDataSourceRefs: [String] {
        mergedMenuListDataSourceRefs(
            containerDataSourceRef: container.dataSourceRef,
            itemDataSourceRefs: items.map(resolveItemDataSourceRef(_:)) + items.map { $0.properties["optionsDataSourceRef"]?.stringValue }
        )
    }

    @ViewBuilder
    private func renderedItem(_ item: ItemDef) -> some View {
        Group {
            if item.lookup != nil { lookupInputItem(item) }
            else if NativeWidgetContract.kind(item) == "button" { buttonItem(item) }
            else if NativeWidgetContract.kind(item) == "link", item.link != nil { linkItem(item) }
            else if NativeWidgetContract.kind(item) == "label" { labelItem(item) }
            else {
                let file = formFileChoice(for: item)
                let declared = item.options.contains { $0.visibleWhen != nil || $0.hiddenWhen != nil } ? visibleOptions(for: item) : nil
                NativeWidgetView(item: item, value: resolvedItemValue(item) ?? NativeWidgetContract.initialValue(item, declared: declared), onChange: { value in
                    if NativeWidgetContract.kind(item) == "daterangepreset", let runtime, let window,
                       let patch = NativeDateRangePreset.patch(item: item, value: value, metrics: metricsValuesByDataSource[resolveItemDataSourceRef(item) ?? ""] ?? [:]) {
                        Task {
                            await runtime.setWindowFormValue(windowID: window.windowID, values: patch, bumpPrefillRevision: false)
                            applyItemValue(value, for: item)
                        }
                    } else { applyItemValue(value, for: item) }
                }, beginFileChoice: file?.begin, onFileChoice: file?.apply, windowForm: windowFormValues, onDraftChange: { values in
                    if let runtime, let window { Task { await runtime.setWindowFormValue(windowID: window.windowID, values: values, bumpPrefillRevision: false) } }
                }, onCustomApply: { values in
                    if let runtime, let window { Task {
                        await runtime.setWindowFormValue(windowID: window.windowID, values: values, bumpPrefillRevision: false)
                        applyItemValue(.string("custom"), for: item)
                    } }
                }, presetSyncKey: item.properties.signature + metricsValuesByDataSource.keys.sorted().map { $0 + (metricsValuesByDataSource[$0]?.signature ?? "") }.joined(), onPresetSync: { value in
                    guard let runtime, let window, let patch = NativeDateRangePreset.patch(item: item, value: value, metrics: metricsValuesByDataSource[resolveItemDataSourceRef(item) ?? ""] ?? [:]) else { return }
                    let start = item.properties["startField"]?.stringValue ?? "customDateStart", end = item.properties["endField"]?.stringValue ?? "customDateEnd"
                    if windowFormValues[start] != patch[start] || windowFormValues[end] != patch[end] {
                        Task { await runtime.setWindowFormValue(windowID: window.windowID, values: patch, bumpPrefillRevision: false) }
                    }
                }, loadedOptions: loadedOptions(for: item), declaredOptions: declared,
                    evaluateOptionCondition: { evaluateCondition($0, for: item) },
                    controlDisabled: { conditionDisables(item) || !isVisible(item) },
                    onBlur: { notifyItemBlur(item) })
            }
        }.disabled(NativeWidgetContract.presentationDisabled(item) || conditionDisables(item))
    }

    private func loadedOptions(for item: ItemDef) -> [(JSONValue, String)]? {
        guard let ref = item.properties["optionsDataSourceRef"]?.stringValue else { return nil }
        let valueKey = item.properties["optionValueField"]?.stringValue ?? "value"
        let labelKey = item.properties["optionLabelField"]?.stringValue ?? "label"
        return (collectionValuesByDataSource[ref] ?? []).compactMap { row in
            guard let value = row[valueKey] else { return nil }
            return (value, NativeWidgetContract.text(row[labelKey] ?? value))
        }
    }

    @ViewBuilder
    private func labelItem(_ item: ItemDef) -> some View {
        let title = item.label ?? item.title ?? item.id ?? "Item"
        let value = normalizedItemDisplayValue(item)
        let isInline = (item.appearance ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "inline"
        let isHeading = (item.appearance ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "heading"
        if isHeading {
            Text(value == "No data" ? title : value)
                .font(.title3.weight(.bold))
                .foregroundStyle(.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else if isInline {
            Text(value == "No data" ? title : value)
                .font(.footnote.weight(.medium))
                .foregroundStyle(.secondary)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(value)
                    .font(.body)
                    .foregroundStyle(.primary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 14))
            .overlay(
                RoundedRectangle(cornerRadius: 14)
                    .stroke(Color.black.opacity(0.05), lineWidth: 1)
            )
        }
    }

    @ViewBuilder
    private func markdownItem(_ item: ItemDef) -> some View {
        let authored = item.properties["value"]?.displayString
            ?? item.value?.displayString
        let resolved = resolvedItemDisplayValue(item)
        let markdown = authored?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            ?? (resolved == "—" ? nil : resolved)
            ?? ""
        if markdown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            RoundedRectangle(cornerRadius: 10)
                .fill(Color.secondary.opacity(0.08))
                .frame(maxWidth: .infinity, minHeight: 96, alignment: .leading)
        } else {
            MarkdownRenderer(markdown: markdown)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
                .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
        }
    }

    @ViewBuilder
    private func summaryCard(_ item: ItemDef) -> some View {
        let title = item.label ?? item.title ?? item.id ?? "Item"
        let value = normalizedItemDisplayValue(item)
        let showsSingleLineValue = shouldUseCompactSummaryStyle(title: title, value: value)
        if presentationDensity == .compact {
            Text("\(title): \(value)")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 11)
                .padding(.vertical, 7)
                .background(Capsule().fill(Color.accentColor.opacity(0.065)))
                .overlay(Capsule().stroke(Color.accentColor.opacity(0.16), lineWidth: 1))
                .contentShape(Capsule())
                .onTapGesture {
                    expandedSummaryValue = ExpandedMenuSummaryValue(label: title, value: value)
                }
                .accessibilityHint("Double tap to show the complete value")
        } else {
            VStack(alignment: .leading, spacing: 8) {
            if showsSingleLineValue && value != "No data" {
                Text(value)
                    .font(.headline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                if normalizedSummaryTitle(title) != normalizedSummaryTitle(value) {
                    Text(title)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            } else {
                Text(title)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                Text(value)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .minimumScaleFactor(0.85)
            }
        }
            .frame(maxWidth: .infinity, minHeight: showsSingleLineValue ? 56 : 80, alignment: .topLeading)
            .padding(.horizontal, 14)
            .padding(.vertical, showsSingleLineValue ? 12 : 14)
            .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 16))
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(Color.black.opacity(0.05), lineWidth: 1)
            )
            .contentShape(Rectangle())
            .onTapGesture {
                expandedSummaryValue = ExpandedMenuSummaryValue(label: title, value: value)
            }
            .accessibilityHint("Double tap to show the complete value")
        }
    }

    @ViewBuilder
    private func emptyStateCard(_ message: String) -> some View {
        Text(message)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 14))
            .overlay(
                RoundedRectangle(cornerRadius: 14)
                    .stroke(Color.black.opacity(0.05), lineWidth: 1)
            )
    }

    @ViewBuilder
    private func optionGroupItem(_ item: ItemDef) -> some View {
        let title = item.label ?? item.title ?? item.id ?? "Control"
        let options = visibleOptions(for: item)
        let selectedValue = resolvedItemDisplayValue(item)
            ?? item.value?.displayString
            ?? options.first(where: { $0.default == true })?.value
            ?? options.first?.value
            ?? ""

        VStack(alignment: .leading, spacing: 10) {
            if !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text(title)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
            }
            LazyVGrid(columns: optionColumns(for: item), alignment: .leading, spacing: 6) {
                ForEach(options, id: \.value) { option in
                    let optionValue = option.value ?? ""
                    let optionLabel = option.label ?? optionValue
                    let isSelected = optionValue == selectedValue
                    Button {
                        applyItemValue(.string(optionValue), for: item)
                    } label: {
                        Text(optionLabel)
                            .font(.footnote.weight(isSelected ? .semibold : .medium))
                            .foregroundStyle(isSelected ? Color(red: 0.12, green: 0.25, blue: 0.54) : Color(red: 0.38, green: 0.44, blue: 0.54))
                            .frame(maxWidth: .infinity)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(
                                Capsule()
                                    .fill(isSelected ? Color(red: 0.89, green: 0.91, blue: 0.94) : Color.clear)
                            )
                            .overlay(
                                Capsule()
                                    .stroke(isSelected ? Color(red: 0.80, green: 0.84, blue: 0.88) : Color.clear, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 16))
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(Color.black.opacity(0.05), lineWidth: 1)
        )
    }

    @ViewBuilder
    private func selectMenuItem(_ item: ItemDef) -> some View {
        let title = item.label ?? item.title ?? item.id ?? "Select"
        let options = visibleOptions(for: item)
        let selectedValue = resolvedItemDisplayValue(item)
            ?? item.value?.displayString
            ?? options.first(where: { $0.default == true })?.value
            ?? options.first?.value
            ?? ""

        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Picker(title, selection: Binding(
                get: { selectedValue },
                set: { applyItemValue(.string($0), for: item) }
            )) {
                ForEach(options, id: \.value) { option in
                    Text(option.label ?? option.value ?? "").tag(option.value ?? "")
                }
            }
            .pickerStyle(.menu)
            .labelsHidden()
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 14))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(Color.black.opacity(0.05), lineWidth: 1)
        )
    }

    @ViewBuilder
    private func editableTextItem(_ item: ItemDef) -> some View {
        let title = item.label ?? item.id ?? "Field"
        let value = editableItemText(item)
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            TextField(item.properties["placeholder"]?.displayString ?? title, text: Binding(
                get: { value },
                set: { applyItemValue(.string($0), for: item) }
            ))
            .forgeEditableKeyboardType(isNumber: (item.type ?? "").lowercased() == "number")
            .padding(.horizontal, 11)
            .frame(height: 38)
            .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.black.opacity(0.10), lineWidth: 1))
        }
    }

    @ViewBuilder
    private func editableTextAreaItem(_ item: ItemDef) -> some View {
        let title = item.label ?? item.id ?? "Details"
        let value = editableItemText(item)
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            TextEditor(text: Binding(
                get: { value },
                set: { applyItemValue(.string($0), for: item) }
            ))
            .frame(minHeight: 76, maxHeight: 120)
            .padding(8)
            .scrollContentBackground(.hidden)
            .background(Color.forgeSystemBackground, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.black.opacity(0.10), lineWidth: 1))
        }
    }

    @ViewBuilder
    private func editableToggleItem(_ item: ItemDef) -> some View {
        let title = item.label ?? item.id ?? "Enabled"
        let selected = resolvedItemValue(item)?.boolValue ?? false
        Toggle(title, isOn: Binding(
            get: { selected },
            set: { applyItemValue(.bool($0), for: item) }
        ))
        .font(.subheadline.weight(.semibold))
        .padding(.vertical, 5)
    }

    @ViewBuilder
    private func multiSelectOptionItem(_ item: ItemDef) -> some View {
        let title = item.label ?? item.id ?? "Options"
        let selected = Set((resolvedItemValue(item)?.arrayValue ?? []).compactMap(\.stringValue))
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 38), spacing: 6)], alignment: .leading, spacing: 6) {
                ForEach(visibleOptions(for: item), id: \.value) { option in
                    let value = option.value ?? ""
                    let isSelected = selected.contains(value)
                    Button {
                        var next = selected
                        if isSelected { next.remove(value) } else { next.insert(value) }
                        applyItemValue(.array(next.sorted().map(JSONValue.string)), for: item)
                    } label: {
                        Text(option.label ?? value)
                            .font(.footnote.weight(isSelected ? .bold : .medium))
                            .foregroundStyle(isSelected ? Color(red: 0.12, green: 0.25, blue: 0.54) : Color(red: 0.38, green: 0.44, blue: 0.54))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(isSelected ? Color(red: 0.89, green: 0.91, blue: 0.94) : Color.clear, in: Capsule())
                            .overlay(Capsule().stroke(isSelected ? Color(red: 0.80, green: 0.84, blue: 0.88) : Color.clear, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    @ViewBuilder
    private func lookupInputItem(_ item: ItemDef) -> some View {
        let title = item.label ?? item.id ?? "Lookup"
        let required = item.required == true || item.properties["required"] == .bool(true)
        let value = editableItemText(item)
        VStack(alignment: .leading, spacing: 4) {
            Text(title + (required ? " *" : "")).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            HStack(spacing: 6) {
                if Self.selectionOnlyLookupCallback(item) != nil {
                    Text(value.isEmpty ? (item.properties["placeholder"]?.displayString ?? "Select \(title.lowercased())") : value)
                        .foregroundStyle(value.isEmpty ? Color.secondary : Color.primary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityLabel(title)
                        .accessibilityValue(value)
                } else {
                    TextField(item.properties["placeholder"]?.displayString ?? "Select \(title.lowercased())", text: Binding(
                        get: { value },
                        set: { applyItemValue(.string($0), for: item) }
                    ))
                    .modifier(ForgeThemeInputModifier(required: required, lookup: true))
                    .accessibilityLabel(title + (required ? ", required" : ""))
                }
                Button { openItemLookup(item) } label: {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 16, weight: .semibold))
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.bordered)
                .accessibilityLabel("Choose \(title)")
            }
        }
    }

    @ViewBuilder
    private func linkItem(_ item: ItemDef) -> some View {
        let title = resolvedLinkDisplayText(item)
        let isInline = (item.appearance ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "inline"
        if let url = resolvedExternalLinkURL(item) {
            Link(destination: url) {
                Text(title)
                    .font(isInline ? .footnote.weight(.semibold) : .body.weight(.semibold))
                    .foregroundStyle(isInline ? Color.accentColor : .primary)
                    .padding(.horizontal, isInline ? 10 : 14)
                    .padding(.vertical, isInline ? 6 : 10)
                    .frame(maxWidth: isInline ? nil : .infinity, alignment: .leading)
                    .background(
                        isInline
                            ? Color.accentColor.opacity(0.10)
                            : Color.forgeSystemBackground,
                        in: RoundedRectangle(cornerRadius: isInline ? 999 : 14)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: isInline ? 999 : 14)
                            .stroke(Color.accentColor.opacity(isInline ? 0.18 : 0.05), lineWidth: 1)
                    )
            }
            .buttonStyle(.plain)
        } else {
            Button(title) {
                Task {
                    await openLinkedWindow(item)
                }
            }
            .buttonStyle(.plain)
            .font(isInline ? .footnote.weight(.semibold) : .body.weight(.semibold))
            .foregroundStyle(isInline ? Color.accentColor : .primary)
            .padding(.horizontal, isInline ? 10 : 14)
            .padding(.vertical, isInline ? 6 : 10)
            .frame(maxWidth: isInline ? nil : .infinity, alignment: .leading)
            .background(
                isInline
                    ? Color.accentColor.opacity(0.10)
                    : Color.forgeSystemBackground,
                in: RoundedRectangle(cornerRadius: isInline ? 999 : 14)
            )
            .overlay(
                RoundedRectangle(cornerRadius: isInline ? 999 : 14)
                    .stroke(Color.accentColor.opacity(isInline ? 0.18 : 0.05), lineWidth: 1)
            )
        }
    }

    @ViewBuilder
    private func buttonItem(_ item: ItemDef) -> some View {
        let title = item.properties["text"]?.displayString ?? item.label ?? item.title ?? item.id ?? "Action"
        Button(title) {
            guard let runtime, let window, let execution = item.on.first, isEnabled,
                  isVisible(item), !conditionDisables(item), !NativeWidgetContract.presentationDisabled(item) else { return }
            let context = ExecutionContext(windowID: window.windowID,
                dataSourceRef: resolveItemDataSourceRef(item) ?? container.dataSourceRef ?? "")
            let canWrite = scenePhase == .active && item.on.contains { $0.event == "onClick" }
            let presentation = dialogPresentation
            Task {
                if canWrite {
                    _ = await runtime.activateUserButton(item, context: context, dialog: presentation, writeText: { writeUserActionText($0) })
                } else if await controlStillAllows(item, runtime: runtime, window: window, source: context.dataSourceRef) {
                    _ = await runtime.execute(execution, context: context)
                }
            }
        }
        .buttonStyle(.borderedProminent)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func observeWindowForm() async {
        guard let runtime, let window else {
            return
        }
        let initialWindowForm = await runtime.windowFormJSONValue(windowID: window.windowID)
        await MainActor.run {
            windowFormValues = initialWindowForm
        }
        var previous = initialWindowForm
        let stream = await runtime.windowFormUpdates(windowID: window.windowID)
        for await next in stream {
            guard !Task.isCancelled else { return }
            guard next != previous else { continue }
            await MainActor.run { windowFormValues = next }
            await refreshWindowFormDrivenDataSources(windowFormValues: next, previous: previous)
            previous = next
        }
    }

    @MainActor
    private func evaluateEventVisibility() async {
        guard let runtime, let window else { return }
        var next: [String: Bool] = [:]
        for item in items {
            let key = item.id ?? item.label ?? ""
            let executions = item.on.filter { $0.event == "onVisible" }
            guard !executions.isEmpty else {
                next[key] = true
                continue
            }
            let dataSourceRef = resolveItemDataSourceRef(item) ?? container.dataSourceRef ?? ""
            var visible = true
            for execution in executions {
                let result = await runtime.execute(
                    execution,
                    context: ExecutionContext(windowID: window.windowID, dataSourceRef: dataSourceRef)
                )
                if result?.boolValue == false { visible = false }
            }
            next[key] = visible
        }
        eventVisibilityByItemID = next
    }

    private func openLinkedWindow(_ item: ItemDef) async {
        guard let runtime, let window else {
            return
        }
        guard let link = item.link else {
            return
        }
        let windowKey = (link.windowKey ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !windowKey.isEmpty else {
            if let url = resolvedExternalLinkURL(item) {
                openURL(url)
            }
            return
        }

        let context = LinkResolutionContext(
            row: [:],
            value: resolvedItemValue(item),
            form: {
                guard let ref = resolveItemDataSourceRef(item) else { return [:] }
                return formValuesByDataSource[ref] ?? [:]
            }(),
            metrics: {
                guard let ref = resolveItemDataSourceRef(item) else { return [:] }
                return metricsValuesByDataSource[ref] ?? [:]
            }(),
            windowForm: windowFormValues
        )
        let state = await openResolvedWindowLink(
            runtime: runtime,
            window: window,
            link: WindowLinkTarget(
                windowKey: windowKey,
                title: resolveLinkWindowTitleFromContext(
                    link: link,
                    context: context,
                    fallbackTitle: resolvedLinkDisplayText(item)
                ),
                parameters: resolveLinkParametersFromContext(link: link, context: context),
                inTab: link.inTab != false,
                modal: link.modal == true,
                newInstance: link.newInstance == true
            )
        )
        await MainActor.run {
            NotificationCenter.default.post(
                name: hostedWorkspaceDidOpenNotification,
                object: nil,
                userInfo: ["state": state]
            )
        }
    }

    private func loadValues() async {
        guard let runtime, let window else {
            await MainActor.run {
                windowFormValues = [:]
                formValuesByDataSource = [:]
                metricsValuesByDataSource = [:]
                collectionValuesByDataSource = [:]
            }
            return
        }

        let currentWindowForm = await runtime.windowFormJSONValue(windowID: window.windowID)
        await MainActor.run {
            windowFormValues = currentWindowForm
        }

        var nextForms: [String: [String: JSONValue]] = [:]
        var nextMetrics: [String: [String: JSONValue]] = [:]
        var nextCollections: [String: [[String: JSONValue]]] = [:]
        // Own the initial read here, including rebinding a populated source
        // when a dynamic reference changes or a view is remounted.
        let metadata = container.fetchData == false ? nil : await runtime.windowMetadata(id: window.windowID)
        for ref in relevantDataSourceRefs {
            var form = await runtime.formJSONValue(windowID: window.windowID, dataSourceRef: ref)
            var metrics = await runtime.dataSourceMetrics(windowID: window.windowID, dataSourceRef: ref)
            var collection = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: ref)
            let formBound = metadata?.dataSources[ref]?.parameters.contains { $0.input == "windowForm" } == true
            if container.fetchData != false && (formBound || (form.isEmpty && metrics.isEmpty)) {
                await runtime.automaticallyRefreshDataSourceCollection(windowID: window.windowID, dataSourceRef: ref)
                form = await runtime.formJSONValue(windowID: window.windowID, dataSourceRef: ref)
                metrics = await runtime.dataSourceMetrics(windowID: window.windowID, dataSourceRef: ref)
                collection = await runtime.dataSourceCollection(windowID: window.windowID, dataSourceRef: ref)
            }
            nextForms[ref] = form
            nextMetrics[ref] = metrics
            nextCollections[ref] = collection
        }

        let formsSnapshot = nextForms
        let metricsSnapshot = nextMetrics
        let collectionsSnapshot = nextCollections
        await MainActor.run {
            formValuesByDataSource = formsSnapshot
            metricsValuesByDataSource = metricsSnapshot
            collectionValuesByDataSource = collectionsSnapshot
        }
    }

    private func observeDataSources() async {
        guard let runtime, let window else { return }
        let directRefs = Set(relevantDataSourceRefs)
        let inputRefs = Set(items.filter(menuItemObservesInput).compactMap(resolveItemDataSourceRef(_:)))
        await withTaskGroup(of: Void.self) { group in
            for ref in directRefs {
                group.addTask {
                    let stream = await runtime.dataSourceCollectionUpdates(windowID: window.windowID, dataSourceRef: ref)
                    for await next in stream {
                        await MainActor.run { collectionValuesByDataSource[ref] = next }
                    }
                }
                if inputRefs.contains(ref) {
                    group.addTask {
                        let stream = await runtime.dataSourceInputUpdates(windowID: window.windowID, dataSourceRef: ref)
                        for await next in stream { await MainActor.run { inputValuesByDataSource[ref] = next } }
                    }
                }
                group.addTask {
                    let stream = await runtime.dataSourceFormUpdates(windowID: window.windowID, dataSourceRef: ref)
                    for await next in stream {
                        await MainActor.run {
                            formValuesByDataSource[ref] = next
                        }
                        await refreshDependentDataSources(sourceRef: ref, sourceKind: "form")
                    }
                }
                group.addTask {
                    let stream = await runtime.dataSourceMetricsUpdates(windowID: window.windowID, dataSourceRef: ref)
                    for await next in stream {
                        await MainActor.run {
                            metricsValuesByDataSource[ref] = next
                        }
                        await refreshDependentDataSources(sourceRef: ref, sourceKind: "metrics")
                    }
                }
            }
            await group.waitForAll()
        }
    }

    private func refreshWindowFormDrivenDataSources(windowFormValues: [String: JSONValue], previous: [String: JSONValue]) async {
        guard let runtime, let window else {
            return
        }
        guard container.fetchData != false else {
            return
        }
        guard let metadata = await runtime.windowMetadata(id: window.windowID) else {
            return
        }
        let previousRefs = Set(relevantDataSourceRefs(for: previous))
        for ref in relevantDataSourceRefs(for: windowFormValues) {
            // A newly selected source is loaded by the view's data task.
            guard previousRefs.contains(ref), let source = metadata.dataSources[ref],
                  menuListWindowInputsChanged(source.parameters, ref: ref, previous: previous, next: windowFormValues) else { continue }
            Task(priority: .userInitiated) {
                await runtime.automaticallyRefreshDataSourceCollection(windowID: window.windowID, dataSourceRef: ref)
            }
        }
    }

    private func refreshDependentDataSources(sourceRef: String, sourceKind: String) async {
        guard let runtime, let window else {
            return
        }
        guard container.fetchData != false else {
            return
        }
        guard let metadata = await runtime.windowMetadata(id: window.windowID) else {
            return
        }
        let refs = relevantDataSourceRefs(for: windowFormValues)
        for ref in refs where ref != sourceRef {
            guard dataSourceDependsOnUpstream(metadata.dataSources[ref], sourceRef: sourceRef, sourceKind: sourceKind) else {
                continue
            }
            Task(priority: .userInitiated) {
                await runtime.automaticallyRefreshDataSourceCollection(windowID: window.windowID, dataSourceRef: ref)
            }
        }
    }

    private func relevantDataSourceRefs(for windowFormValues: [String: JSONValue]) -> [String] {
        mergedMenuListDataSourceRefs(
            containerDataSourceRef: container.dataSourceRef,
            itemDataSourceRefs: items.map { resolveItemDataSourceRef($0, windowFormValues: windowFormValues) }
        )
    }

    private func resolveItemDataSourceRef(_ item: ItemDef) -> String? {
        resolveItemDataSourceRef(item, windowFormValues: windowFormValues)
    }

    private func resolveItemDataSourceRef(
        _ item: ItemDef,
        windowFormValues: [String: JSONValue]
    ) -> String? {
        let directRef = item.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        if let directRef {
            return directRef
        }
        guard !item.dataSourceRefs.isEmpty else {
            return container.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        }
        let source = item.dataSourceRefSource?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? "windowform"
        let selector = item.dataSourceRefSelector?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !selector.isEmpty else {
            return item.dataSourceRefs.values.first?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
                ?? container.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        }
        let key: String?
        switch source {
        case "windowform":
            key = selectorStringValue(from: SelectorUtil.resolve(windowFormValues, selector: selector))
        case "form":
            if let containerRef = container.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty {
                key = selectorStringValue(from: SelectorUtil.resolve(formValuesByDataSource[containerRef], selector: selector))
            } else {
                key = nil
            }
        case "metrics":
            if let containerRef = container.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty {
                key = selectorStringValue(from: SelectorUtil.resolve(metricsValuesByDataSource[containerRef], selector: selector))
            } else {
                key = nil
            }
        default:
            key = nil
        }
        if let key = key?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
           let mapped = item.dataSourceRefs[key]?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty {
            return mapped
        }
        return item.dataSourceRefs.values.first?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            ?? container.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
    }

    private func resolvedItemValue(_ item: ItemDef) -> JSONValue? {
        let key = item.valueKey ?? ""
        guard !key.isEmpty else {
            return item.value
        }
        switch item.scope?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "input":
            guard let ref = resolveItemDataSourceRef(item), let input = inputValuesByDataSource[ref],
                  let binding = MenuInputBinding(item) else { return nil }
            return binding.value(in: input)
        case "metrics":
            guard let ref = resolveItemDataSourceRef(item) else { return nil }
            if let resolved = jsonValue(from: SelectorUtil.resolve(metricsValuesByDataSource[ref], selector: key)),
               resolved != .null {
                return resolved
            }
            let firstRow = collectionValuesByDataSource[ref]?.first ?? [:]
            return jsonValue(from: SelectorUtil.resolve(firstRow, selector: key))
        case "windowform":
            return jsonValue(from: SelectorUtil.resolve(windowFormValues, selector: key))
        default:
            guard let ref = resolveItemDataSourceRef(item) else { return nil }
            return jsonValue(from: SelectorUtil.resolve(formValuesByDataSource[ref], selector: key))
        }
    }

    private func resolvedItemDisplayValue(_ item: ItemDef) -> String? {
        menuListFormattedValue(projectedLabelValues[labelProjectionKey(item)] ?? resolvedItemValue(item), format: item.format)
    }

    private func labelProjectionKey(_ item: ItemDef) -> String {
        "\(resolveItemDataSourceRef(item) ?? ""):\(item.id ?? item.valueKey ?? item.label ?? "")"
    }

    private func projectLabelValues() async {
        guard let runtime, let window,
              let metadata = await runtime.windowMetadata(id: window.windowID),
              let code = metadata.actions?.code else { return }
        var results: [String: JSONValue] = [:]
        for item in container.items where item.type?.lowercased() == "label" {
            guard !Task.isCancelled else { return }
            var value = resolvedItemValue(item)
            for hook in item.on where hook.event?.lowercased() == "onvalue" {
                var function = hook.action
                if let namespace = metadata.actionNamespace(for: function) {
                    function.removeFirst(namespace.count + 1)
                }
                do {
                    if let result = try ActionHookRuntime.invoke(code: code, functionName: function, props: .object(["value": value ?? .null])) {
                        value = result
                    }
                } catch {
                    print("Forge label value hook failed [\(item.id ?? "label")]: \(error.localizedDescription)")
                }
            }
            if item.on.contains(where: { $0.event?.lowercased() == "onvalue" }) {
                results[labelProjectionKey(item)] = value
            }
        }
        guard !Task.isCancelled else { return }
        projectedLabelValues = results
    }

    private func resolvedLinkDisplayText(_ item: ItemDef) -> String {
        let resolved = resolvedItemDisplayValue(item)
        let linkText = item.link?.text?.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallback = item.label ?? item.title ?? item.id
        let windowFallback = item.link?.windowTitle ?? item.link?.windowKey
        return menuLinkDisplayText(
            resolved: resolved,
            linkText: linkText,
            fallback: fallback,
            windowFallback: windowFallback
        )
    }

    private func normalizedItemDisplayValue(_ item: ItemDef) -> String {
        if item.valueMap != nil || item.properties["emptyText"] != nil {
            let value = projectedLabelValues[labelProjectionKey(item)] ?? resolvedItemValue(item) ?? (item.dataField == nil ? item.value : nil)
            return menuLabelPresentation(item, value: value)
        }
        let raw = resolvedItemDisplayValue(item) ?? item.value?.displayString
        return isPlaceholderSummaryValue(raw) ? "No data" : (raw ?? "No data")
    }

    private func resolveLinkParameters(_ item: ItemDef, link: LinkDef) -> [String: JSONValue] {
        var resolved: [String: JSONValue] = [:]
        for (key, spec) in link.parameters {
            guard let value = resolveLinkParameterValue(spec, item: item) else {
                continue
            }
            resolved[key] = value
        }
        return resolved
    }

    private func resolveLinkParameterValue(_ spec: JSONValue, item: ItemDef) -> JSONValue? {
        guard let object = spec.objectValue else {
            return spec
        }
        let source = (object["source"]?.stringValue ?? "value")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        let selector = (object["selector"]?.stringValue
            ?? object["field"]?.stringValue
            ?? object["location"]?.stringValue
            ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let wrap = (object["wrap"]?.stringValue ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()

        let candidate: JSONValue?
        switch source {
        case "metrics":
            if let ref = resolveItemDataSourceRef(item) {
                if selector.isEmpty {
                    if let firstRow = collectionValuesByDataSource[ref]?.first, !firstRow.isEmpty {
                        candidate = .object(firstRow)
                    } else {
                        candidate = .object(metricsValuesByDataSource[ref] ?? [:])
                    }
                } else if let resolved = jsonValue(from: SelectorUtil.resolve(metricsValuesByDataSource[ref], selector: selector)),
                          resolved != .null {
                    candidate = resolved
                } else {
                    let firstRow = collectionValuesByDataSource[ref]?.first ?? [:]
                    candidate = jsonValue(from: SelectorUtil.resolve(firstRow, selector: selector))
                }
            } else {
                candidate = nil
            }
        case "form":
            if let ref = resolveItemDataSourceRef(item) {
                candidate = selector.isEmpty
                    ? .object(formValuesByDataSource[ref] ?? [:])
                    : jsonValue(from: SelectorUtil.resolve(formValuesByDataSource[ref], selector: selector))
            } else {
                candidate = nil
            }
        case "windowform":
            candidate = selector.isEmpty
                ? .object(windowFormValues)
                : jsonValue(from: SelectorUtil.resolve(windowFormValues, selector: selector))
        case "value":
            if selector.isEmpty {
                candidate = resolvedItemValue(item)
            } else if let base = resolvedItemValue(item)?.objectValue {
                candidate = jsonValue(from: SelectorUtil.resolve(base, selector: selector))
            } else {
                candidate = nil
            }
        default:
            candidate = selector.isEmpty ? resolvedItemValue(item) : nil
        }

        guard let candidate else {
            return nil
        }
        if wrap == "array" {
            return .array([candidate])
        }
        return candidate
    }

    private func resolveLinkWindowTitle(_ item: ItemDef, link: LinkDef) -> String {
        let source = (link.windowTitleSource ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        if source == "value" || !source.isEmpty {
            let value = resolvedItemDisplayValue(item)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !value.isEmpty {
                return value
            }
        }
        let explicit = (link.windowTitle ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !explicit.isEmpty {
            return explicit
        }
        return resolvedLinkDisplayText(item)
    }

    private func resolvedExternalLinkURL(_ item: ItemDef) -> URL? {
        let href = item.link?.href?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !href.isEmpty else {
            return nil
        }
        return URL(string: href)
    }

    private func isVisible(_ item: ItemDef) -> Bool {
        evaluateCondition(item.visibleWhen, for: item)
    }

    private func visibleOptions(for item: ItemDef) -> [OptionDef] {
        NativeWidgetContract.visibleOptions(item.options) { evaluateCondition($0, for: item) }
    }

    private func conditionDisables(_ item: ItemDef) -> Bool {
        guard let conditions = NativeWidgetContract.disabledConditions(item) else { return true }
        if predicateScope == nil, conditions.contains(where: { $0.needsWorkflowScope }) { return true }
        return conditions.contains { evaluateCondition($0, for: item) }
    }

    private func evaluateCondition(_ condition: DashboardConditionDef?, for item: ItemDef) -> Bool {
        guard let condition else { return true }
        let ref = resolveItemDataSourceRef(item) ?? ""
        if runtime != nil, window != nil, condition.needsWorkflowScope {
            return predicateScope?.allows(condition, source: ref) ?? false
        }
        let metrics = metricsValuesByDataSource[ref] ?? [:]
        let rows = collectionValuesByDataSource[ref] ?? []
        let effectiveMetrics = (rows.first ?? [:]).merging(metrics) { _, metric in metric }
        return evaluateMenuListCondition(
            condition,
            metrics: effectiveMetrics.mapValues { $0.menuListAnyValue as Any },
            form: (formValuesByDataSource[ref] ?? [:]).mapValues { $0.menuListAnyValue as Any },
            windowForm: windowFormValues.mapValues { $0.menuListAnyValue as Any },
            rows: rows,
            input: inputValuesByDataSource[ref].map { ParameterResolver.inputObject($0).mapValues { $0.menuListAnyValue as Any } } ?? [:],
            authorization: authorizationValues.mapValues { $0.menuListAnyValue as Any },
            collections: collectionValuesByDataSource
        )
    }

    private func orderedUnique(_ refs: [String]) -> [String] {
        var seen = Set<String>()
        var ordered: [String] = []
        for ref in refs where seen.insert(ref).inserted {
            ordered.append(ref)
        }
        return ordered
    }

    private var shouldUseSummaryGrid: Bool {
        visibleItems.count >= 2 && visibleItems.allSatisfy { item in
            return NativeWidgetContract.kind(item) == "label" && item.options.isEmpty
        }
    }

    private var shouldUseInlineRow: Bool {
        !visibleItems.isEmpty && visibleItems.allSatisfy { item in
            String(item.appearance ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "inline"
        }
    }

    private func isPlaceholderSummaryValue(_ value: String?) -> Bool {
        let normalized = value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        return normalized.isEmpty || ["-", "—", "/", "n/a", "na", "null"].contains(normalized)
    }

    private var summaryColumns: [GridItem] {
        let minimumWidth = presentationDensity == .compact
            ? 142
            : menuListSummaryMinimumWidth(isRegular: horizontalSizeClass == .regular)
        return [GridItem(.adaptive(minimum: minimumWidth), spacing: presentationDensity == .compact ? 8 : 12, alignment: .top)]
    }

    private func optionColumns(for item: ItemDef) -> [GridItem] {
        let type = (item.type ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if type == "buttongroup" || type == "button_group" || type == "button-group" {
            return [GridItem(.adaptive(minimum: horizontalSizeClass == .regular ? 78 : 96), spacing: 6, alignment: .top)]
        }
        return [GridItem(.adaptive(minimum: horizontalSizeClass == .regular ? 86 : 104), spacing: 6, alignment: .top)]
    }

    private func shouldRenderOptionGroup(_ item: ItemDef) -> Bool {
        guard !item.options.isEmpty else {
            return false
        }
        let type = (item.type ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return type == "buttongroup" || type == "button_group" || type == "button-group" || type == "radio"
    }

    private func applyOptionSelection(_ value: String, for item: ItemDef) {
        applyItemValue(.string(value), for: item)
    }

    private func controlStillAllows(_ item: ItemDef, runtime: ForgeRuntime, window: WindowContext,
                                    source: String, value: JSONValue? = nil) async -> Bool {
        guard let disabled = NativeWidgetContract.disabledConditions(item) else { return false }
        let option = value.flatMap { value in item.options.first { NativeWidgetContract.equivalent($0.rawValue, value) } }
        let required = [item.visibleWhen, option?.visibleWhen].compactMap { $0 }.filter(\.needsWorkflowScope)
        let blocked = ([option?.hiddenWhen, option?.disabledWhen].compactMap { $0 } + disabled).filter(\.needsWorkflowScope)
        guard !required.isEmpty || !blocked.isEmpty else { return true }
        let refs = Set(workflowPredicateSources(required + blocked, source: source).keys)
        guard !Task.isCancelled, let current = await runtime.workflowPredicateScope(windowID: window.windowID,
            source: source, referencedDataSources: refs) else { return false }
        return required.allSatisfy { current.allows($0) } && !blocked.contains { current.allows($0) }
    }

    private func applyItemValue(_ value: JSONValue, for item: ItemDef) {
        guard let runtime, let window else {
            return
        }
        let key = item.valueKey ?? ""
        guard !key.isEmpty else {
            return
        }
        let scope = (item.scope ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let dataSourceRef = resolveItemDataSourceRef(item) ?? container.dataSourceRef ?? ""
        let editID = blurEditID(item, source: dataSourceRef)
        let previous = editID.flatMap { pendingBlurEdits[$0] }
        let edit = Task {
            await previous?.value
            guard await controlStillAllows(item, runtime: runtime, window: window, source: dataSourceRef, value: value) else { return }
            if scope == "windowform" {
                await runtime.setWindowFormValue(windowID: window.windowID, values: [key: value])
            } else if let binding = MenuInputBinding(item) {
                guard !dataSourceRef.isEmpty, await binding.set(value, runtime: runtime, windowID: window.windowID, dataSourceRef: dataSourceRef) else { return }
            } else if !dataSourceRef.isEmpty {
                let current = await runtime.formJSONValue(windowID: window.windowID, dataSourceRef: dataSourceRef)
                guard let updated = SelectorUtil.setting(value, in: .object(current), selector: key)?.objectValue else {
                    print("Forge form update rejected invalid path: \(key)")
                    return
                }
                await runtime.setDataSourceForm(windowID: window.windowID, dataSourceRef: dataSourceRef, values: updated)
            }
            await notifyItemChange(value, item: item, source: dataSourceRef, runtime: runtime, window: window)
        }
        if let editID { pendingBlurEdits[editID] = edit }
    }

    private func blurEditID(_ item: ItemDef, source: String) -> String? {
        guard item.on.contains(where: { $0.event == "onBlur" }) else { return nil }
        return source + ":" + (item.id ?? item.valueKey ?? "")
    }

    private func notifyItemBlur(_ item: ItemDef) {
        guard let runtime, let window else { return }
        let source = resolveItemDataSourceRef(item) ?? container.dataSourceRef ?? ""
        guard let id = blurEditID(item, source: source) else { return }
        let pending = pendingBlurEdits.removeValue(forKey: id)
        Task {
            await pending?.value
            await runtime.executeControlBlur(item, context: ExecutionContext(windowID: window.windowID, dataSourceRef: source))
        }
    }

    func formFileChoice(for item: ItemDef) -> (begin: () -> UUID, apply: (URL?, UUID) async throws -> Void)? {
        guard NativeWidgetContract.kind(item) == "file", let runtime, let window,
              let source = resolveItemDataSourceRef(item), let field = item.valueKey, !field.isEmpty,
              !["windowform", "input"].contains((item.scope ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()) else { return nil }
        let dialog = dialogPresentation
        return ({ runtime.beginFormFile(windowID: window.windowID, source: source, field: field, presentation: dialog?.presentation) }, { url, revision in
            if let value = try await runtime.editFormFile(windowID: window.windowID, source: source, field: field, revision: revision, dialog: dialog, read: {
                try await NativeWidgetView.readFile(url)
            }) {
                await notifyItemChange(value, item: item, source: source, runtime: runtime, window: window)
            }
        })
    }

    private func notifyItemChange(_ value: JSONValue, item: ItemDef, source dataSourceRef: String, runtime: ForgeRuntime, window: WindowContext) async {
        let key = item.valueKey ?? ""
        let scope = (item.scope ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        await runtime.emitInteraction(
            kind: "feed.form_changed",
            windowID: window.windowID,
            dataSourceRef: dataSourceRef.isEmpty ? nil : dataSourceRef,
            detail: [
                "field": .string(key),
                "scope": .string(scope.isEmpty ? "form" : scope),
                "controlType": .string(item.type ?? "text"),
                "value": value
            ]
        )
        let changeEvents = Set(["onChange", "onInput", "onValueChange", "onSelection", "onItemSelect"])
        for execution in item.on where changeEvents.contains(execution.event ?? "") {
            _ = await runtime.execute(
                execution,
                context: ExecutionContext(windowID: window.windowID, dataSourceRef: dataSourceRef),
                args: ["value": value]
            )
        }
    }

    private func editableItemText(_ item: ItemDef) -> String {
        guard let value = resolvedItemValue(item), value != .null else { return "" }
        let display = value.displayString.trimmingCharacters(in: .whitespacesAndNewlines)
        return display == "—" ? "" : display
    }

    nonisolated static func selectionOnlyLookupCallback(_ item: ItemDef) -> ExecutionDef? {
        guard item.scope?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "noop" else { return nil }
        if item.lookup?.objectValue?["multiple"] == .bool(true) {
            guard item.type?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "lookup",
                  item.lookup?.objectValue?["pickerResource"]?.objectValue == nil,
                  item.lookup?.objectValue?["dialogId"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false else { return nil }
        }
        return item.on.first { $0.event?.lowercased() == "onlookup" }
    }

    private func openItemLookup(_ item: ItemDef) {
        guard let runtime,
              let window,
              let lookup = item.lookup,
              let dialogID = lookup.objectValue?["dialogId"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
              !dialogID.isEmpty else { return }
        let dataSourceRef = resolveItemDataSourceRef(item) ?? container.dataSourceRef ?? ""
        let multiple = lookup.objectValue?["multiple"]?.boolValue ?? false
        if let callback = Self.selectionOnlyLookupCallback(item) {
            let parent = dialogPresentation
            Task {
                await runtime.openSelectionOnlyLookup(windowID: window.windowID, source: dataSourceRef, dialogID: dialogID,
                    parameters: menuLookupParameters(lookup), valueField: item.valueKey, parent: parent, callback: callback, multiple: multiple, item: item)
            }
            return
        }
        let execution = ExecutionDef(
            action: "window.openDialog",
            args: [dialogID],
            parameters: menuLookupParameters(lookup)
        )
        Task {
            _ = await runtime.execute(
                execution,
                context: ExecutionContext(windowID: window.windowID, dataSourceRef: dataSourceRef),
                args: [
                    "windowId": .string(window.windowID),
                    "selectionMode": .string(multiple ? "multi" : "single"),
                    "multiple": .bool(multiple)
                ]
            )
        }
    }

    private func shouldUseCompactSummaryStyle(title: String, value: String) -> Bool {
        let normalizedTitle = normalizedSummaryTitle(title)
        let normalizedValue = normalizedSummaryTitle(value)
        if normalizedValue == "—" {
            return normalizedTitle.count <= 16
        }
        return normalizedTitle.count <= 18 && normalizedValue.count <= 16
    }

    private func normalizedSummaryTitle(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
}

private extension View {
    @ViewBuilder
    func forgeEditableKeyboardType(isNumber: Bool) -> some View {
        #if canImport(UIKit)
        self.keyboardType(isNumber ? .decimalPad : .default)
        #else
        self
        #endif
    }
}

private struct ExpandedMenuSummaryValue: Identifiable {
    let id = UUID()
    let label: String
    let value: String
}

internal func mergedMenuListDataSourceRefs(
    containerDataSourceRef: String?,
    itemDataSourceRefs: [String?]
) -> [String] {
    var seen = Set<String>()
    var result: [String] = []
    for candidate in [containerDataSourceRef] + itemDataSourceRefs {
        let normalized = candidate?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !normalized.isEmpty, seen.insert(normalized).inserted {
            result.append(normalized)
        }
    }
    return result
}

private func menuListConditionCollectionRef(_ condition: DashboardConditionDef) -> String? {
    guard condition.source?.lowercased() == "collection" else { return nil }
    return condition.dataSourceRef?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
}

private extension DashboardConditionDef {
    var needsWorkflowScope: Bool {
        if dataSourceRef != nil || ["control", "formstatus", "selection", "selectionvalues"].contains(source?.lowercased() ?? "") { return true }
        return all.contains(where: \.needsWorkflowScope) || any.contains(where: \.needsWorkflowScope)
            || not?.needsWorkflowScope == true
    }
}

func menuListPredicateSources(_ items: [ItemDef], source: (ItemDef) -> String) -> [String: Set<String>] {
    var sources: [String: Set<String>] = [:]
    for item in items {
        var conditions = [item.visibleWhen]
        conditions.append(contentsOf: NativeWidgetContract.disabledConditions(item) ?? [])
        for option in item.options {
            conditions.append(contentsOf: [option.visibleWhen, option.hiddenWhen, option.disabledWhen])
        }
        let scoped = conditions.filter { $0?.needsWorkflowScope == true }
        guard !scoped.isEmpty else { continue }
        sources.merge(workflowPredicateSources(scoped, source: source(item))) { $0.union($1) }
    }
    return sources
}

func evaluateMenuListCondition(
    _ condition: DashboardConditionDef?,
    metrics: [String: Any] = [:],
    form: [String: Any] = [:],
    windowForm: [String: Any] = [:],
    rows: [[String: JSONValue]] = [],
    input: [String: Any] = [:],
    authorization: [String: Any] = [:],
    collections: [String: [[String: JSONValue]]] = [:]
) -> Bool {
    var resolvedCollections: [String?: [[String: Any]]] = [:]
    return DashboardRuntime.evaluateDashboardCondition(condition, valueForCondition: { leaf in
        var collection: [[String: Any]] = []
        if leaf.source?.lowercased() == "collection" {
            let ref = menuListConditionCollectionRef(leaf)
            if let resolved = resolvedCollections[ref] {
                collection = resolved
            } else {
                let sourceRows = ref.map { collections[$0] ?? [] } ?? rows
                collection = sourceRows.map { $0.mapValues { $0.menuListAnyValue as Any } }
                resolvedCollections[ref] = collection
            }
        }
        return DashboardRuntime.resolveDashboardValue(
            source: leaf.source,
            selector: leaf.selector ?? leaf.field ?? leaf.key,
            metrics: metrics,
            form: form,
            windowForm: windowForm,
            collection: collection,
            input: input,
            authorization: authorization
        )
    })
}

internal func menuListSummaryMinimumWidth(isRegular: Bool) -> CGFloat {
    isRegular ? 132 : 82
}

func mappedPresentationValue(_ value: JSONValue?, in mapping: [String: JSONValue]?) -> JSONValue? {
    guard let mapping, !mapping.isEmpty else { return nil }
    return mapping[presentationKey(value)]
}

private func presentationKey(_ value: JSONValue?) -> String {
    switch value {
    case .string(let key): return key
    case .number(let number):
        if abs(number) < 9_007_199_254_740_992, let integer = Int(exactly: number) { return String(integer) }
        let text = String(number)
        guard let e = text.firstIndex(of: "e"), let power = Int(text[text.index(after: e)...]) else {
            return text.hasSuffix(".0") ? String(text.dropLast(2)) : text
        }
        if (-6...20).contains(power) { return NSDecimalNumber(string: text).stringValue }
        return String(text[..<e]) + "e" + (power > 0 ? "+" : "") + String(power)
    case .bool(let boolean): return boolean ? "true" : "false"
    case .array(let array): return array.map { $0 == .null ? "" : presentationKey($0) }.joined(separator: ",")
    case .object: return "[object Object]"
    case .null: return "null"
    case nil: return "undefined"
    }
}

internal func menuLabelPresentation(_ item: ItemDef, value: JSONValue?) -> String {
    if item.dataField != nil && (value == nil || value == .null || value?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == true) {
        let empty = item.properties["emptyText"]?.stringValue
        if let empty, !empty.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return empty }
        return "No data"
    }
    return menuListFormattedValue(mappedPresentationValue(value, in: item.valueMap) ?? value, format: item.format) ?? "No data"
}

internal func menuListFormattedValue(_ value: JSONValue?, format: String?) -> String? {
    guard let value else { return nil }
    let normalizedFormat = format?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !normalizedFormat.isEmpty else { return value.displayString }
    return DashboardRuntime.formatDashboardValue(value.menuListAnyValue, format: normalizedFormat)
}

private extension JSONValue {
    var menuListAnyValue: Any? {
        switch self {
        case .string(let value): return value
        case .number(let value): return value
        case .bool(let value): return value
        case .array(let value): return value.map(\.menuListAnyValue)
        case .object(let value): return value.mapValues(\.menuListAnyValue)
        case .null: return nil
        }
    }
}

internal func menuItemsUseCompactSelectGrid(_ items: [ItemDef]) -> Bool {
    items.count >= 2 && items.allSatisfy { item in
        let type = item.type?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        return type == "select" || type == "dropdown"
    }
}

internal func menuLinkDisplayText(
    resolved: String?,
    linkText: String?,
    fallback: String?,
    windowFallback: String?
) -> String {
    if let authored = linkText?.trimmingCharacters(in: .whitespacesAndNewlines), !authored.isEmpty {
        return authored
    }
    let raw = resolved ?? fallback ?? windowFallback ?? "Open"
    let normalized = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return normalized.isEmpty || ["-", "—", "/", "n/a", "na", "null"].contains(normalized) ? "No data" : raw
}

// A form notification can be caused by the read itself. Only a changed
// request should re-read a mounted datasource. Explicit refresh stays separate.
func menuListWindowInputsChanged(_ parameters: [ParameterDef], ref: String,
                                 previous: [String: JSONValue], next: [String: JSONValue]) -> Bool {
    let bindings = parameters.filter { $0.input == "windowForm" }
    guard !bindings.isEmpty else { return false }
    func resolve(_ form: [String: JSONValue]) -> [String: JSONValue] {
        ParameterResolver.resolve(parameters: bindings, context: .init(identityDataSourceRef: ref, windowForm: form))
    }
    return resolve(previous) != resolve(next)
}

private func dataSourceDependsOnUpstream(
    _ dataSource: DataSourceDef?,
    sourceRef: String,
    sourceKind: String
) -> Bool {
    guard let dataSource else {
        return false
    }
    let normalizedSourceRef = sourceRef.trimmingCharacters(in: .whitespacesAndNewlines)
    let normalizedKind = sourceKind.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return dataSource.parameters.contains { parameter in
        let input = (parameter.input ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let location = (parameter.location?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return input == normalizedKind && location.hasPrefix("\(normalizedSourceRef).")
    }
}

private func selectorStringValue(from value: Any?) -> String? {
    switch value {
    case let string as String:
        return string
    case let json as JSONValue:
        return json.displayString
    default:
        return nil
    }
}

/// The same binding supplies the displayed value and commits edits from NativeWidgetView.
struct MenuInputBinding {
    let selector: String

    init?(_ item: ItemDef) {
        guard item.scope?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "input",
              let key = item.valueKey, !key.isEmpty else { return nil }
        selector = key
    }

    func value(in input: InputState) -> JSONValue? {
        jsonValue(from: SelectorUtil.resolve(ParameterResolver.inputObject(input), selector: selector))
    }

    @discardableResult
    func set(_ value: JSONValue, runtime: ForgeRuntime, windowID: String, dataSourceRef: String) async -> Bool {
        await runtime.editInputParameter(windowID: windowID, dataSourceRef: dataSourceRef, selector: selector, value: value)
    }
}

private func menuItemObservesInput(_ item: ItemDef) -> Bool {
    if MenuInputBinding(item) != nil { return true }
    func usesInput(_ condition: DashboardConditionDef?) -> Bool {
        guard let condition else { return false }
        return condition.source?.lowercased() == "input" || condition.all.contains(where: usesInput)
            || condition.any.contains(where: usesInput) || usesInput(condition.not)
    }
    if usesInput(item.visibleWhen) { return true }
    for key in ["readOnlyWhen", "disabledWhen"] {
        if let value = item.properties[key], let data = try? JSONEncoder().encode(value),
           let condition = try? JSONDecoder().decode(DashboardConditionDef.self, from: data), usesInput(condition) { return true }
    }
    return false
}

private func jsonValue(from value: Any?) -> JSONValue? {
    guard let value else {
        return .null
    }
    switch value {
    case let value as JSONValue:
        return value
    case let value as String:
        return .string(value)
    case let value as Bool:
        return .bool(value)
    case let value as Int:
        return .number(Double(value))
    case let value as Int64:
        return .number(Double(value))
    case let value as Double:
        return .number(value)
    case let value as Float:
        return .number(Double(value))
    case let value as NSNumber:
        return .number(value.doubleValue)
    case let value as [String: JSONValue]:
        return .object(value)
    case let value as [String: Any]:
        var object: [String: JSONValue] = [:]
        for (key, child) in value {
            guard let json = jsonValue(from: child) else { return nil }
            object[key] = json
        }
        return .object(object)
    case let value as [JSONValue]:
        return .array(value)
    case let value as [Any]:
        let array = value.compactMap(jsonValue(from:))
        guard array.count == value.count else { return nil }
        return .array(array)
    default:
        return nil
    }
}

private extension JSONValue {
    var displayString: String {
        switch self {
        case .string(let value):
            return value
        case .number(let value):
            return Int(exactly: value).map(String.init) ?? String(value)
        case .bool(let value):
            return value ? "true" : "false"
        case .array(let value):
            return value.map(\.displayString).joined(separator: ", ")
        case .object(let value):
            return value.keys.sorted().map { "\($0): \(value[$0]?.displayString ?? "—")" }.joined(separator: ", ")
        case .null:
            return "—"
        }
    }

    var signature: String {
        switch self {
        case .string(let value):
            return "s:\(value)"
        case .number(let value):
            return "n:\(value)"
        case .bool(let value):
            return "b:\(value)"
        case .array(let values):
            return "a:[\(values.map(\.signature).joined(separator: ","))]"
        case .object(let values):
            return "o:{\(values.keys.sorted().map { "\($0)=\(values[$0]?.signature ?? "null")" }.joined(separator: ","))}"
        case .null:
            return "null"
        }
    }
}

private extension Dictionary where Key == String, Value == JSONValue {
    var signature: String {
        keys.sorted().map { "\($0)=\(self[$0]?.signature ?? "null")" }.joined(separator: "|")
    }
}

private extension JSONPrimitive {
    var displayString: String {
        switch self {
        case .string(let value):
            return value
        case .number(let value):
            return Int(exactly: value).map(String.init) ?? String(value)
        case .bool(let value):
            return value ? "true" : "false"
        case .null:
            return "—"
        }
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}

private func menuLookupParameters(_ lookup: JSONValue) -> [ParameterDef] {
    guard let object = lookup.objectValue else { return [] }
    let inputs = object["inputs"]?.arrayValue ?? []
    let outputs = object["outputs"]?.arrayValue ?? []
    var parameters = inputs.compactMap { value -> ParameterDef? in
        guard let entry = value.objectValue else { return nil }
        let name = entry["name"]?.stringValue ?? entry["location"]?.stringValue ?? ""
        guard !name.isEmpty else { return nil }
        return ParameterDef(
            name: name,
            input: "form",
            location: .string(entry["location"]?.stringValue ?? name)
        )
    }
    parameters += outputs.compactMap { value -> ParameterDef? in
        guard let entry = value.objectValue else { return nil }
        let name = entry["name"]?.stringValue ?? entry["location"]?.stringValue ?? ""
        guard !name.isEmpty else { return nil }
        return ParameterDef(
            name: name,
            direction: "out",
            location: .string(entry["location"]?.stringValue ?? name)
        )
    }
    return parameters
}
