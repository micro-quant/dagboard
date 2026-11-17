export function extractDimension<T>(column: T[], optimistic = true): T[] {
  // an index column could have 1 of 2 cases, either it is multiplied by another column or it is used to multiply a column.
  // for instance [a,b]*[1,2] = [[a,a,b,b], [1,2,1,2]] or [1,2]*[a,b] = [[1,1,2,2], [a,b,a,b]] and if we look at the column with a,b in it,
  // it is either repeating individual elements OR it is repeating the whole array.

  if (column.length <= 1) {
    return column;
  }

  const dimensions: T[] = [column[0]!];
  // check the 1st case (repeating individual elements)
  let numOfRepeatingValues = 1;
  for (let i = 0; i < column.length; i++) {
    // find until next element is different
    if (i === column.length - 1 || column[i] !== column[i + 1]) {
      // we found that the next element is different (or we are at the end of the array)
      numOfRepeatingValues = i + 1;
      break;
    }
  }

  for (
    let i = numOfRepeatingValues;
    i < column.length;
    i += numOfRepeatingValues
  ) {
    if (column[i] === dimensions[0]) {
      // this means that the column is repeating the whole array
      break;
    }
    dimensions.push(column[i]!);
  }

  if (!optimistic) {
    // A valid column is its distinct values, each repeated
    // numOfRepeatingValues times, with that whole block repeated: every cell
    // must hold the value its position in the block gives.
    const dimensionSize = dimensions.length;
    const blockSize = dimensionSize * numOfRepeatingValues;
    if (column.length % blockSize !== 0) {
      console.error('The column is not a valid dimension', {
        column,
        colSize: column.length,
        blockSize,
      });
      throw new Error('The column is not a valid dimension');
    }

    if (new Set(dimensions).size !== dimensionSize) {
      console.error('The column is not a valid dimension', {
        dimensions,
        column,
      });
      throw new Error('The column is not a valid dimension');
    }

    for (let idx = 0; idx < column.length; idx++) {
      const expected =
        dimensions[Math.floor(idx / numOfRepeatingValues) % dimensionSize];
      if (column[idx] !== expected) {
        console.error('The column is not a valid dimension', {
          idx,
          column,
        });
        throw new Error('The column is not a valid dimension');
      }
    }
  }

  return dimensions;
}
