import Symbiote from "@symbiotejs/symbiote";
import "../CodeBlock/CodeBlock.js";
import template from "./SourceViewer.tpl.js";
import css from "./SourceViewer.css.js";
import { translate } from "../../locale/index.js";
import {
  applySourceSyntaxTheme,
  normalizeSourceAction,
  normalizeSourceSyntaxTheme,
} from "../source-contract.js";
import { SourceViewerEngine } from "./source-viewer-engine.js";
import { basicPositionAt, installSourceNavigation } from "./source-viewer-navigation.js";
import { createNavigationRequest } from "../source-engine/contract.js";
import { getSourceLanguage } from "./source-paths.js";

export { buildDirectoryInfo, getSourceLanguage, isDirectoryLikePath } from "./source-paths.js";

function emit(el, type, detail = {}) {
  el.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
}

export class SourceViewer extends Symbiote {
  init$ = {
    filename: "Select a file",
    hasFile: false,
    viewMode: "source",
    modeLabel: "source",
    statsText: "",
    showToggle: false,
    showGraphAction: true,
    showGraphTitle: translate('sourceViewer.showInGraph'),
    toggleModeTitle: translate('sourceViewer.toggleViewMode'),
    graphLabel: translate('sourceViewer.graphLabel'),
    saveLabel: "Save",
    saveIcon: "save",
    saveTitle: "Save source",
    showSaveAction: false,
    toggleIcon: "compress",
    engineNote: "",
    onSourceAction: () => this.triggerSourceAction(),
    onShowGraph: () => emit(this, "source-viewer-show-graph", { path: this._currentPath }),
    onToggleMode: () => this.toggleMode(),
  };

  _currentPath = null;
  _fileData = null;
  _baseStatsText = "";
  _transformStatsText = "";
  _transformCache = null;
  _loadingTransform = false;
  _isReadable = true;
  _transformSource = null;
  _saveAction = null;
  _syntaxTheme = null;
  _sourceContext = {
    repository: "",
    revision: "",
  };
  _engine = new SourceViewerEngine(this, (document) => {
    this.getCodeBlock()?.setContent(document.text, document.language, { syntaxTheme: this._syntaxTheme });
  });

  renderCallback() {
    // The basic viewer's text takes focus, so its caret and F12 work by keyboard as well as in the engine view.
    this.getCodeBlock()?.querySelector(".cb-scroll")?.setAttribute("tabindex", "0");
    this._removeNavigation = installSourceNavigation(this);
    this.sub("hasFile", (value) => {
      this.toggleAttribute("has-file", value);
    });
    this.sub("viewMode", (mode) => {
      const lang = this._fileData?.lang || getSourceLanguage(this._currentPath);
      this.toggleAttribute("mode-raw", mode === "source");
      if (lang === "md") {
        this.$.modeLabel = mode === "rendered" ? "rendered" : "source";
        this.$.toggleIcon = mode === "rendered" ? "article" : "code";
      } else {
        this.$.modeLabel = mode === "source" ? "source" : this._isReadable ? "compact" : "expanded";
        this.$.toggleIcon = this._isReadable ? "compress" : "open_in_full";
      }
    });
    for (const prop of ["statsText", "saveLabel", "graphLabel", "modeLabel", "saveTitle", "showGraphTitle", "toggleModeTitle"]) {
      this.sub(prop, () => this._syncHeaderText());
    }
    this._syncHeaderText();
  }

  getCodeBlock() {
    return this.querySelector("code-block");
  }

  setImageApiBase(base) {
    this.getCodeBlock()?.setImageApiBase(base);
  }

  /**
   * Shows source text through an engine once it loads; the code-block stays the basic viewer meanwhile and when
   * loading fails. Pass a shared loader (createSourceEngineLoader) or null for the basic viewer only.
   * @param {(() => Promise<any>) | null} load
   */
  setSourceEngine(load) {
    this._engine.setLoader(load);
  }

  getSourceEngineState() {
    return {
      state: this._engine.slot.state,
      engine: this._engine.slot.engineId,
      active: this._engine.active,
    };
  }

  showEmpty(filename = "Select a file") {
    this._engine.showOther();
    this.$.filename = filename;
    this.$.hasFile = false;
    this.$.statsText = "";
    this.$.showToggle = false;
    this._currentPath = null;
    this._fileData = null;
    this._transformSource = null;
    this.setSaveAction(null);
    this.setSyntaxTheme(null);
    this.getCodeBlock()?.clearDiagnostics?.();
    this.getCodeBlock()?.clearContentSlots?.();
  }

  showDirectory(path, text) {
    this._showPlain(path, text, "directory");
  }

  showBinary(path, text = `// Binary file: ${path}\n// Cannot display binary content`) {
    this._showPlain(path, text, "binary");
  }

  showError(path, error) {
    const message = error instanceof Error ? error.message : String(error || "Unknown error");
    this._showPlain(path, `// Error: ${message}`, "error");
  }

  showImage(path) {
    this._resetForPath(path);
    this._engine.showOther();
    this.setImageApiBase(this.getAttribute("image-api-base") || "");
    const codeBlock = this.getCodeBlock();
    if (codeBlock) {
      codeBlock.$.lang = "image";
      codeBlock.setBasePath(path);
      codeBlock.$.code = path;
    }
    this.$.viewMode = "rendered";
    this.$.modeLabel = "image";
    this.$.showToggle = false;
    this.$.hasFile = true;
  }

  showFile(options = {}) {
    const path = options.path || "";
    const lang = options.lang || getSourceLanguage(path);
    const raw = options.raw ?? options.code ?? "";
    let renderedRaw = options.renderedRaw ?? raw;
    this._resetForPath(path);
    this._isReadable = options.isReadable !== false;
    this._baseStatsText = options.statsText || "";
    this._transformSource = typeof options.transform === "function" ? options.transform : null;
    this._fileData = { raw, renderedRaw, lang };
    this._sourceContext = {
      repository: String(options.repository || ""),
      revision: String(options.revision || ""),
    };
    this.$.statsText = this._baseStatsText;
    this.setSaveAction(options.saveAction || options.save || null);
    this.setSyntaxTheme(options.syntaxTheme || { tokens: options.syntaxTokens });

    const codeBlock = this.getCodeBlock();
    if (lang === "md" || lang === "markdown") {
      this.$.viewMode = "rendered";
      this.$.modeLabel = "rendered";
      this.$.showToggle = true;
      this._engine.showOther();
      if (codeBlock) {
        codeBlock.setContent(renderedRaw, "md", {
          basePath: path,
          syntaxTheme: this._syntaxTheme,
        });
      }
    } else {
      this.$.viewMode = "source";
      this.$.modeLabel = "source";
      this.$.showToggle = Boolean(this._transformSource);
      this._showCode(raw, lang);
    }
    this.$.hasFile = true;
  }

  setSaveAction(action) {
    this._saveAction = normalizeSourceAction(action);
    this.$.showSaveAction = Boolean(this._saveAction);
    this.$.saveLabel = this._saveAction?.label || "Save";
    this.$.saveIcon = this._saveAction?.icon || "save";
    this.$.saveTitle = this._saveAction?.label || "Save source";
    this.toggleAttribute("has-save-action", Boolean(this._saveAction));
    return this._saveAction;
  }

  setSyntaxTheme(theme = null) {
    this._syntaxTheme = normalizeSourceSyntaxTheme(theme);
    applySourceSyntaxTheme(this, this._syntaxTheme);
    this.getCodeBlock()?.setSyntaxTheme?.(this._syntaxTheme);
    return this._syntaxTheme;
  }

  setSyntaxTokens(tokens = {}) {
    return this.setSyntaxTheme({ tokens });
  }

  _syncHeaderText() {
    this._setHeaderAttr(".sv-stats", "data-source-text", this.$.statsText);
    this._setHeaderAttr(".sv-save-label", "data-label", this.$.saveLabel);
    this._setHeaderAttr(".sv-graph-label", "data-label", this.$.graphLabel);
    this._setHeaderAttr(".sv-toggle-label", "data-label", this.$.modeLabel);
    this._setHeaderAttr(".sv-save-action", "aria-label", this.$.saveTitle || this.$.saveLabel);
    this._setHeaderAttr(".sv-graph-action", "aria-label", this.$.showGraphTitle || this.$.graphLabel);
    this._setHeaderAttr(".sv-toggle-action", "aria-label", this.$.toggleModeTitle || this.$.modeLabel);
  }

  _setHeaderAttr(selector, name, value) {
    const element = this.querySelector(selector);
    if (!element) return;
    const text = String(value || "").trim();
    if (text) {
      element.setAttribute(name, text);
    } else {
      element.removeAttribute(name);
    }
  }

  triggerSourceAction(extra = {}) {
    if (!this._saveAction || this._saveAction.disabled) return false;
    emit(this, "source-viewer-action", {
      action: this._saveAction,
      path: this._currentPath,
      language: this._fileData?.lang || getSourceLanguage(this._currentPath),
      content: this._fileData?.raw || "",
      ...extra,
    });
    return true;
  }

  async toggleMode() {
    if (!this._fileData) return;
    const lang = this._fileData.lang;
    if (lang === "md" || lang === "markdown") {
      this.$.viewMode = this.$.viewMode === "rendered" ? "source" : "rendered";
      await this._showCurrentMode();
      emit(this, "source-viewer-toggle-mode", { path: this._currentPath, mode: this.$.viewMode });
      return;
    }
    this.$.viewMode = this.$.viewMode === "source" ? "transformed" : "source";
    await this._showCurrentMode();
    emit(this, "source-viewer-toggle-mode", { path: this._currentPath, mode: this.$.viewMode });
  }

  async _showCurrentMode() {
    const codeBlock = this.getCodeBlock();
    if (!this._fileData || !codeBlock) return;
    const lang = this._fileData.lang;

    if (lang === "md" || lang === "markdown") {
      if (this.$.viewMode === "rendered") {
        this._engine.showOther();
        codeBlock.setContent(this._fileData.renderedRaw, "md", {
          basePath: this._currentPath,
          syntaxTheme: this._syntaxTheme,
        });
      } else {
        this._showCode(this._fileData.raw, lang, "plain");
      }
      return;
    }

    if (this.$.viewMode !== "transformed") {
      this.$.statsText = this._baseStatsText;
      this._showCode(this._fileData.raw, lang);
      return;
    }

    if (this._transformCache) {
      this._showCode(this._transformCache, lang);
      if (this._transformStatsText) this.$.statsText = this._transformStatsText;
      return;
    }
    if (!this._transformSource || this._loadingTransform) return;

    this._loadingTransform = true;
    this._engine.showOther();
    codeBlock.setContent(this._isReadable ? "// Compressing..." : "// Expanding...", lang, { syntaxTheme: this._syntaxTheme });
    try {
      const result = await this._transformSource({
        path: this._currentPath,
        lang,
        isReadable: this._isReadable,
        source: this._fileData.raw,
      });
      this._transformCache = result?.code || (this._isReadable ? "// Compression unavailable" : "// Expand unavailable");
      this._transformStatsText = result?.statsText || "";
      if (this._transformStatsText) this.$.statsText = this._transformStatsText;
      this._showCode(this._transformCache, lang);
    } catch {
      codeBlock.setContent(this._isReadable ? "// Compression failed" : "// Expand failed", lang, { syntaxTheme: this._syntaxTheme });
    } finally {
      this._loadingTransform = false;
    }
  }

  /**
   * @param {string} text
   * @param {string} lang language of the engine document
   * @param {string} [blockLang] language of the basic viewer, when it differs (Markdown source shows as plain text)
   */
  _showCode(text, lang, blockLang = lang) {
    let taken = this._engine.showText({
      text,
      language: lang,
      path: this._currentPath || "",
      ...this._sourceContext,
    });
    if (!taken) this.getCodeBlock()?.setContent(text, blockLang, { syntaxTheme: this._syntaxTheme });
  }

  _showPlain(path, text, label) {
    this._resetForPath(path);
    this._engine.showOther();
    const codeBlock = this.getCodeBlock();
    if (codeBlock) {
      codeBlock.$.lang = "plain";
      codeBlock.$.code = text;
    }
    this.$.viewMode = "source";
    this.$.modeLabel = label;
    this.$.showToggle = false;
    this.$.hasFile = true;
  }

  _resetForPath(path) {
    this.$.filename = path || "Select a file";
    this.$.hasFile = false;
    this.$.statsText = "";
    this._baseStatsText = "";
    this._transformStatsText = "";
    this._transformCache = null;
    this._loadingTransform = false;
    this._currentPath = path;
    this._fileData = null;
    this.setSaveAction(null);
    this.setSyntaxTheme(null);
    this.getCodeBlock()?.clearDiagnostics?.();
    this.getCodeBlock()?.clearContentSlots?.();
  }

  renderContentSlots(composer) {
    return this.getCodeBlock()?.renderContentSlots?.(composer);
  }

  clearContentSlots() {
    this.getCodeBlock()?.clearContentSlots?.();
  }

  scrollToTop(options = {}) {
    this.getCodeBlock()?.scrollToTop?.(options);
  }

  scrollToFragment(id, options = {}) {
    this.getCodeBlock()?.scrollToFragment?.(id, options);
  }

  scrollToLine(line) {
    if (this._engine.active) {
      this._engine.revealLine(line);
      return;
    }
    // While an engine loads, it reveals the line once it takes the text.
    this._engine.revealLine(line);
    this.getCodeBlock()?.scrollToLine?.(line);
  }

  revealLine(line) {
    this.scrollToLine(line);
  }

  /** Moves keyboard focus to the code: the engine view, or the basic viewer's text. */
  focusCode() {
    if (this._engine.focus()) return;
    this.getCodeBlock()?.querySelector(".cb-scroll")?.focus({ preventScroll: true });
  }

  /** @returns {{ startLine: number, endLine: number } | null} the engine selection; the basic viewer has none */
  getSelection() {
    return this._engine.getSelection();
  }

  /**
   * The line, column and line text at the caret, or under a point given in client coordinates.
   * @param {{ x: number, y: number }} [point]
   * @returns {{ line: number, column: number, text: string } | null}
   */
  positionAt(point) {
    if (this._engine.active) return this._engine.positionAt(point);
    return basicPositionAt(this.getCodeBlock(), point);
  }

  /**
   * What F12, Shift+F12 and Cmd/Ctrl+click send as `sn-source-navigate`: the symbol at the caret or under a point,
   * with this file's path, repository and revision. Hosts call it for their own navigation commands.
   * @param {'definition' | 'references'} kind
   * @param {{ x: number, y: number }} [point]
   */
  navigationRequest(kind, point) {
    if (!this.$.hasFile || this.$.viewMode === "rendered") return null;
    return createNavigationRequest({
      path: this._currentPath || "",
      ...this._sourceContext,
    }, this.positionAt(point), kind);
  }

  setDiagnostics(messages) {
    this._engine.setDiagnostics(messages);
    this.getCodeBlock()?.setDiagnostics?.(messages);
  }

  clearDiagnostics() {
    this._engine.setDiagnostics([]);
    this.getCodeBlock()?.clearDiagnostics?.();
  }

  destroyCallback() {
    super.destroyCallback?.();
    this._removeNavigation?.();
    this._engine.dispose();
  }
}

SourceViewer.template = template;
SourceViewer.rootStyles = css;
SourceViewer.reg("source-viewer");
