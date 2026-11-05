; Java. Captures are described in the plugin documentation (src/lang/plugin/engine.rs).
; For one definition, the pattern listed first wins.

; --- imports -----------------------------------------------------------------------------------------------

; import a.b.*;  import static a.b.C.*;
(import_declaration
  [(identifier) (scoped_identifier)] @import.module
  (asterisk) @import.wildcard) @import

; import static a.b.C.member;
((import_declaration
  [(identifier) (scoped_identifier)] @import.module .) @import
  (#match? @import "^import\\s+static\\b")
  (#set! import.member_of_module))

; import a.b.C;
((import_declaration
  [(identifier) (scoped_identifier)] @import.module .) @import
  (#not-match? @import "^import\\s+static\\b")
  (#set! import.name_from_module))

; --- types -------------------------------------------------------------------------------------------------

[(class_declaration name: (identifier) @name)
 (record_declaration name: (identifier) @name)] @def.class

[(interface_declaration name: (identifier) @name)
 (annotation_type_declaration name: (identifier) @name)] @def.interface

(enum_declaration name: (identifier) @name) @def.enum

(enum_body (enum_constant name: (identifier) @name) @def.constant)

; record components are fields
(record_declaration
  parameters: (formal_parameters
    (formal_parameter type: (_) @typeref name: (identifier) @name) @def.field))

(superclass [(type_identifier) (scoped_type_identifier) (generic_type)] @inherit.extends)
(extends_interfaces
  (type_list [(type_identifier) (scoped_type_identifier) (generic_type)] @inherit.extends))
(super_interfaces
  (type_list [(type_identifier) (scoped_type_identifier) (generic_type)] @inherit.implements))

; --- members -----------------------------------------------------------------------------------------------

[(method_declaration name: (identifier) @name)
 (constructor_declaration name: (identifier) @name)
 (compact_constructor_declaration name: (identifier) @name)] @def.method

; static final fields and the constants of interfaces
((field_declaration
  (modifiers) @_modifiers
  type: (_) @typeref
  declarator: (variable_declarator name: (identifier) @name)) @def.constant
  (#match? @_modifiers "static")
  (#match? @_modifiers "final"))

(constant_declaration
  type: (_) @typeref
  declarator: (variable_declarator name: (identifier) @name)) @def.constant

(field_declaration
  type: (_) @typeref
  declarator: (variable_declarator name: (identifier) @name)) @def.field

; --- names bound inside methods ----------------------------------------------------------------------------

[(method_declaration
   parameters: (formal_parameters
     [(formal_parameter name: (identifier) @local)
      (spread_parameter (variable_declarator name: (identifier) @local))]))
 (constructor_declaration
   parameters: (formal_parameters
     [(formal_parameter name: (identifier) @local)
      (spread_parameter (variable_declarator name: (identifier) @local))]))
 (lambda_expression parameters: (identifier) @local)
 (lambda_expression parameters: (inferred_parameters (identifier) @local))
 (lambda_expression
   parameters: (formal_parameters
     [(formal_parameter name: (identifier) @local)
      (spread_parameter (variable_declarator name: (identifier) @local))]))
 (local_variable_declaration declarator: (variable_declarator name: (identifier) @local))
 (enhanced_for_statement name: (identifier) @local)
 (catch_formal_parameter name: (identifier) @local)]

; --- uses of names -----------------------------------------------------------------------------------------

(method_invocation object: (_) @recv name: (identifier) @name) @ref.call
(method_invocation !object name: (identifier) @name) @ref.call
(object_creation_expression type: (_) @name) @ref.call

; self.x = ..  declares the field x
((assignment_expression
  left: (field_access object: (_) @recv field: (identifier) @name) @ref.write)
  (#set! declares_field))
(assignment_expression
  left: (field_access object: (_) @recv field: (identifier) @name) @ref.read
  operator: _ @_operator
  (#not-eq? @_operator "="))
(assignment_expression
  left: [(identifier) (array_access) (parenthesized_expression) (cast_expression)] @ref.write)
(assignment_expression
  left: [(identifier) (array_access) (parenthesized_expression) (cast_expression)] @ref.read
  operator: _ @_operator
  (#not-eq? @_operator "="))

; count++ reads and writes count
(update_expression [(identifier) (field_access) (array_access) (parenthesized_expression)] @ref.write @ref.read)

(field_access) @ref.rest
(identifier) @ref.rest
