; TypeScript and JavaScript. Captures are described in the plugin documentation (src/lang/plugin/engine.rs).
; For one definition, the pattern listed first wins.

; --- imports -----------------------------------------------------------------------------------------------

; import './side-effect'
((import_statement source: (string) @import.module) @import
  (#match? @import "^import\\s*['\"]"))
(import_statement (import_clause (named_imports)) source: (string) @import.module) @import
(import_statement
  (import_clause (identifier) @import.default)
  source: (string) @import.module) @import
(import_statement
  (import_clause
    (named_imports (import_specifier name: (identifier) @import.name alias: (identifier)? @import.alias)))
  source: (string) @import.module) @import
((import_statement
  (import_clause (namespace_import (identifier) @import.alias))
  source: (string) @import.module) @import
  (#set! import.group "namespace"))

; re-exports
(export_statement source: (string) @import.module) @import
(export_statement
  (export_clause (export_specifier name: (identifier) @import.name alias: (identifier)? @import.alias))
  source: (string) @import.module) @import
(export_statement
  (export_clause (export_specifier name: (identifier) @skip alias: (identifier)? @skip))
  source: (string))

; the name of a function expression is local to it
(function_expression name: (identifier) @skip)
(generator_function name: (identifier) @skip)

; --- types -------------------------------------------------------------------------------------------------

[(class_declaration name: (type_identifier) @name)
 (abstract_class_declaration name: (type_identifier) @name)
 (class name: (type_identifier) @name)] @def.class

(class_heritage (extends_clause value: (_) @inherit.extends))
(class_heritage (implements_clause (_) @inherit.implements))

(interface_declaration name: (type_identifier) @name) @def.interface
(interface_declaration (extends_type_clause type: (_) @inherit.extends))

; enums and type aliases open no scope: they have no members to define
((enum_declaration name: (identifier) @name) @def.enum (#set! scope "none"))
((type_alias_declaration name: (type_identifier) @name) @def.interface (#set! scope "none"))

; members of interfaces
(interface_declaration
  body: (interface_body
    (property_signature name: (_) @name type: (type_annotation)? @typeref) @def.field))
((interface_declaration
  body: (interface_body (method_signature name: (_) @name) @def.method))
  (#set! scope "none"))

; --- members of classes -------------------------------------------------------------------------------------

[(class_declaration name: (type_identifier) body: (class_body (method_definition name: (_) @name) @def.method))
 (abstract_class_declaration name: (type_identifier) body: (class_body (method_definition name: (_) @name) @def.method))
 (class name: (type_identifier) body: (class_body (method_definition name: (_) @name) @def.method))]

([(class_declaration name: (type_identifier) body: (class_body [(method_signature name: (_) @name) (abstract_method_signature name: (_) @name)] @def.method))
  (abstract_class_declaration name: (type_identifier) body: (class_body [(method_signature name: (_) @name) (abstract_method_signature name: (_) @name)] @def.method))
  (class name: (type_identifier) body: (class_body [(method_signature name: (_) @name) (abstract_method_signature name: (_) @name)] @def.method))]
  (#set! scope "none"))

; a field holding a function is a method
[(class_declaration name: (type_identifier) body: (class_body (public_field_definition name: (_) @name value: [(arrow_function) (function_expression) (generator_function)]) @def.method))
 (abstract_class_declaration name: (type_identifier) body: (class_body (public_field_definition name: (_) @name value: [(arrow_function) (function_expression) (generator_function)]) @def.method))
 (class name: (type_identifier) body: (class_body (public_field_definition name: (_) @name value: [(arrow_function) (function_expression) (generator_function)]) @def.method))]

[(class_declaration name: (type_identifier) body: (class_body (public_field_definition name: (_) @name type: (type_annotation)? @typeref) @def.field))
 (abstract_class_declaration name: (type_identifier) body: (class_body (public_field_definition name: (_) @name type: (type_annotation)? @typeref) @def.field))
 (class name: (type_identifier) body: (class_body (public_field_definition name: (_) @name type: (type_annotation)? @typeref) @def.field))]

; constructor(private http: Http) declares the field http
((method_definition
  name: (property_identifier) @_constructor
  parameters: (formal_parameters
    (required_parameter
      [(accessibility_modifier) "readonly" (override_modifier)]
      pattern: (identifier) @name
      type: (type_annotation)? @typeref) @def.field))
  (#eq? @_constructor "constructor")
  (#set! parent "type")
  (#set! scope "none"))

; --- functions and variables ---------------------------------------------------------------------------------

[(function_declaration name: (identifier) @name)
 (generator_function_declaration name: (identifier) @name)] @def.function

; module-level variables; one holding a function is a function
((variable_declarator
  name: (identifier) @name
  value: [(arrow_function) (function_expression) (generator_function)]) @def.function
  (#set! when "module"))
((lexical_declaration
  "const"
  (variable_declarator name: (identifier) @name type: (type_annotation)? @typeref) @def.constant)
  (#set! when "module"))
((lexical_declaration
  (variable_declarator name: (identifier) @name type: (type_annotation)? @typeref) @def.variable)
  (#set! when "module"))
((variable_declaration
  (variable_declarator name: (identifier) @name type: (type_annotation)? @typeref) @def.variable)
  (#set! when "module"))

; --- names bound inside the enclosing function ------------------------------------------------------------

((variable_declarator name: (identifier) @local.pattern) (#set! when "outside-module"))
(variable_declarator name: [(object_pattern) (array_pattern)] @local.pattern)

[(function_declaration parameters: (formal_parameters [(required_parameter pattern: (_) @local.pattern) (optional_parameter pattern: (_) @local.pattern)]))
 (generator_function_declaration parameters: (formal_parameters [(required_parameter pattern: (_) @local.pattern) (optional_parameter pattern: (_) @local.pattern)]))
 (method_definition parameters: (formal_parameters [(required_parameter pattern: (_) @local.pattern) (optional_parameter pattern: (_) @local.pattern)]))
 (arrow_function parameters: (formal_parameters [(required_parameter pattern: (_) @local.pattern) (optional_parameter pattern: (_) @local.pattern)]))
 (function_expression parameters: (formal_parameters [(required_parameter pattern: (_) @local.pattern) (optional_parameter pattern: (_) @local.pattern)]))
 (generator_function parameters: (formal_parameters [(required_parameter pattern: (_) @local.pattern) (optional_parameter pattern: (_) @local.pattern)]))]

(arrow_function parameter: (_) @local.pattern)
(for_in_statement left: (_) @local.pattern)
(catch_clause parameter: (_) @local.pattern)

; --- uses of names -----------------------------------------------------------------------------------------

(call_expression function: (_) @ref.call)
(new_expression constructor: (_) @ref.call)

; this.x = ..  declares the field x
((assignment_expression
  left: (member_expression object: (_) @recv property: (_) @name) @ref.write)
  (#set! declares_field))
(assignment_expression
  left: [(identifier) (subscript_expression) (parenthesized_expression) (non_null_expression)] @ref.write)
((augmented_assignment_expression
  left: (member_expression object: (_) @recv property: (_) @name) @ref.write @ref.read)
  (#set! declares_field))
(augmented_assignment_expression
  left: [(identifier) (subscript_expression) (parenthesized_expression) (non_null_expression)] @ref.write @ref.read)
((update_expression
  argument: (member_expression object: (_) @recv property: (_) @name) @ref.write @ref.read)
  (#set! declares_field))
(update_expression
  argument: [(identifier) (subscript_expression) (parenthesized_expression) (non_null_expression)] @ref.write @ref.read)

(member_expression) @ref.rest
(subscript_expression) @ref.rest
(identifier) @ref.rest
(shorthand_property_identifier) @ref.rest
