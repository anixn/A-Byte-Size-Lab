// CodeMirror 5 mode for Mermaid diagram source.
// Highlights frontmatter, comments, directives, strings, keywords, arrows,
// node brackets, numbers and colours, and tracks block indentation.
(function (CodeMirror) {
  "use strict";

  if (!CodeMirror) return;

  const KEYWORDS = new Set([
    // Diagram declarations
    "graph", "flowchart", "flowchart-elk", "sequenceDiagram", "classDiagram",
    "stateDiagram", "stateDiagram-v2", "erDiagram", "journey", "gantt", "pie",
    "quadrantChart", "requirementDiagram", "gitGraph", "C4Context", "C4Container",
    "C4Component", "C4Dynamic", "C4Deployment", "mindmap", "timeline", "zenuml",
    "sankey-beta", "xychart-beta", "block-beta", "architecture-beta", "kanban",
    "packet-beta", "radar-beta", "treemap-beta", "swimlane-beta", "agentflow-beta",
    "usecase-beta", "railroad-beta", "cynefin-beta", "eventmodeling", "treeView-beta",
    "info",
    // Structure and styling
    "subgraph", "end", "direction", "classDef", "class", "style", "linkStyle",
    "click", "call", "href", "callback", "tooltip", "accTitle", "accDescr", "title",
    "namespace",
    // Sequence, state, class, ER, Gantt and git statements
    "participant", "actor", "create", "destroy", "as", "autonumber", "activate",
    "deactivate", "Note", "note", "loop", "alt", "else", "opt", "par", "and",
    "critical", "option", "break", "rect", "box", "over", "right", "left", "of",
    "state", "choice", "fork", "join", "hide", "empty", "description", "entity",
    "attribute", "relationship", "role", "section", "task", "milestone", "done",
    "active", "crit", "tag", "commit", "branch", "checkout", "merge", "cherry-pick",
    "reset", "order", "showData", "dateFormat", "axisFormat", "excludes", "includes",
    "todayMarker", "tickInterval", "displayMode", "compact",
    // Chart keywords
    "x-axis", "y-axis", "bar", "line", "area", "scales", "default",
  ]);

  const DIRECTIONS = new Set(["TB", "TD", "BT", "RL", "LR"]);

  // Statements that open a block closed by `end` (when they start a line).
  const BLOCK_OPENERS = new Set([
    "subgraph", "loop", "alt", "opt", "par", "critical", "rect", "box", "break",
  ]);

  const ARROW_RUN = /^[-=.oOxX<>|*{}~)]+/;
  const IDENT = /^[A-Za-z_][A-Za-z0-9_]*(?:-[A-Za-z_][A-Za-z0-9_]*)*/;

  function tokenFrontmatter(stream) {
    if (stream.eol()) return null;

    if (stream.sol()) {
      stream.eatSpace();
      if (stream.eol()) return null;
      if (stream.peek() === "#") {
        stream.skipToEnd();
        return "comment";
      }
      if (stream.match(/^[A-Za-z0-9_.-]+(?=[ \t]*:)/)) return "property";
    }

    if (stream.eatSpace()) return null;
    const ch = stream.peek();

    if (ch === "#") {
      stream.skipToEnd();
      return "comment";
    }

    if (ch === '"' || ch === "'") {
      const pattern =
        ch === '"' ? /^"(?:[^"\\\n]|\\.)*"?/ : /^'(?:[^'\\\n]|\\.)*'?/;
      if (stream.match(pattern)) return "string";
    }

    if (stream.match(/^(?:true|false|null|yes|no|on|off)\b/i)) return "atom";
    if (stream.match(/^-?(?:\d+\.?\d*|\.\d+)(?:px|em|rem|%|s|ms)?\b/)) {
      return "number";
    }
    if (stream.match(/^[:{}[\],&*!|>'"%@`]/)) return "punctuation";
    if (stream.match(/^[^\s{}[\],:#]+/)) return null;

    stream.next();
    return null;
  }

  function token(stream, state) {
    // YAML frontmatter: only when the document starts with a `---` line.
    if (state.fmState === "unknown") {
      if (stream.sol() && stream.string.trim() !== "") {
        if (/^\s*---\s*$/.test(stream.string)) {
          state.fmState = "in";
          stream.skipToEnd();
          return "meta";
        }
        state.fmState = "off";
      }
    } else if (state.fmState === "in") {
      if (stream.sol() && /^\s*(?:---|\.\.\.)\s*$/.test(stream.string)) {
        state.fmState = "off";
        stream.skipToEnd();
        return "meta";
      }
      return tokenFrontmatter(stream);
    }

    if (stream.eatSpace()) return null;
    const ch = stream.peek();
    if (ch === undefined) return null;

    // Comments and %%{init: ...}%% directives.
    if (ch === "%") {
      if (stream.match(/^%%\{.*?\}%%/)) return "meta";
      if (stream.match(/^%%.*/)) return "comment";
      stream.next();
      return null;
    }

    // Inline HTML tags in labels, e.g. <br/>.
    if (ch === "<" && stream.match(/^<\/?[A-Za-z][^>\n]*>/)) return "tag";

    // Quoted labels.
    if (ch === '"' || ch === "'") {
      const pattern =
        ch === '"' ? /^"(?:[^"\\\n]|\\.)*"?/ : /^'(?:[^'\\\n]|\\.)*'?/;
      if (stream.match(pattern)) return "string";
    }

    // Edge labels: |Yes|.
    if (ch === "|" && stream.match(/^\|[^|\n]*\|/)) return "string";

    // Arrows and relations: -->, ---, -.->, ==>, <|--, ||--o{, ... .
    if ("-=.<>|ox*{}~)".indexOf(ch) !== -1) {
      const rest = stream.string.slice(stream.pos);
      const run = rest.match(ARROW_RUN);
      if (run) {
        let text = run[0];
        // Do not swallow the opening pipe of an edge label after an arrow.
        if (
          text.length > 2 &&
          text.charAt(text.length - 1) === "|" &&
          text.charAt(0) !== "|" &&
          text.charAt(0) !== "}"
        ) {
          text = text.slice(0, -1);
        }
        const isShapeBraces = /^\{+\}*$/.test(text) || /^\}+$/.test(text);
        const isArrow =
          text.length >= 2 &&
          !isShapeBraces &&
          (/[-=.]/.test(text) || /^~{3,}$/.test(text));
        if (isArrow) {
          stream.match(text);
          return "operator";
        }
      }
    }

    // Hex colours.
    if (ch === "#" && stream.match(/^#[0-9A-Fa-f]{3,8}\b/)) return "number";

    // Numbers.
    if (/[0-9]/.test(ch) && stream.match(/^\d+(?:\.\d+)?/)) return "number";

    // Identifiers and keywords.
    if (/[A-Za-z_]/.test(ch) && stream.match(IDENT)) {
      const word = stream.current();
      const atLineStart = /^[ \t]*$/.test(
        stream.string.slice(0, stream.pos - word.length)
      );

      if (DIRECTIONS.has(word)) return "atom";

      if (word === "end") {
        if (atLineStart) state.depth = Math.max(0, (state.depth || 0) - 1);
        return "keyword";
      }

      if (KEYWORDS.has(word)) {
        if (atLineStart && BLOCK_OPENERS.has(word)) {
          state.depth = (state.depth || 0) + 1;
        }
        return "keyword";
      }
      return null;
    }

    // Braces also drive block indentation (class bodies, namespaces, ...).
    if (ch === "{" || ch === "}") {
      if (stream.match(ch === "{" ? /^\{\{?/ : /^\}\}?/)) {
        const matched = stream.current();
        const delta = matched.length * (ch === "{" ? 1 : -1);
        state.depth = Math.max(0, (state.depth || 0) + delta);
        return "punctuation";
      }
    }

    if ("[]()".indexOf(ch) !== -1) {
      stream.next();
      return "punctuation";
    }

    if ("-:*+&|?,;!@^~=".indexOf(ch) !== -1) {
      stream.next();
      return "punctuation";
    }

    stream.next();
    return null;
  }

  CodeMirror.defineMode("mermaid", function (config) {
    function indent(state, textAfter) {
      const depth = state.depth || 0;
      const closing = /^[ \t]*(?:end\b|else\b|and\b|option\b|\})/.test(textAfter);
      return Math.max(0, depth - (closing ? 1 : 0)) * (config.indentUnit || 2);
    }

    return {
      startState: function () {
        return { fmState: "unknown", depth: 0 };
      },
      token: token,
      indent: indent,
      lineComment: "%%",
      electricChars: "}",
    };
  });
})(window.CodeMirror);
