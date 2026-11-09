'''The table in a Parquet file, read with pyarrow.'''
import io


def read_parquet(data, columns):
    '''The table in a Parquet file, with the levels of the index pandas saved in it that have names,
    such as a time series' dates saved with set_index('date'), as its first columns, as
    reset_index() gives them; an index without names only numbers the rows, so it's left out.'''
    import pyarrow.parquet as pq

    table = pq.read_table(io.BytesIO(data), columns=list(columns) if columns else None)
    df = table.to_pandas()
    named = [name for name in df.index.names if name is not None and name not in df.columns]
    return df.reset_index(level=named) if named else df
