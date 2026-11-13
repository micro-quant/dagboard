"""The encoder's code, one module per kind of value it sends and receives.

bridge_core.encoder is where callers import it from: it picks the module for each value, and
re-exports the names of these modules. Each module imports only those above it in this list.

- errors: the exceptions the encoder raises, and the preview of a value that their text shows;
- scalar_types: the scalar types, the tables between them, dtypes and wire fields, and how a
  value's type is found;
- scalars: one value, such as a number, a text, a time or a file's bytes, and None and errors;
- arrays: the wire's Array, the values of a list, a series, an index level or a column;
- index: a pandas index, a series' or a dataframe's rows' or columns', as dimensions;
- series: a list, an ndarray and a pandas Series;
- dataframes: a pandas DataFrame;
- multimaps: a dict, and a list of (name, value) pairs;
- compatibility: whether a value's type fits the type declared, and a type in a brick
  author's words for the error when it doesn't;
- decode: the decoder for each kind of wire value;
- encode: the encoder for each kind of object, and the check of the type it infers against the
  type declared.
"""
