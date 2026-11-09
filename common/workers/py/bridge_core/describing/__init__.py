"""The code that describes a brick, one module per part of its description.

bridge_core.meta is where callers import it from: it describes the brick with these modules'
parts, and re-exports their names. Each module imports only those above it in this list.

- errors: the exceptions raised for a type hint the wire has no data type for, and for a value
  that doesn't fit its data type;
- settings: what a brick's module says about it in brick_kind, brick_cache and brick_secrets;
- annotations: the data type of a type hint, such as a scalar, a series, a dataframe or a map;
- specs: a brick's inputs, from its parameters and their defaults, and its outputs, from its
  return type hint.
"""
