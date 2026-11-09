import requests
import zipfile
import io
import pandas as pd
import re

TIMEOUT_SECONDS = 60
# A table's header has an empty first field (",Mom", ",Mkt-RF,SMB,HML,RF"); its rows start with a
# period such as "192607" or "  1927"
HEADER = re.compile(r'^\s*,\s*[^,\s]')
ROW = re.compile(r'^\s*\d+\s*,')
# The files write a missing value as one of these numbers ("Missing data are indicated by -99.99 or -999.")
MISSING = (-99.99, -999.0)


def fetch_and_extract_zip(url):
    """
    Fetches a ZIP file from the given URL and extracts its contents.

    Args:
        url (str): The URL to fetch the ZIP file from.

    Returns:
        dict: A dictionary where keys are filenames and values are file contents (as bytes).

    Raises:
        RuntimeError: when the download fails, with the HTTP status.
        ValueError: when the response is not a ZIP file.
    """
    try:
        response = requests.get(url, timeout=TIMEOUT_SECONDS)
    except requests.exceptions.RequestException as e:
        raise RuntimeError(f"Could not download the Fama-French file {url}: {e}") from e
    if response.status_code != 200:
        raise RuntimeError(f"The Fama-French file {url} returned HTTP {response.status_code} {response.reason or ''}".rstrip())
    try:
        # Open the ZIP file in memory
        with zipfile.ZipFile(io.BytesIO(response.content)) as z:
            return {name: z.read(name) for name in z.namelist()}  # Extract all files as a dictionary
    except zipfile.BadZipFile as e:
        raise ValueError(f"The Fama-French file {url} is not a ZIP file: {e}") from e


def clean_up_content(content):
    '''
    Reads every table of a Fama-French CSV file into one DataFrame.

    The file holds several tables, each a header row and data rows ended by an empty line, and
    each preceded by a text line that names it (such as " Annual Factors: January-December ").
    A table starts at a header whose first field is empty (",Mom" or ",Mkt-RF,SMB,HML,RF"), or at
    a row whose first field is a period, whatever its number of columns; a line of text is never
    a table, however many commas it has. A table without a header names its columns by position.
    Returns a DataFrame with a RangeIndex and the columns "table" (that text line), "period"
    (the first column of the table, as text, such as "192607" or "1927"), then the table's columns.
    A value of -99.99 or -999, which the files write for missing data, is NaN.
    '''
    tables = []  # (name, lines)
    is_in_csv = False
    table_name = ""
    for line in content.splitlines():
        if not is_in_csv:
            if HEADER.match(line) or ROW.match(line):
                is_in_csv = True
                tables.append((table_name, [line]))
            elif line.strip() != '':
                table_name = line.strip()
        elif line.strip() == '':
            is_in_csv = False
            table_name = ""  # reset the table name
        else:
            tables[-1][1].append(line)
    csv_dfs = []
    for name, lines in tables:
        has_header = bool(HEADER.match(lines[0]))
        df = pd.read_csv(io.StringIO("\n".join(lines)), dtype={0: str}, header=0 if has_header else None)
        df.columns = [str(c).strip() for c in df.columns]
        first = df.columns[0]
        df = df.rename(columns={first: "period"})
        df["period"] = df["period"].astype(str).str.strip()
        values = [col for col in df.columns[1:] if pd.api.types.is_numeric_dtype(df[col])]
        df[values] = df[values].mask(df[values].isin(MISSING))
        df.insert(0, "table", name)
        csv_dfs.append(df)
    if not csv_dfs:
        raise ValueError("The Fama-French file has no table")
    return pd.concat(csv_dfs, ignore_index=True)


def extract_csv_from_zip(file_dict):
    """
    Finds and extracts the first CSV file from the dictionary of extracted files.

    Args:
        file_dict (dict): A dictionary where keys are filenames and values are file contents (as bytes).

    Returns:
        DataFrame: The tables of the CSV file, as clean_up_content returns them, with a "file" column first.
    """
    for filename, file_content in file_dict.items():
        if filename.lower().endswith('.csv'):
            df = clean_up_content(file_content.decode('utf-8', errors='replace'))
            df.insert(0, "file", filename)
            return df
    raise ValueError(f"The Fama-French ZIP file has no CSV file, only: {', '.join(file_dict) or 'nothing'}")


def handle(url: str) -> pd.DataFrame:
    '''
    Downloads a Fama-French data library file and returns its tables in one DataFrame.

    url: the link to a "_CSV.zip" file of Kenneth French's data library, such as the
        Fama/French 3 factors file in the fixture.

    Returns a DataFrame with one row per row of every table in the file's CSV, and the columns:
    "file" (the CSV's name), "table" (the line of text above the table, such as
    "Annual Factors: January-December"), "period" (the table's first column as text, such as
    "192607" for July 1926 or "1927" for a year), then the table's own columns. Values are as
    published, usually returns in percent, except that a missing value, which the files write as
    -99.99 or -999, is NaN; tables with other columns leave NaN in the ones they don't have.
    Raises an error with the HTTP status when the download fails.
    '''
    ## TODO: return as multiple outputs, using timeseries were appropriate and datframes

    # Step 1: Fetch and extract the ZIP file
    file_dict = fetch_and_extract_zip(url)

    # Step 2: Extract the CSV file from the ZIP and load it into a DataFrame
    return extract_csv_from_zip(file_dict)

input_fixtures = {
    "url": "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/F-F_Research_Data_Factors_CSV.zip",
}

brick_kind = 'link'
