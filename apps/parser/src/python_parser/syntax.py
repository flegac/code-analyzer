from collections.abc import Iterator

import tree_sitter_python
from tree_sitter import Language, Parser, Query, QueryCursor, Tree

PYTHON = Language(tree_sitter_python.language())

# Captures: @module, @module_alias, @imported, @imported_alias, @relative
IMPORT_QUERY = Query(
    PYTHON,
    """
(import_statement
  (dotted_name) @module)

(import_statement
  (aliased_import
    name: (dotted_name) @module
    alias: (identifier) @module_alias))

(import_from_statement
  module_name: (dotted_name) @module
  name: (dotted_name) @imported
  )

(import_from_statement
  module_name: (dotted_name) @module
  (wildcard_import) @imported)

(import_from_statement
  module_name: (relative_import) @relative)

(import_from_statement
  module_name: (dotted_name (identifier) @module)
  name: (aliased_import
          name: (dotted_name (identifier) @imported)
          alias: (identifier) @imported_alias))
""",
)

# Captures: @class_name
CLASS_QUERY = Query(
    PYTHON,
    """
(class_definition
  name: (identifier) @class_name)
""",
)

# Captures: @class_name, @method_name
METHOD_QUERY = Query(
    PYTHON,
    """
(class_definition
  name: (identifier) @class_name
  body: (block
    (function_definition
      name: (identifier) @method_name)))
""",
)

type Captures = dict[str, list[str]]


class PythonSyntax:
    def __init__(self) -> None:
        self._parser = Parser(PYTHON)

    def parse(self, source: bytes) -> Tree:
        return self._parser.parse(source)

    @staticmethod
    def matches(query: Query, tree: Tree, source: bytes) -> Iterator[Captures]:
        for _, captures in QueryCursor(query).matches(tree.root_node):
            yield {
                name: [source[node.start_byte : node.end_byte].decode("utf8") for node in nodes]
                for name, nodes in captures.items()
            }
