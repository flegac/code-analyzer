; Rust. Captures are described in the plugin documentation (src/lang/plugin/engine.rs).

; --- imports -----------------------------------------------------------------------------------------------

(use_declaration argument: (_) @import.tree)

; the name of a module is no use of a name
(mod_item name: (identifier) @skip)

; the name of a macro is no use of a name, nor is a field written after a dot in its arguments
(macro_invocation macro: (_) @skip)
(token_tree "." . (identifier) @skip)

; --- types -------------------------------------------------------------------------------------------------

[(struct_item name: (type_identifier) @name)
 (union_item name: (type_identifier) @name)] @def.class

(struct_item
  body: (field_declaration_list
    (field_declaration name: (field_identifier) @name type: (_) @typeref) @def.field))

; enums and aliases open no scope: they have no members to define
((enum_item name: (type_identifier) @name) @def.enum (#set! scope "none"))
((type_item name: (type_identifier) @name) @def.class (#set! scope "none"))

(trait_item name: (type_identifier) @name) @def.interface
(trait_item bounds: (trait_bounds (_) @inherit.extends))

; the members of `impl Type` and `impl Trait for Type` belong to `Type`
(impl_item trait: (_)? @inherit.implements type: (_) @name) @scope

; --- tests ---------------------------------------------------------------------------------------------------
; they are marked, so that an audit leaves them out; what a `#[cfg(test)]` module holds nests under it

((attribute_item (attribute . (identifier) @_attr))
 . (function_item name: (identifier) @name) @def.callable
 (#eq? @_attr "test")
 (#set! attr.test "true"))

((attribute_item (attribute . (identifier) @_attr))
 . (attribute_item)
 . (function_item name: (identifier) @name) @def.callable
 (#eq? @_attr "test")
 (#set! attr.test "true"))

((attribute_item (attribute (scoped_identifier name: (identifier) @_attr)))
 . (function_item name: (identifier) @name) @def.callable
 (#eq? @_attr "test")
 (#set! attr.test "true"))

((attribute_item (attribute . (identifier) @_cfg arguments: (token_tree (identifier) @_test)))
 . (mod_item name: (identifier) @name) @def.symbol
 (#eq? @_cfg "cfg")
 (#eq? @_test "test")
 (#set! attr.test "true"))

; --- functions and constants --------------------------------------------------------------------------------

[(function_item name: (identifier) @name)
 (function_signature_item name: (identifier) @name)] @def.callable

(const_item name: (identifier) @name type: (_) @typeref) @def.constant
(static_item name: (identifier) @name type: (_) @typeref) @def.variable

; --- names bound inside the enclosing function ------------------------------------------------------------

(_ pattern: (_) @local.pattern)
(closure_expression parameters: (closure_parameters) @local.pattern)

; --- uses of names -----------------------------------------------------------------------------------------

(call_expression function: (_) @ref.call)

; `name(..)` written inside the arguments of a macro (`println!` of `area(&c)`) is a call as well
((token_tree (identifier) @ref.call . (token_tree) @_arguments)
  (#match? @_arguments "^\\("))

; Type { .. } instantiates Type
(struct_expression name: (_) @name) @ref.call

; self.x = ..  declares the field x
((assignment_expression
  left: (field_expression value: (_) @recv field: (_) @name) @ref.write)
  (#set! declares_field))
(assignment_expression
  left: [(identifier) (index_expression) (parenthesized_expression) (unary_expression) (scoped_identifier) (try_expression)] @ref.write)
((compound_assignment_expr
  left: (field_expression value: (_) @recv field: (_) @name) @ref.write @ref.read)
  (#set! declares_field))
(compound_assignment_expr
  left: [(identifier) (index_expression) (parenthesized_expression) (unary_expression) (scoped_identifier) (try_expression)] @ref.write @ref.read)

; &mut place lends the place for modification
((reference_expression (mutable_specifier) value: (_) @ref.write))
((reference_expression value: (_) @ref.read) @_reference
  (#not-match? @_reference "^&\\s*mut\\b"))

(field_expression) @ref.rest
(scoped_identifier) @ref.rest
(identifier) @ref.rest
