; Python. Captures are described in the plugin documentation (src/lang/plugin/engine.rs).
; For one definition, the pattern listed first wins.

; --- imports -----------------------------------------------------------------------------------------------

(import_statement name: (dotted_name) @import.module) @import
(import_statement
  name: (aliased_import name: (dotted_name) @import.module alias: (identifier) @import.alias)) @import

(import_from_statement module_name: (_) @import.module name: (dotted_name) @import.name) @import
(import_from_statement
  module_name: (_) @import.module
  name: (aliased_import name: (dotted_name) @import.name alias: (identifier) @import.alias)) @import
(import_from_statement module_name: (_) @import.module (wildcard_import) @import.wildcard) @import

; --- definitions -------------------------------------------------------------------------------------------

(class_definition name: (identifier) @name) @def.class
(function_definition name: (identifier) @name) @def.callable

(class_definition superclasses: (argument_list (_) @inherit.extends))

; --- names assigned: locals of functions, fields of classes, variables of modules --------------------------

(assignment left: (identifier) @bind type: (_)? @typeref)

(assignment left: [(pattern_list [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)])]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)])])]) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)])]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)])])]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)])]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind) (tuple_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)]) (list_pattern [(identifier) @bind (list_splat_pattern (identifier) @bind)])])])])

; --- names bound inside the enclosing function -------------------------------------------------------------

(parameters (identifier) @local)
(lambda_parameters (identifier) @local)
(default_parameter name: (identifier) @local)
(typed_default_parameter name: (identifier) @local)
(typed_parameter . (identifier) @local)
(typed_parameter . (list_splat_pattern (identifier) @local))
(typed_parameter . (dictionary_splat_pattern (identifier) @local))
(parameters (list_splat_pattern (identifier) @local))
(parameters (dictionary_splat_pattern (identifier) @local))
(lambda_parameters (list_splat_pattern (identifier) @local))
(lambda_parameters (dictionary_splat_pattern (identifier) @local))

(named_expression name: (identifier) @local)
(for_statement left: (identifier) @local)
(for_in_clause left: (identifier) @local)

(for_statement left: [(pattern_list [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])])]) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])])]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])])])])
(for_in_clause left: [(pattern_list [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])])]) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])])]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local) (tuple_pattern [(identifier) @local (list_splat_pattern (identifier) @local)]) (list_pattern [(identifier) @local (list_splat_pattern (identifier) @local)])])])])
(as_pattern_target (identifier) @local)
(as_pattern_target [(tuple (identifier) @local) (list (identifier) @local)])

; --- uses of names -----------------------------------------------------------------------------------------

(call function: (_) @ref.call)
(keyword_argument name: (identifier) @skip)

; self.x = ..  declares the field x
((assignment
  left: (attribute object: (_) @recv attribute: (identifier) @name) @ref.write
  type: (_)? @typeref)
  (#set! declares_field))

((assignment left: [(pattern_list [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write])]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write])])]) (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write])]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write])])]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write])]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write (tuple_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write]) (list_pattern [(attribute object: (_) @recv attribute: (identifier) @name) @ref.write])])])]) (#set! declares_field))
(assignment left: (subscript) @ref.write)
(augmented_assignment left: [(identifier) (attribute) (subscript)] @ref.write @ref.read)

(attribute) @ref.rest
(subscript) @ref.rest
(identifier) @ref.rest
