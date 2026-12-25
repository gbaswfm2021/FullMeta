// Generated from schema-bulk-authoring.jsx by scripts/build-frontend.mjs.
import React, { mountReactComponent } from "@fullmeta/module/ui.js";
import { WorkspaceFileButton } from "@fullmeta/module/shared/file-picker/file-picker.js";
import { schemaObjectTables, presentationFields, presentationDraft, schemaWithPresentation, simpleRule, statementFromRow, schemaWithBulkValidationRules } from "./schema-bulk-authoring-model.js";
import { schemaObjectTables as schemaObjectTables2, schemaWithBulkAnnotations, schemaWithBulkValidationRules as schemaWithBulkValidationRules2 } from "./schema-bulk-authoring-model.js";
const clone = (value) => structuredClone(value), same = (a, b) => JSON.stringify(a) === JSON.stringify(b), object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const at = (source, path) => path.reduce((value, key) => value?.[key], source), pointer = (path) => "#/" + path.map((key) => String(key).replace(/~/g, "~0").replace(/\//g, "~1")).join("/");
const extensionEntries = (value) => Object.entries(value || {}).filter(([key]) => key.startsWith("x-"));
const uiAnnotation = (key) => key.startsWith("x-fullmeta-ui") || ["x-fullmeta-modelReference", "x-fullmeta-symbolReference", "x-fullmeta-symbolReferenceContext", "x-fullmeta-edit", "x-fullmeta-editorActions"].includes(key);
function AnnotationValue({ value, name }) {
  const [open, setOpen] = React.useState(false);
  return object(value) || Array.isArray(value) ? /* @__PURE__ */ React.createElement("details", { className: "schema-bulk-annotation-node", open, onToggle: (event) => setOpen(event.currentTarget.open) }, /* @__PURE__ */ React.createElement("summary", null, /* @__PURE__ */ React.createElement("code", { className: "schema-bulk-annotation-key" }, name), /* @__PURE__ */ React.createElement("span", { className: "schema-bulk-annotation-count" }, Object.keys(value).length, " ", Array.isArray(value) ? "items" : "settings")), /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-annotation-children" }, open ? Object.entries(value).map(([key, child]) => /* @__PURE__ */ React.createElement(AnnotationValue, { key, name: Array.isArray(value) ? `[${key}]` : key, value: child })) : null, open && !Object.keys(value).length ? /* @__PURE__ */ React.createElement("span", { className: "schema-bulk-annotation-empty" }, "Empty") : null)) : /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-annotation-leaf" }, /* @__PURE__ */ React.createElement("code", { className: "schema-bulk-annotation-key" }, name), /* @__PURE__ */ React.createElement("span", { className: "schema-bulk-annotation-value" }, JSON.stringify(value)));
}
function AnnotationInventory({ declaration }) {
  const entries = extensionEntries(declaration);
  return /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-annotation-inventory" }, !entries.length ? /* @__PURE__ */ React.createElement("p", { className: "schema-bulk-annotation-empty" }, "No extension annotations on this declaration.") : null, [["UI and editor annotations", true], ["Other extension metadata", false]].map(([heading, ui]) => {
    const values = entries.filter(([key]) => uiAnnotation(key) === ui);
    return values.length ? /* @__PURE__ */ React.createElement("section", { key: String(heading), className: "schema-bulk-annotation-group" }, /* @__PURE__ */ React.createElement("h4", null, heading, " \xB7 ", values.length), values.map(([key, value]) => /* @__PURE__ */ React.createElement(AnnotationValue, { key, name: key, value }))) : null;
  }));
}
function BulkDialog({ model, commands, title, note, children }) {
  return /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-content" }, /* @__PURE__ */ React.createElement("header", { className: "schema-validation-dialog-head" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", null, title), /* @__PURE__ */ React.createElement("p", null, note)), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", "aria-label": "Close dialog", onClick: commands.close }, "\xD7")), /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-body" }, children), /* @__PURE__ */ React.createElement("p", { className: "schema-validation-dialog-status", hidden: !model.status }, model.status), /* @__PURE__ */ React.createElement("details", { className: "schema-bulk-preview", hidden: !model.preview }, /* @__PURE__ */ React.createElement("summary", null, "Preview changes"), model.proposalsView || null, /* @__PURE__ */ React.createElement("pre", null, model.previewText || "")), /* @__PURE__ */ React.createElement("footer", { className: "schema-validation-dialog-actions" }, /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: commands.close }, "Close"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: commands.preview }, "Preview"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", disabled: !model.preview, onClick: commands.apply }, "Apply")));
}
function BulkSelect({ value, choices, label, onChange, disabled = false }) {
  return /* @__PURE__ */ React.createElement("select", { "aria-label": label, value, disabled, onChange: (event) => onChange(event.target.value) }, choices.map(([key, text]) => /* @__PURE__ */ React.createElement("option", { key, value: key }, text)), value && !choices.some(([key]) => key === value) ? /* @__PURE__ */ React.createElement("option", { value }, value, " (existing)") : null);
}
function AnnotationRow({ row, commands }) {
  const cell = (name, label) => {
    const value = row.draft[name];
    const props = { "aria-label": label + " for " + row.key };
    return typeof value === "boolean" ? /* @__PURE__ */ React.createElement("input", { ...props, type: "checkbox", checked: value, onChange: (event) => commands.fact(row, name, event.target.checked) }) : /* @__PURE__ */ React.createElement("input", { ...props, type: "text", value, onChange: (event) => commands.fact(row, name, event.target.value) });
  };
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("strong", null, row.key), row.generated && /* @__PURE__ */ React.createElement("small", null, "Generated"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", "aria-expanded": row.open, onClick: () => commands.inspect(row) }, "Details")), Object.entries(presentationFields).slice(0, 4).map(([name, label]) => /* @__PURE__ */ React.createElement("td", { key: name }, cell(name, label)))), row.open && /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("td", { colSpan: 5 }, /* @__PURE__ */ React.createElement("label", null, "Icon SVG", cell("icon", presentationFields.icon)), /* @__PURE__ */ React.createElement("label", null, "Property order (JSON array)", cell("propertyOrder", presentationFields.propertyOrder)), /* @__PURE__ */ React.createElement("details", null, /* @__PURE__ */ React.createElement("summary", null, "Existing annotations (read only)"), /* @__PURE__ */ React.createElement(AnnotationInventory, { declaration: row.declaration })))));
}
const rowValues = (row) => row.draft;
function BulkAnnotationEditor({ model, commands }) {
  return /* @__PURE__ */ React.createElement(
    BulkDialog,
    {
      model,
      commands,
      title: "Presentation",
      note: "Set how fields appear. Edit defaults and descriptions in Fields and constraints. Use References for links to other items."
    },
    /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-toolbar" }, /* @__PURE__ */ React.createElement("label", null, "Object declaration", /* @__PURE__ */ React.createElement(
      BulkSelect,
      {
        label: "Object declaration",
        value: model.target,
        choices: model.tables.map((table) => [JSON.stringify(table.path), pointer(table.path) + " \xB7 " + table.title]),
        onChange: commands.target
      }
    ))),
    /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-table-wrap" }, /* @__PURE__ */ React.createElement("table", { className: "schema-structure-table schema-bulk-table" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", null, "Field"), Object.values(presentationFields).slice(0, 4).map((label) => /* @__PURE__ */ React.createElement("th", { key: label }, label)))), /* @__PURE__ */ React.createElement("tbody", null, model.rows.map((row) => /* @__PURE__ */ React.createElement(AnnotationRow, { key: row.key, row, commands }))))),
    /* @__PURE__ */ React.createElement("details", { className: "schema-bulk-annotation-worksheet" }, /* @__PURE__ */ React.createElement("summary", null, "Import presentation rows"), /* @__PURE__ */ React.createElement("p", null, "Each row contains the field key, setting and value, separated by tabs. Supported settings include ", Object.keys(presentationFields).join(", "), "."), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        rows: 4,
        "aria-label": "Field annotation tab-separated rows",
        value: model.worksheet,
        placeholder: "gain	hidden	false\ngain	showDefault	true",
        onChange: (event) => commands.worksheet(event.target.value)
      }
    ), /* @__PURE__ */ React.createElement(WorkspaceFileButton, { label: "Import field annotation TSV file", extensions: [".tsv", ".txt"], onFile: (file) => commands.file(file) }), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: () => commands.import(false) }, "Load rows"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: () => commands.import(true) }, "Replace staged rows"), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: commands.clear }, "Clear"))
  );
}
function createBulkAnnotationDialog({ getDocument, validateCandidate, applyCandidate, generatedOwnerAtPath } = {}) {
  const dialog = document.createElement("dialog");
  dialog.className = "schema-bulk-dialog";
  dialog.dataset.toolId = "bulkAnnotations";
  document.body.append(dialog);
  let model = null, mount = null, epoch = 0;
  const render = () => {
    if (model) mount.update({ model, commands });
  }, invalidate = () => {
    model.preview = null;
    model.previewText = "";
    model.status = "";
  }, pendingText = () => Boolean(model.worksheet.trim()) && model.worksheet !== model.loadedText;
  const load = () => {
    model.targetPath = JSON.parse(model.target);
    model.rows = Object.entries(at(model.source, model.targetPath)?.properties || {}).map(([key, declaration]) => {
      const original = presentationDraft(declaration);
      return { key, declaration: clone(declaration), original, draft: clone(original), generated: Boolean(generatedOwnerAtPath?.(model.source, [...model.targetPath, "properties", key])), open: false };
    });
    invalidate();
  };
  const dirty = () => {
    try {
      return model.rows.some((row) => !same(rowValues(row), row.original));
    } catch {
      return true;
    }
  };
  const commands = {
    close: () => dialog.close(),
    target(value) {
      if ((pendingText() || dirty()) && !globalThis.confirm("Discard the current annotation batch and staged table changes before changing declarations?")) {
        render();
        return;
      }
      model.target = value;
      model.worksheet = "";
      model.loadedText = "";
      load();
      render();
    },
    worksheet(value) {
      model.worksheet = value;
      invalidate();
      render();
    },
    clear() {
      model.worksheet = "";
      model.loadedText = "";
      load();
      model.status = "Cleared the batch and restored the selected declaration.";
      render();
    },
    fact(row, key, value) {
      row.draft[key] = value;
      invalidate();
      render();
    },
    inspect(row) {
      row.open = !row.open;
      render();
    },
    import(replace = false) {
      invalidate();
      try {
        const lines = model.worksheet.replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n").map((line, index) => ({ line, number: index + 1 })).filter((entry) => entry.line.trim());
        if (!lines.length) throw new Error("Enter at least one field annotation row.");
        if (lines.length > 1e3) throw new Error("Import at most 1,000 field annotation rows at once.");
        const seen = /* @__PURE__ */ new Set(), edits = [];
        lines.forEach(({ line, number }, index) => {
          const cells = line.split("	");
          if (index === 0 && cells[0]?.trim().toLowerCase() === "field" && cells[1]?.trim().toLowerCase() === "fact") return;
          if (cells.length !== 3) throw new Error(`Line ${number}: use field, fact, value columns.`);
          const [rawKey, rawFact, value] = cells, key = rawKey.trim(), fact = rawFact.trim(), row = model.rows.find((row2) => row2.key === key);
          if (!row) throw new Error(`Line ${number}: ${key || "(blank field key)"} is not a field in the selected object.`);
          const identity = key + "\0" + fact;
          if (seen.has(identity)) throw new Error(`Line ${number}: ${key}.${fact} appears more than once.`);
          seen.add(identity);
          if (!Object.hasOwn(presentationFields, fact)) throw new Error("Line " + number + " needs a presentation setting. Edit schema keywords in Fields and constraints and reference targets in References.");
          const flag = ["hidden", "showDefault"].includes(fact);
          if (flag && !["true", "false"].includes(value)) throw new Error("Use true or false for " + fact);
          edits.push({ key, fact, value: flag ? value === "true" : value });
        });
        if (!edits.length) throw new Error("The worksheet has no annotation facts.");
        const staged = new Map(model.rows.map((row) => [row.key, clone(replace ? row.original : rowValues(row))]));
        for (const edit of edits) staged.get(edit.key)[edit.fact] = edit.value;
        schemaWithPresentation(model.source, model.targetPath, [...staged].map(([key, values]) => ({ key, values })));
        if (replace) load();
        for (const edit of edits) model.rows.find((row) => row.key === edit.key).draft[edit.fact] = edit.value;
        model.loadedText = model.worksheet;
        model.status = `Loaded ${edits.length} field annotation fact${edits.length === 1 ? "" : "s"}. Preview to validate the batch.`;
      } catch (error) {
        invalidate();
        model.status = error.message;
      }
      render();
    },
    async file(file) {
      if (!file) return;
      const target = model.target, version = epoch;
      invalidate();
      render();
      try {
        const text = (await file.text()).replace(/^\uFEFF/, "");
        if (version !== epoch || target !== model.target) throw new Error("The annotation target changed while reading the file. Import it again.");
        model.worksheet = text;
        commands.import();
      } catch (error) {
        if (model && version === epoch) {
          model.status = `Could not import ${file.name}: ${error.message}`;
          render();
        }
      }
    },
    preview() {
      try {
        if (pendingText()) throw new Error("Load, Replace or Clear the edited annotation batch before Preview.");
        const edits = model.rows.map((row) => ({ key: row.key, values: rowValues(row), original: row.original })).filter((edit) => !same(edit.values, edit.original));
        if (!edits.length) throw new Error("Change at least one annotation cell before previewing.");
        const candidate = schemaWithPresentation(model.source, model.targetPath, edits), allowGeneratedSubtrees = edits.map((edit) => [...model.targetPath, "properties", edit.key]);
        validateCandidate(candidate, { allowGeneratedSubtrees });
        model.preview = { candidate, base: JSON.stringify(model.source), allowGeneratedSubtrees };
        model.previewText = edits.map((edit) => `${edit.key}: ${Object.entries(edit.values).filter(([key, value]) => !same(value, edit.original[key])).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(", ")}`).join("\n");
        model.status = `${edits.length} field${edits.length === 1 ? "" : "s"} ready to apply.`;
      } catch (error) {
        invalidate();
        model.status = error.message;
      }
      render();
    },
    apply() {
      if (!model.preview) return;
      try {
        if (JSON.stringify(getDocument()) !== model.preview.base) throw new Error("The schema changed since preview. Reopen the table.");
        applyCandidate(model.preview.candidate, "Applied bulk UI annotations. Save the schema to keep the changes.", { allowGeneratedSubtrees: model.preview.allowGeneratedSubtrees });
        dialog.close();
      } catch (error) {
        model.status = error.message;
        render();
      }
    }
  };
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  return { open(initialPath = []) {
    const source = clone(getDocument()), tables = schemaObjectTables(source);
    if (!tables.length) throw new Error("This schema has no object declaration with fields.");
    const current = tables.find((table) => same(table.path, initialPath.length ? initialPath : ["properties", "model"])) || tables.filter((table) => table.path.length && initialPath.length >= table.path.length && table.path.every((part, index) => part === initialPath[index])).sort((a, b) => b.path.length - a.path.length)[0] || tables.find((table) => table.path.join("/") === "properties/model") || tables[0];
    epoch++;
    model = { source, tables, target: JSON.stringify(current.path), targetPath: [], rows: [], worksheet: "", loadedText: "", status: "", preview: null, previewText: "" };
    load();
    if (mount) render();
    else mount = mountReactComponent(dialog, BulkAnnotationEditor, { model, commands });
    dialog.showModal();
  }, snapshot: () => model ? { format: "fullmeta-bulk-annotation-state/1", model: clone(model) } : null, restore(state) {
    if (state?.format !== "fullmeta-bulk-annotation-state/1" || !state.model || !same(state.model.source, getDocument())) throw new Error("Unsupported annotation table state.");
    epoch++;
    const hadPreview = Boolean(state.model.preview);
    model = clone(state.model);
    for (const row of model.rows) {
      const original = presentationDraft(row.declaration), draft = { ...original };
      for (const [name, value] of Object.entries(row.draft)) if (!same(row.original[name], value)) {
        if (!Object.hasOwn(presentationFields, name)) throw new Error("This older draft has edits outside Presentation. Recover those edits with the previous editor.");
        draft[name] = value;
      }
      Object.assign(row, { original, draft });
    }
    model.preview = null;
    model.previewText = "";
    if (mount) render();
    else mount = mountReactComponent(dialog, BulkAnnotationEditor, { model, commands });
    if (hadPreview) commands.preview();
  }, preview() {
    if (!dialog.open) throw new Error("Open the annotation table before Preview.");
    commands.preview();
    if (!model.preview) throw new Error(model.status || "Preview failed.");
    return { ready: true };
  }, apply() {
    if (!dialog.open || !model.preview) throw new Error("Preview the current annotation table before Apply.");
    commands.apply();
    if (dialog.open) throw new Error(model.status || "The table could not be applied.");
    return { applied: true };
  }, close: commands.close, dialog, dispose() {
    epoch++;
    mount?.dispose();
    dialog.remove();
    model = null;
  } };
}
function BulkValidationEditor({ model, commands }) {
  return /* @__PURE__ */ React.createElement(BulkDialog, { model, commands, title: "Bulk validation rules", note: "Enter multiple assertion expressions and messages. A collection path wraps an assertion in one For each rule. Complex rule trees remain in the structured validation editor." }, /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-toolbar" }, /* @__PURE__ */ React.createElement("label", { className: "schema-bulk-field" }, "Validation program", /* @__PURE__ */ React.createElement(BulkSelect, { label: "Validation program", choices: model.programs.map((key) => [key, key]), value: model.program, onChange: commands.program }))), /* @__PURE__ */ React.createElement("p", { className: "schema-bulk-note" }, model.rows.length, " simple rules shown \xB7 ", model.complexCount, " complex rules preserved in the structured editor. Leave Collection path empty for a root assertion. Expressions use the validation language's JSON form."), /* @__PURE__ */ React.createElement("div", { className: "schema-bulk-table-wrap" }, /* @__PURE__ */ React.createElement("table", { className: "schema-structure-table schema-bulk-table schema-bulk-rules-table" }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, ["Scope source", "Collection path", "Item variable", "Assertion expression JSON", "Message", "When expression JSON", ""].map((text, index) => /* @__PURE__ */ React.createElement("th", { key: index }, text)))), /* @__PURE__ */ React.createElement("tbody", null, model.rows.map((row, index) => /* @__PURE__ */ React.createElement("tr", { key: row.id }, ["source", "path", "alias", "assertion", "message", "when"].map((key) => /* @__PURE__ */ React.createElement("td", { key }, key === "source" ? /* @__PURE__ */ React.createElement(BulkSelect, { value: row[key], choices: [["", "Root assertion"], ["root", "Root document"], ["model", "Model"]], label: `Scope source ${index + 1}`, onChange: (value) => commands.patch(row, key, value) }) : key === "assertion" || key === "when" ? /* @__PURE__ */ React.createElement("textarea", { rows: key === "assertion" ? 3 : 2, value: row[key], "aria-label": `${key} ${index + 1}`, onChange: (event) => commands.patch(row, key, event.target.value) }) : /* @__PURE__ */ React.createElement("input", { type: "text", value: row[key], "aria-label": `${key} ${index + 1}`, placeholder: key === "path" ? "model/physics/*" : void 0, onChange: (event) => commands.patch(row, key, event.target.value) }))), /* @__PURE__ */ React.createElement("td", null, /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: () => commands.remove(row) }, "Remove"))))))), /* @__PURE__ */ React.createElement("button", { type: "button", className: "button", onClick: commands.add }, "Add assertion row"));
}
function createBulkValidationDialog({ getDocument, validateCandidate, applyCandidate } = {}) {
  const dialog = document.createElement("dialog");
  dialog.className = "schema-bulk-dialog";
  dialog.dataset.toolId = "bulkValidation";
  document.body.append(dialog);
  let model = null, mount = null, nextId = 0;
  const render = () => mount?.update({ model, commands }), invalidate = () => {
    model.preview = null;
    model.previewText = "";
    model.status = "";
  };
  const row = (initial) => ({ id: ++nextId, index: initial.index, source: initial.source, path: initial.path, alias: initial.alias, assertion: initial.rule?.assert === void 0 ? "" : JSON.stringify(initial.rule.assert), message: typeof initial.rule?.message === "string" ? initial.rule.message : "", when: initial.rule?.when === void 0 ? "" : JSON.stringify(initial.rule.when) });
  function load() {
    model.rows = [];
    model.complexCount = 0;
    (model.source[model.program]?.rules || []).forEach((statement, index) => {
      const simple = simpleRule(statement, index);
      if (simple) {
        const current = row(simple);
        current.baseline = clone(current);
        model.rows.push(current);
      } else model.complexCount++;
    });
    invalidate();
  }
  const commands = { close: () => dialog.close(), program(value) {
    model.program = value;
    load();
    render();
  }, patch(row2, key, value) {
    row2[key] = value;
    invalidate();
    render();
  }, add() {
    model.rows.push(row({ index: null, source: "", path: "", alias: "", rule: {} }));
    invalidate();
    render();
  }, remove(row2) {
    model.rows = model.rows.filter((item) => item !== row2);
    invalidate();
    render();
  }, preview() {
    try {
      const values = (row2) => Object.fromEntries(["index", "source", "path", "alias", "assertion", "message", "when"].map((key) => [key, row2[key]]));
      const edits = model.rows.filter((row2) => row2.index === null || !same(values(row2), values(row2.baseline))).map(values);
      for (const [index, statement] of (model.source[model.program]?.rules || []).entries()) if (simpleRule(statement, index) && !model.rows.some((row2) => row2.index === index)) edits.push({ index, remove: true });
      if (!edits.length) throw new Error("Add or change at least one assertion row before previewing.");
      const candidate = schemaWithBulkValidationRules(model.source, model.program, edits);
      validateCandidate(candidate);
      model.preview = { candidate, base: JSON.stringify(model.source) };
      model.previewText = edits.map((edit) => edit.remove ? `Remove simple rule ${edit.index + 1}` : JSON.stringify(statementFromRow(edit), null, 2)).join("\n\n");
      model.status = `${edits.length} rule change${edits.length === 1 ? "" : "s"} ready to apply.`;
    } catch (error) {
      invalidate();
      model.status = error.message;
    }
    render();
  }, apply() {
    if (!model.preview) return;
    try {
      if (JSON.stringify(getDocument()) !== model.preview.base) throw new Error("The schema changed since preview. Reopen the table.");
      applyCandidate(model.preview.candidate, "Applied bulk validation rules. Save the schema to keep the changes.");
      dialog.close();
    } catch (error) {
      model.status = error.message;
      render();
    }
  } };
  return { open() {
    const source = clone(getDocument()), programs = Object.keys(source).filter((key) => key === "x-fullmeta-rules" || /^x-fullmeta-.*Validation$/.test(key));
    if (!programs.includes("x-fullmeta-rules")) programs.unshift("x-fullmeta-rules");
    model = { source, programs, program: "x-fullmeta-rules", rows: [], complexCount: 0, preview: null, status: "", previewText: "" };
    load();
    if (mount) render();
    else mount = mountReactComponent(dialog, BulkValidationEditor, { model, commands });
    dialog.showModal();
  }, snapshot: () => model ? { format: "fullmeta-bulk-validation-state/1", model: clone(model) } : null, restore(state) {
    if (state?.format !== "fullmeta-bulk-validation-state/1" || !state.model || !same(state.model.source, getDocument())) throw new Error("Unsupported validation table state.");
    const hadPreview = Boolean(state.model.preview);
    model = clone(state.model);
    model.preview = null;
    model.previewText = "";
    nextId = Math.max(nextId, ...model.rows.map((row2) => row2.id || 0));
    if (mount) render();
    else mount = mountReactComponent(dialog, BulkValidationEditor, { model, commands });
    if (hadPreview) commands.preview();
  }, preview() {
    if (!dialog.open) throw new Error("Open the validation table before Preview.");
    commands.preview();
    if (!model.preview) throw new Error(model.status || "Preview failed.");
    return { ready: true };
  }, apply() {
    if (!dialog.open || !model.preview) throw new Error("Preview the current validation table before Apply.");
    commands.apply();
    if (dialog.open) throw new Error(model.status || "The table could not be applied.");
    return { applied: true };
  }, close: commands.close, dialog, dispose() {
    mount?.dispose();
    dialog.remove();
    model = null;
  } };
}
export {
  AnnotationInventory,
  AnnotationValue,
  BulkAnnotationEditor,
  BulkDialog,
  BulkSelect,
  BulkValidationEditor,
  createBulkAnnotationDialog,
  createBulkValidationDialog,
  schemaObjectTables2 as schemaObjectTables,
  schemaWithBulkAnnotations,
  schemaWithBulkValidationRules2 as schemaWithBulkValidationRules
};

//# sourceMappingURL=schema-bulk-authoring.js.map
