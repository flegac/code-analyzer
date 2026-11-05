; C-like languages: the part of the queries shared by C++, GLSL and Slang. Captures are described in the plugin
; documentation (src/lang/plugin/engine.rs).

; --- imports and macros --------------------------------------------------------------------------------------

(preproc_include path: (_) @import.module) @import

((preproc_def name: (identifier) @name) @def.constant)

; --- types -----------------------------------------------------------------------------------------------

[(struct_specifier name: (_) @name body: (_))
 (union_specifier name: (_) @name body: (_))] @def.class
(struct_specifier name: (_) (base_class_clause (_) @inherit.extends))

; typedef struct { .. } Name;  names the anonymous struct; its members need the scope from the start of the struct
((type_definition
  type: [(struct_specifier !name body: (_)) (union_specifier !name body: (_))] @def.class
  declarator: (_) @name)
  (#set! scope.at "start")
  (#set! qualified "last"))

; --- functions ---------------------------------------------------------------------------------------------

; Circle::area defined outside its class belongs to Circle
((function_definition
  declarator: [(function_declarator declarator: (_) @name)
               (pointer_declarator declarator: (function_declarator declarator: (_) @name))
               (reference_declarator (function_declarator declarator: (_) @name))]) @def.callable
  (#set! qualified "owner"))

(([(parameter_declaration declarator: (_) @local)
  (optional_parameter_declaration declarator: (_) @local)])
  (#set! when "function"))

; --- fields and variables -----------------------------------------------------------------------------------

; GLSL interface blocks: `uniform Block { .. } name;` is a type with an instance, without an instance the members
; are globals
((declaration . (identifier) @name . (field_declaration_list) . (identifier)) @def.class)
((declaration . (identifier) @typeref . (field_declaration_list) . (identifier) @name) @def.variable)
((declaration . (identifier) . (field_declaration_list (field_declaration declarator: (_) @name) @def.variable) .)
  (#set! data_only))

((field_declaration
  (storage_class_specifier) @_static
  (type_qualifier) @_const
  type: (_)? @typeref
  declarator: (_) @name) @def.constant
  (#eq? @_static "static")
  (#match? @_const "^(const|constexpr)$")
  (#set! data_only))
((field_declaration
  (type_qualifier) @_const
  (storage_class_specifier) @_static
  type: (_)? @typeref
  declarator: (_) @name) @def.constant
  (#eq? @_static "static")
  (#match? @_const "^(const|constexpr)$")
  (#set! data_only))
((field_declaration type: (_)? @typeref declarator: (_) @name) @def.field
  (#set! data_only))

; a declaration inside a function binds locals; elsewhere it defines
((declaration declarator: (_) @local) (#set! when "function"))
((declaration (type_qualifier) @_const type: (_)? @typeref declarator: (_) @name) @def.constant
  (#match? @_const "^(const|constexpr)$")
  (#set! when "module")
  (#set! data_only))
((declaration type: (_)? @typeref declarator: (_) @name) @def.variable
  (#set! when "module")
  (#set! data_only))
((declaration type: (_)? @typeref declarator: (_) @name) @def.field
  (#set! when "type")
  (#set! data_only))

; --- uses of names -----------------------------------------------------------------------------------------

(call_expression function: (_) @ref.call)

; a.x = ..  declares the field x
((assignment_expression
  left: (field_expression argument: (_) @recv field: (_) @name) @ref.write
  operator: _ @_operator)
  (#eq? @_operator "=")
  (#set! declares_field))
((assignment_expression
  left: (field_expression argument: (_) @recv field: (_) @name) @ref.write @ref.read
  operator: _ @_operator)
  (#not-eq? @_operator "=")
  (#set! declares_field))
((assignment_expression
  left: [(identifier) (subscript_expression) (parenthesized_expression) (pointer_expression) (qualified_identifier)] @ref.write
  operator: _ @_operator)
  (#eq? @_operator "="))
((assignment_expression
  left: [(identifier) (subscript_expression) (parenthesized_expression) (pointer_expression) (qualified_identifier)] @ref.write @ref.read
  operator: _ @_operator)
  (#not-eq? @_operator "="))
(update_expression
  argument: [(identifier) (field_expression) (subscript_expression) (parenthesized_expression) (pointer_expression) (qualified_identifier)] @ref.write @ref.read)

(field_expression) @ref.rest
(subscript_expression) @ref.rest
(identifier) @ref.rest

; --- Slang -------------------------------------------------------------------------------------------------

(interface_specifier name: (_) @name body: (_)) @def.interface

; extension Light { .. } adds members to a type declared elsewhere
(extension_specifier name: (_) @name) @scope

; import a.b;
(import_statement . (identifier) @import.module) @import @import.wildcard

; ConstantBuffer<Light> buffer;  is read as a type followed by an expression: the pair is the variable it declares
((template_type
  arguments: (template_argument_list (type_descriptor type: (_) @typeref)*))
  . (expression_statement . (identifier) @name) @def.variable
  (#set! when "module"))

(qualified_identifier) @ref.rest
(this) @ref.rest
