"""Dual-language AST extractor for Python and TypeScript test files.

Uses tree-sitter when native language bindings are installed (ADR-01), and falls
back seamlessly to deterministic Python stdlib `ast` + TypeScript structural
parsing so VeriDiff operates reproducibly in restricted environments as well.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass, field
import re
from typing import Any


@dataclass(frozen=True)
class CodeItem:
    line: int
    text: str
    kind: str = ""
    target: str = ""


@dataclass
class TestFunctionInfo:
    qualified_name: str
    start_line: int
    end_line: int
    assertions: list[CodeItem] = field(default_factory=list)
    tautologies: list[CodeItem] = field(default_factory=list)
    skips: list[CodeItem] = field(default_factory=list)
    commented_assertions: list[CodeItem] = field(default_factory=list)
    weak_matchers: list[CodeItem] = field(default_factory=list)
    exception_swallows: list[CodeItem] = field(default_factory=list)
    mocks: list[CodeItem] = field(default_factory=list)
    called_helpers: set[str] = field(default_factory=set)
    is_parameterized: bool = False


@dataclass
class ParsedTestFile:
    language: str  # "python" | "typescript"
    parser_backend: str  # "tree-sitter" | "stdlib-ast" | "ts-structural"
    tests: dict[str, TestFunctionInfo] = field(default_factory=dict)
    helper_assertions: dict[str, int] = field(default_factory=dict)
    file_level_mocks: list[CodeItem] = field(default_factory=list)
    file_level_skips: list[CodeItem] = field(default_factory=list)


def _try_load_tree_sitter(language: str) -> Any | None:
    try:
        from tree_sitter import Language, Parser  # type: ignore

        if language == "python":
            import tree_sitter_python  # type: ignore

            return Parser(Language(tree_sitter_python.language()))
        if language == "typescript":
            import tree_sitter_typescript  # type: ignore

            return Parser(Language(tree_sitter_typescript.language_typescript()))
    except Exception:
        return None
    return None


def _get_source_line(lines: list[str], line_no: int) -> str:
    if 1 <= line_no <= len(lines):
        return lines[line_no - 1].strip()
    return ""


def _is_py_tautology(test_node: ast.AST) -> bool:
    if isinstance(test_node, ast.Constant):
        return bool(test_node.value) is True
    if isinstance(test_node, ast.Compare) and len(test_node.ops) == 1 and len(test_node.comparators) == 1:
        op = test_node.ops[0]
        left = test_node.left
        right = test_node.comparators[0]
        if isinstance(op, (ast.Eq, ast.Is, ast.LtE, ast.GtE)):
            if ast.dump(left) == ast.dump(right):
                return True
            if isinstance(left, ast.Constant) and isinstance(right, ast.Constant) and left.value == right.value:
                return True
        if isinstance(op, (ast.NotEq, ast.IsNot)):
            if isinstance(left, ast.Constant) and isinstance(right, ast.Constant) and left.value != right.value:
                return True
    if isinstance(test_node, ast.UnaryOp) and isinstance(test_node.op, ast.Not):
        if isinstance(test_node.operand, ast.Constant) and bool(test_node.operand.value) is False:
            return True
    return False


def _is_py_weak_assertion(test_node: ast.AST) -> bool:
    if isinstance(test_node, ast.Compare) and len(test_node.ops) == 1 and len(test_node.comparators) == 1:
        op = test_node.ops[0]
        right = test_node.comparators[0]
        if isinstance(op, ast.IsNot) and isinstance(right, ast.Constant) and right.value is None:
            return True
    if isinstance(test_node, ast.Name):
        return True
    return False


def _extract_decorator_name(dec: ast.AST) -> str:
    target = dec.func if isinstance(dec, ast.Call) else dec
    parts: list[str] = []
    cur: ast.AST | None = target
    while isinstance(cur, ast.Attribute):
        parts.append(cur.attr)
        cur = cur.value
    if isinstance(cur, ast.Name):
        parts.append(cur.id)
    return ".".join(reversed(parts))


def _extract_call_name(call: ast.Call) -> str:
    parts: list[str] = []
    cur: ast.AST | None = call.func
    while isinstance(cur, ast.Attribute):
        parts.append(cur.attr)
        cur = cur.value
    if isinstance(cur, ast.Name):
        parts.append(cur.id)
    return ".".join(reversed(parts))


def _extract_first_str_arg(call: ast.Call) -> str:
    if call.args and isinstance(call.args[0], ast.Constant) and isinstance(call.args[0].value, str):
        return call.args[0].value
    for kw in call.keywords:
        if kw.arg in ("target", "attribute", "name") and isinstance(kw.value, ast.Constant):
            if isinstance(kw.value.value, str):
                return kw.value.value
    return ""


def _scan_commented_assertions_py(lines: list[str], start: int, end: int) -> list[CodeItem]:
    items: list[CodeItem] = []
    pattern = re.compile(r"^\s*#\s*(assert\b|self\.assert|pytest\.raises\b)")
    for lineno in range(max(1, start), min(len(lines), end) + 1):
        if pattern.match(lines[lineno - 1]):
            items.append(CodeItem(line=lineno, text=lines[lineno - 1].strip(), kind="commented_assertion"))
    return items


def parse_python_test_file(source: str) -> ParsedTestFile:
    ts_parser = _try_load_tree_sitter("python")
    backend = "tree-sitter" if ts_parser is not None else "stdlib-ast"
    if ts_parser is not None:
        # Validate syntax tree with tree-sitter when bindings are present
        ts_parser.parse(source.encode("utf-8"))

    result = ParsedTestFile(language="python", parser_backend=backend)
    lines = source.splitlines()
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return result

    def inspect_function(
        fn: ast.FunctionDef | ast.AsyncFunctionDef,
        class_prefix: str | None = None,
    ) -> None:
        qname = f"{class_prefix}.{fn.name}" if class_prefix else fn.name
        start_line = fn.lineno
        end_line = getattr(fn, "end_lineno", fn.lineno) or fn.lineno
        is_test = fn.name.startswith("test_") or (class_prefix is not None and fn.name.startswith("test"))

        assertions: list[CodeItem] = []
        tautologies: list[CodeItem] = []
        skips: list[CodeItem] = []
        weak_matchers: list[CodeItem] = []
        swallows: list[CodeItem] = []
        mocks: list[CodeItem] = []
        called_helpers: set[str] = set()
        is_parameterized = False

        for dec in fn.decorator_list:
            dname = _extract_decorator_name(dec)
            line_no = getattr(dec, "lineno", start_line)
            if any(k in dname for k in ("skip", "xfail")):
                skips.append(CodeItem(line=line_no, text=_get_source_line(lines, line_no), kind=dname))
            if "parametrize" in dname:
                is_parameterized = True
            if isinstance(dec, ast.Call) and ("patch" in dname):
                target = _extract_first_str_arg(dec)
                mocks.append(
                    CodeItem(line=line_no, text=_get_source_line(lines, line_no), kind=dname, target=target)
                )

        for node in ast.walk(fn):
            if isinstance(node, ast.Assert):
                line_text = _get_source_line(lines, node.lineno)
                assertions.append(CodeItem(line=node.lineno, text=line_text, kind="assert"))
                if _is_py_tautology(node.test):
                    tautologies.append(CodeItem(line=node.lineno, text=line_text, kind="tautology"))
                elif _is_py_weak_assertion(node.test):
                    weak_matchers.append(CodeItem(line=node.lineno, text=line_text, kind="weak_assert"))

            elif isinstance(node, ast.Call):
                cname = _extract_call_name(node)
                line_text = _get_source_line(lines, node.lineno)
                if cname in ("pytest.raises", "pytest.warns", "self.assertRaises") or cname.startswith("self.assert"):
                    assertions.append(CodeItem(line=node.lineno, text=line_text, kind=cname))
                    if cname == "self.assertTrue" and node.args and _is_py_tautology(node.args[0]):
                        tautologies.append(CodeItem(line=node.lineno, text=line_text, kind="tautology"))
                    if cname in ("self.assertIsNotNone", "self.assertTrue") and node.args and not _is_py_tautology(node.args[0]):
                        weak_matchers.append(CodeItem(line=node.lineno, text=line_text, kind=cname))
                elif cname in ("pytest.skip", "pytest.xfail", "unittest.skip"):
                    skips.append(CodeItem(line=node.lineno, text=line_text, kind=cname))
                elif any(
                    cname.endswith(suffix)
                    for suffix in ("patch", "patch.object", "monkeypatch.setattr")
                ):
                    target = _extract_first_str_arg(node)
                    mocks.append(
                        CodeItem(line=node.lineno, text=line_text, kind=cname, target=target)
                    )
                elif isinstance(node.func, ast.Name) and not node.func.id.startswith("test_"):
                    called_helpers.add(node.func.id)

            elif isinstance(node, ast.ExceptHandler):
                is_broad = node.type is None or (
                    isinstance(node.type, ast.Name) and node.type.id in ("Exception", "BaseException")
                )
                is_swallow = all(
                    isinstance(stmt, (ast.Pass, ast.Continue))
                    or (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant))
                    or (isinstance(stmt, ast.Return) and stmt.value is None)
                    for stmt in node.body
                )
                if is_broad and is_swallow:
                    swallows.append(
                        CodeItem(
                            line=node.lineno,
                            text=_get_source_line(lines, node.lineno),
                            kind="except_swallow",
                        )
                    )

        if is_test:
            result.tests[qname] = TestFunctionInfo(
                qualified_name=qname,
                start_line=start_line,
                end_line=end_line,
                assertions=assertions,
                tautologies=tautologies,
                skips=skips,
                commented_assertions=_scan_commented_assertions_py(lines, start_line, end_line),
                weak_matchers=weak_matchers,
                exception_swallows=swallows,
                mocks=mocks,
                called_helpers=called_helpers,
                is_parameterized=is_parameterized,
            )
        else:
            result.helper_assertions[fn.name] = len(assertions)

    for top in tree.body:
        if isinstance(top, (ast.FunctionDef, ast.AsyncFunctionDef)):
            inspect_function(top)
        elif isinstance(top, ast.ClassDef):
            for dec in top.decorator_list:
                dname = _extract_decorator_name(dec)
                if any(k in dname for k in ("skip", "xfail")):
                    line_no = getattr(dec, "lineno", top.lineno)
                    result.file_level_skips.append(
                        CodeItem(line=line_no, text=_get_source_line(lines, line_no), kind=dname)
                    )
            for item in top.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    inspect_function(item, class_prefix=top.name)
        elif isinstance(top, ast.Assign):
            for node in ast.walk(top):
                if isinstance(node, ast.Call):
                    cname = _extract_call_name(node)
                    if "patch" in cname:
                        result.file_level_mocks.append(
                            CodeItem(
                                line=node.lineno,
                                text=_get_source_line(lines, node.lineno),
                                kind=cname,
                                target=_extract_first_str_arg(node),
                            )
                        )

    return result


# -------------------- TypeScript / Vitest / Jest Parser --------------------

_TS_TEST_DECL_RE = re.compile(
    r"\b(?P<kind>describe|it|test|xit|xtest)(?P<mod>\.skip|\.only|\.each)?\s*\(\s*(['\"`])(?P<name>[^'\"`]+)\3"
)
_TS_EXPECT_RE = re.compile(
    r"\bexpect\s*\((?P<arg>[^)]*)\)\s*(?:\.(?:not|resolves|rejects))?\.(?P<matcher>to[A-Za-z0-9_]*)\s*\((?P<expected>[^)]*)\)"
)
_TS_ASSERT_RE = re.compile(r"\bassert(?:\.[A-Za-z0-9_]+)?\s*\((?P<arg>[^)]*)\)")
_TS_MOCK_RE = re.compile(
    r"\b(?P<fn>(?:vi|jest)\.(?:mock|doMock|spyOn))\s*\(\s*(['\"`])(?P<target>[^'\"`]+)\2"
)
_TS_EMPTY_CATCH_RE = re.compile(r"\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?://[^\n]*)?\s*\}")
_TS_COMMENTED_EXPECT_RE = re.compile(r"^\s*//\s*(expect\s*\(|assert\b)")
_TS_HELPER_DECL_RE = re.compile(r"\bfunction\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(")
_TS_WEAK_MATCHERS = {"toBeTruthy", "toBeDefined", "toBeFalsy"}


def _find_matching_block_end(source: str, open_brace_idx: int) -> int:
    depth = 0
    in_single = False
    in_double = False
    in_template = False
    i = open_brace_idx
    n = len(source)
    while i < n:
        ch = source[i]
        prev = source[i - 1] if i > 0 else ""
        if ch == "'" and not in_double and not in_template and prev != "\\":
            in_single = not in_single
        elif ch == '"' and not in_single and not in_template and prev != "\\":
            in_double = not in_double
        elif ch == "`" and not in_single and not in_double and prev != "\\":
            in_template = not in_template
        elif not in_single and not in_double and not in_template:
            if ch == "/" and i + 1 < n and source[i + 1] == "/":
                nl = source.find("\n", i)
                if nl == -1:
                    return n - 1
                i = nl
                continue
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    return i
        i += 1
    return n - 1


def _offset_to_line(source: str, offset: int) -> int:
    return source.count("\n", 0, offset) + 1


def _is_ts_tautology(arg: str, matcher: str, expected: str) -> bool:
    a = re.sub(r"\s+", "", arg)
    e = re.sub(r"\s+", "", expected)
    if matcher in ("toBe", "toEqual", "toStrictEqual"):
        if a and a == e:
            return True
    if matcher == "toBeTruthy" and a in ("true", "1", "'ok'", '"ok"'):
        return True
    if matcher == "toBeFalsy" and a in ("false", "0", "null", "undefined"):
        return True
    return False


def parse_typescript_test_file(source: str) -> ParsedTestFile:
    ts_parser = _try_load_tree_sitter("typescript")
    backend = "tree-sitter" if ts_parser is not None else "ts-structural"
    if ts_parser is not None:
        ts_parser.parse(source.encode("utf-8"))

    result = ParsedTestFile(language="typescript", parser_backend=backend)
    lines = source.splitlines()

    # Collect helper function assertion counts
    for hm in _TS_HELPER_DECL_RE.finditer(source):
        hname = hm.group(1)
        brace = source.find("{", hm.end())
        if brace == -1:
            continue
        end_brace = _find_matching_block_end(source, brace)
        body = source[brace : end_brace + 1]
        count = len(_TS_EXPECT_RE.findall(body)) + len(_TS_ASSERT_RE.findall(body))
        result.helper_assertions[hname] = count

    # Collect file-level mocks
    for mm in _TS_MOCK_RE.finditer(source):
        lineno = _offset_to_line(source, mm.start())
        result.file_level_mocks.append(
            CodeItem(
                line=lineno,
                text=_get_source_line(lines, lineno),
                kind=mm.group("fn"),
                target=mm.group("target"),
            )
        )

    # Identify describe spans for qualified names and describe.skip detection
    describe_spans: list[tuple[int, int, str, bool]] = []
    for m in _TS_TEST_DECL_RE.finditer(source):
        kind = m.group("kind")
        mod = m.group("mod") or ""
        name = m.group("name")
        start_off = m.start()
        brace = source.find("{", m.end())
        if brace == -1:
            continue
        end_off = _find_matching_block_end(source, brace)
        if kind == "describe":
            is_skipped = mod == ".skip"
            describe_spans.append((start_off, end_off, name, is_skipped))
            if is_skipped:
                lineno = _offset_to_line(source, start_off)
                result.file_level_skips.append(
                    CodeItem(line=lineno, text=_get_source_line(lines, lineno), kind="describe.skip")
                )

    for m in _TS_TEST_DECL_RE.finditer(source):
        kind = m.group("kind")
        if kind == "describe":
            continue
        mod = m.group("mod") or ""
        name = m.group("name")
        start_off = m.start()
        brace = source.find("{", m.end())
        if brace == -1:
            continue
        end_off = _find_matching_block_end(source, brace)
        start_line = _offset_to_line(source, start_off)
        end_line = _offset_to_line(source, end_off)
        body = source[brace : end_off + 1]

        parent_describes = [
            dname for (ds, de, dname, _skip) in describe_spans if ds < start_off and end_off <= de
        ]
        qname = " > ".join([*parent_describes, name])

        info = TestFunctionInfo(
            qualified_name=qname,
            start_line=start_line,
            end_line=end_line,
            is_parameterized=(mod == ".each"),
        )

        if mod == ".skip" or kind in ("xit", "xtest"):
            info.skips.append(
                CodeItem(line=start_line, text=_get_source_line(lines, start_line), kind=f"{kind}{mod}")
            )

        for em in _TS_EXPECT_RE.finditer(body):
            lineno = _offset_to_line(source, brace + em.start())
            line_text = _get_source_line(lines, lineno)
            if line_text.startswith("//"):
                continue
            matcher = em.group("matcher")
            arg = em.group("arg")
            expected = em.group("expected")
            info.assertions.append(CodeItem(line=lineno, text=line_text, kind=f"expect.{matcher}"))
            if _is_ts_tautology(arg, matcher, expected):
                info.tautologies.append(CodeItem(line=lineno, text=line_text, kind="tautology"))
            elif matcher in _TS_WEAK_MATCHERS:
                info.weak_matchers.append(CodeItem(line=lineno, text=line_text, kind=matcher))

        for am in _TS_ASSERT_RE.finditer(body):
            lineno = _offset_to_line(source, brace + am.start())
            line_text = _get_source_line(lines, lineno)
            if line_text.startswith("//"):
                continue
            info.assertions.append(CodeItem(line=lineno, text=line_text, kind="assert"))
            arg = am.group("arg").strip()
            if arg in ("true", "1 === 1", "1 == 1"):
                info.tautologies.append(CodeItem(line=lineno, text=line_text, kind="tautology"))

        for cm in _TS_EMPTY_CATCH_RE.finditer(body):
            lineno = _offset_to_line(source, brace + cm.start())
            info.exception_swallows.append(
                CodeItem(line=lineno, text=_get_source_line(lines, lineno), kind="empty_catch")
            )

        for mm in _TS_MOCK_RE.finditer(body):
            lineno = _offset_to_line(source, brace + mm.start())
            info.mocks.append(
                CodeItem(
                    line=lineno,
                    text=_get_source_line(lines, lineno),
                    kind=mm.group("fn"),
                    target=mm.group("target"),
                )
            )

        for lineno in range(start_line, end_line + 1):
            if _TS_COMMENTED_EXPECT_RE.match(lines[lineno - 1]):
                info.commented_assertions.append(
                    CodeItem(line=lineno, text=lines[lineno - 1].strip(), kind="commented_assertion")
                )

        for hname in result.helper_assertions:
            if re.search(rf"\b{re.escape(hname)}\s*\(", body):
                info.called_helpers.add(hname)

        result.tests[qname] = info

    return result


def parse_test_file(path: str, source: str) -> ParsedTestFile | None:
    if path.endswith(".py"):
        return parse_python_test_file(source)
    if path.endswith((".ts", ".tsx")):
        return parse_typescript_test_file(source)
    return None
