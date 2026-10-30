import re

PYTHON_INIT = "__init__"
PYTHON_SUFFIX = ".py"
PYTHON_FILE_GLOB = "*.py"
PYTHON_FILE_NAME = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*\.py$")
MODULE_SEPARATOR = "."
CLASS_SEPARATOR = "::"
METHOD_SEPARATOR = "/"
SKIPPED_DIRECTORIES = frozenset(
    {".git", ".venv", "venv", "node_modules", "__pycache__", "build", "dist"}
)
