"""The candidate parameters of a Python step that its calls make: the paths and URLs its readers
take, command-line arguments from argparse and sys.argv, environment variables, and ipywidgets'
widgets, made directly or by interact."""

from __future__ import annotations

import ast
from typing import Any

from bridge_core.analysis.candidates import input_for, parameter
from bridge_core.analysis.vocabulary import (
    ARGUMENT_OPTIONS,
    ARGUMENT_TYPES,
    ENV_FUNCTIONS,
    FLAG_ACTIONS,
    INTERACT,
    READER_FUNCTIONS,
    URL,
    WIDGET_INPUTS,
    WIDGET_MODULES,
)


class ParametersMixin:
    """The Walker's reading of parameters, which it adds to the Walker's program. A node read as a
    parameter goes in the Walker's `handled`, so it isn't read as a second one."""

    def visit_Subscript(self, node: ast.Subscript) -> None:
        """Reads os.environ["KEY"] as an environment variable and sys.argv[n] as a command-line
        argument, each the first time the code reads it."""
        if isinstance(node.ctx, ast.Load) and self.resolve(node.value) == "os.environ":
            key = node.slice
            if isinstance(key, ast.Constant) and isinstance(key.value, str):
                self.env(key.value, node, "os.environ", None, None)
        position = self.argv_position(node)
        if position is not None and isinstance(node.ctx, ast.Load) and position not in self.p.argv_seen:
            self.p.argv_seen.add(position)
            name, conversion = self.argv.get(id(node), (None, None))
            candidate = ARGUMENT_TYPES.get(self.conversion(conversion), "text")
            self.add_parameter("argument", name, node, "sys.argv", None, None, candidate, {"position": position})
        self.generic_visit(node)

    def argv_position(self, node: ast.expr) -> int | None:
        """n for sys.argv[n], from 1, else None."""
        if not (isinstance(node, ast.Subscript) and self.resolve(node.value) == "sys.argv"):
            return None
        index = node.slice
        if isinstance(index, ast.Constant) and type(index.value) is int and index.value > 0:
            return index.value
        return None

    def conversion(self, node: ast.expr | None) -> str | None:
        """What a type or conversion names, such as int or pathlib.Path, or None."""
        if isinstance(node, ast.Call):
            node = node.func
        if node is None:
            return None
        resolved = self.resolve(node)
        if resolved:
            return resolved
        return node.id if isinstance(node, ast.Name) and self.is_builtin(node.id) else None

    def reader(self, node: ast.Call) -> None:
        """Reads the path a reader takes, such as open's or pandas.read_csv's: a literal is a path or
        URL parameter, and a name is remembered, so that its constant becomes one."""
        func = node.func
        name = func.attr if isinstance(func, ast.Attribute) else func.id if isinstance(func, ast.Name) else None
        if name is None or id(node) in self.shown:
            return
        resolved = self.resolve(func)
        if isinstance(func, ast.Name) and name == "open" and self.is_builtin("open"):
            pass
        elif not (resolved in READER_FUNCTIONS or name.startswith("read_") or name.startswith("scan_")):
            return
        path = self.path_argument(node)
        if path is None or id(path) in self.handled:
            return
        self.handled.add(id(path))
        call = self.text(func)
        if isinstance(path, ast.Constant) and isinstance(path.value, str):
            kind, candidate = ("url", "text") if URL.match(path.value) else ("path", "file")
            self.add_parameter(kind, None, path, call, path.value, "str", candidate, None)
        elif isinstance(path, ast.Name) and not self.depth:
            self.p.reader_names.setdefault(path.id, call)

    def urls(self, node: ast.Call) -> None:
        """Reads each literal URL a call takes as a parameter, unless it's already read as one."""
        for argument in [*node.args, *(k.value for k in node.keywords)]:
            if (
                isinstance(argument, ast.Constant) and isinstance(argument.value, str) and URL.match(argument.value)
                and id(argument) not in self.handled
            ):
                self.handled.add(id(argument))
                self.add_parameter("url", None, argument, self.text(node.func), argument.value, "str", "text", None)

    def argument(self, node: ast.Call) -> None:
        """argparse's add_argument: a command-line argument, named by its dest, with its literal
        default and options."""
        func = node.func
        if not (self.p.argparse and isinstance(func, ast.Attribute) and func.attr == "add_argument" and node.args):
            return
        if not all(isinstance(a, ast.Constant) and isinstance(a.value, str) for a in node.args):
            return
        flags = [a.value for a in node.args]
        keywords = {k.arg: k.value for k in node.keywords if k.arg}
        options = self.argument_options(flags, keywords)
        action = options.get("action")
        if action in ("help", "version"):
            return
        dest = self.argument_dest(flags, keywords)
        if "type" in keywords:
            options["type"] = self.text(keywords["type"])
        value, value_type = self.argument_default(keywords, action)
        candidate = self.argument_candidate(keywords, options, action, value, value_type)
        # Its literals are its own, not URLs or paths of their own
        for part in [*node.args, *keywords.values()]:
            self.handled.add(id(part))
        self.add_parameter("argument", dest, node, self.text(func), value, value_type, candidate, options)

    def argument_options(self, flags: list[str], keywords: dict[str, ast.expr]) -> dict[str, Any]:
        """An argument's options: its flags, and each of ARGUMENT_OPTIONS that add_argument gives as a
        literal, such as its action, choices or help."""
        options = {"flags": flags}
        for key in ARGUMENT_OPTIONS:
            found = self.literal(keywords[key]) if key in keywords else None
            if found:
                options[key] = found[0]
        return options

    def argument_dest(self, flags: list[str], keywords: dict[str, ast.expr]) -> str:
        """An argument's name, as argparse names it: its literal dest, else its first long flag, else
        its first flag, without the dashes and with a dash inside as _."""
        dest = (self.literal(keywords["dest"]) or (None,))[0] if "dest" in keywords else None
        if not isinstance(dest, str):
            longs = [f for f in flags if f.startswith("--")]
            dest = (longs or flags)[0].lstrip("-").replace("-", "_")
        return dest

    def argument_default(self, keywords: dict[str, ast.expr], action: Any) -> tuple[Any, str | None]:
        """An argument's default value and its type: its default when that's a literal or a name bound
        once to one, else, for a flag, the value it has when it isn't given, else (None, None)."""
        value, value_type = None, None
        if "default" in keywords:
            value, value_type = self.literal(keywords["default"]) or self.constant_value(keywords["default"]) or (None, None)
            if value is None:
                value_type = None
        elif action in FLAG_ACTIONS:
            value, value_type = FLAG_ACTIONS[action], "bool"
        return value, value_type

    def argument_candidate(
        self,
        keywords: dict[str, ast.expr],
        options: dict[str, Any],
        action: Any,
        value: Any,
        value_type: str | None,
    ) -> str:
        """The input an argument suits: a boolean for a flag, an integer for a count, a choice or a
        multi-choice for one with choices, else the one its type converts to, else the one its
        default suits, else text."""
        if action in FLAG_ACTIONS or action == "store_const" or self.resolve(keywords.get("action")) == "argparse.BooleanOptionalAction":
            candidate = "boolean"
        elif action == "count":
            candidate = "integer"
        elif "choices" in options:
            many = options.get("nargs") in ("+", "*") or action in ("append", "extend")
            candidate = "multi-choice" if many else "choice"
        elif "type" in keywords:
            candidate = ARGUMENT_TYPES.get(self.conversion(keywords["type"]), "text")
        else:
            candidate = (input_for(value, value_type) if value is not None else None) or "text"
        return candidate

    def constant_value(self, node: ast.expr) -> tuple[Any, str] | None:
        """The value and type of a name bound once to a literal, as far as the steps read so far tell."""
        if isinstance(node, ast.Name) and node.id in self.p.constants and self.p.bindings.get(node.id) == 1:
            _, _, value, value_type, _ = self.p.constants[node.id]
            return value, value_type
        return None

    def env_call(self, node: ast.Call) -> None:
        """Reads os.getenv("KEY") and os.environ.get("KEY") as an environment variable, with its
        literal default."""
        if self.resolve(node.func) not in ENV_FUNCTIONS or not node.args:
            return
        key = node.args[0]
        if not (isinstance(key, ast.Constant) and isinstance(key.value, str)):
            return
        default = node.args[1] if len(node.args) > 1 else next((k.value for k in node.keywords if k.arg in ("default", "value")), None)
        found = self.literal(default) if default is not None else None
        self.env(key.value, node, self.text(node.func), *(found or (None, None)))

    def env(self, key: str, node: ast.expr, call: str, value: Any, value_type: str | None) -> None:
        """Adds an environment variable as a parameter, the first time the code reads it."""
        if key in self.p.env_seen:
            return
        self.p.env_seen.add(key)
        self.add_parameter("env", key, node, call, value, value_type, "text", None)

    def add_parameter(
        self,
        kind: str,
        name: str | None,
        node: ast.expr,
        call: str,
        value: Any,
        value_type: str | None,
        candidate: str | None,
        options: dict[str, Any] | None,
    ) -> None:
        """Adds a candidate parameter of the step, at the node's line."""
        self.p.parameters.append(parameter(self.step, kind, name, self.line(node), call, value, value_type, candidate, options, self.p.next()))

    def widget_class(self, node: ast.expr) -> str | None:
        """The name of the ipywidgets widget a call makes, such as IntSlider, or None."""
        if not isinstance(node, ast.Call):
            return None
        resolved = self.resolve(node.func)
        if not resolved:
            return None
        module, _, name = resolved.rpartition(".")
        return name if module in WIDGET_MODULES and name in WIDGET_INPUTS else None

    def widget(self, node: ast.Call, name: str | None) -> None:
        """Reads an ipywidgets widget a call makes as a parameter named `name`, with its literal value
        and options."""
        widget = self.widget_class(node)
        value, value_type, options = None, None, {}
        for keyword in node.keywords:
            if keyword.arg is None or keyword.arg in ("layout", "style"):
                continue
            found = self.literal(keyword.value)
            if found is None:
                continue
            if keyword.arg == "value":
                value, value_type = found
            else:
                options[keyword.arg] = found[0]
        self.handled.add(id(node))
        self.add_parameter("widget", name, node, self.text(node.func), value, value_type, WIDGET_INPUTS[widget], options or None)

    def interacts(self, node: ast.expr) -> bool:
        """Whether an expression names ipywidgets' interact, interact_manual or interactive."""
        resolved = self.resolve(node)
        if not resolved:
            return False
        module, _, name = resolved.rpartition(".")
        return module in WIDGET_MODULES and name in INTERACT

    def interact_call(self, node: ast.Call) -> None:
        """Reads a call of interact: the widgets its keyword arguments make, else those its
        function's defaults make."""
        if id(node) in self.shown or not self.interacts(node.func):
            return
        self.shown.add(id(node))
        call = self.text(node.func)
        keywords = [k for k in node.keywords if k.arg]
        if keywords:
            for keyword in keywords:
                self.abbreviation(keyword.arg, keyword.value, call)
        elif node.args and isinstance(node.args[0], ast.Name):
            function = self.p.functions.get(node.args[0].id)
            if function and function.node:
                self.defaults(function.node, call)

    def interact_decorators(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> bool:
        """Reads the widgets an interact decorator makes, and says whether there's one."""
        found = False
        for decorator in node.decorator_list:
            target = decorator.func if isinstance(decorator, ast.Call) else decorator
            if not self.interacts(target):
                continue
            found = True
            keywords = [k for k in decorator.keywords if k.arg] if isinstance(decorator, ast.Call) else []
            if keywords:
                for keyword in keywords:
                    self.abbreviation(keyword.arg, keyword.value, self.text(target))
            else:
                self.defaults(node, self.text(target))
            if isinstance(decorator, ast.Call):
                self.shown.add(id(decorator))
        return found

    def defaults(self, function: ast.FunctionDef | ast.AsyncFunctionDef, call: str) -> None:
        """Reads a function's defaults as the widgets interact makes of them."""
        args = function.args
        positional = [*args.posonlyargs, *args.args]
        pairs = list(zip(positional[len(positional) - len(args.defaults) :], args.defaults))
        pairs += [(a, d) for a, d in zip(args.kwonlyargs, args.kw_defaults) if d is not None]
        for arg, default in pairs:
            self.abbreviation(arg.arg, default, call)

    def abbreviation(self, name: str, node: ast.expr, call: str) -> None:
        """An argument of interact, which ipywidgets turns into a widget by its value."""
        if isinstance(node, ast.Call) and self.widget_class(node):
            self.widget(node, name)
            return
        found = self.literal(node)
        if found is None:
            return
        value, value_type = found
        options = None
        numbers = isinstance(value, list) and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value)
        if value_type in ("bool", "int", "float", "str"):
            candidate = {"bool": "boolean", "int": "integer", "float": "number", "str": "text"}[value_type]
        elif value_type == "tuple" and numbers and 2 <= len(value) <= 3:
            candidate = "integer" if all(isinstance(v, int) for v in value) else "number"
            options = dict(zip(("min", "max", "step"), value))
            value, value_type = None, None
        elif value_type in ("list", "tuple", "dict") and value:
            candidate, options = "choice", {"options": list(value)}
            value, value_type = None, None
        else:
            return
        self.handled.add(id(node))
        self.add_parameter("widget", name, node, call, value, value_type, candidate, options)
